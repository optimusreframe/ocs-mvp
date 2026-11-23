import { validatePolicyExtractionCandidates } from '../../packages/ocs-domain/src/policy-extraction.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const retryableFailureCodes = new Set(['provider_unavailable', 'timeout', 'rate_limited', 'worker_interrupted']);
const terminalFailureCodes = new Set(['provider_rejected', 'invalid_result', 'source_changed', 'permission_changed']);
const modelPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$/;

function validateLease(lease) {
  if (!lease || !uuidPattern.test(lease.agency_id ?? '') || !uuidPattern.test(lease.id ?? '')
    || !uuidPattern.test(lease.lease_token ?? '') || !uuidPattern.test(lease.lease_actor_id ?? '')) {
    throw new TypeError('Policy extraction transition requires a valid worker lease.');
  }
}

/** Finish or retry a leased extraction. Successful job and human-review draft writes are atomic in PostgreSQL. */
export async function finishLeasedPolicyExtractionJob({ pool, lease, outcome, maxAttempts = 5, baseDelaySeconds = 15, signal } = {}) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('Policy extraction transition requires a database pool.');
  validateLease(lease);
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10
    || !Number.isSafeInteger(baseDelaySeconds) || baseDelaySeconds < 1 || baseDelaySeconds > 300) {
    throw new TypeError('Policy extraction retry bounds are invalid.');
  }

  let failureCode = null;
  let candidates = null;
  let engine = null;
  if (outcome?.status === 'succeeded') {
    candidates = validatePolicyExtractionCandidates(outcome.candidates);
    if (!Object.keys(candidates).length) throw new TypeError('Successful extraction requires at least one candidate field.');
    engine = outcome.engine;
    if (!engine || Object.keys(engine).length !== 3 || !['provider', 'model', 'version'].every((key) => Object.hasOwn(engine, key))
      || !['openai', 'anthropic'].includes(engine.provider)
      || typeof engine.model !== 'string' || !modelPattern.test(engine.model)
      || typeof engine.version !== 'string' || !modelPattern.test(engine.version)) {
      throw new TypeError('Successful extraction requires allowlisted engine provenance.');
    }
  } else if (outcome?.status === 'failed'
    && (retryableFailureCodes.has(outcome.failureCode) || terminalFailureCodes.has(outcome.failureCode))) {
    failureCode = outcome.failureCode;
  } else {
    throw new TypeError('Policy extraction transition outcome is invalid.');
  }

  const client = await pool.connect();
  let transactionMayBeOpen = false;
  let discardClient = false;
  try {
    transactionMayBeOpen = true;
    await client.query('BEGIN');
    await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [lease.agency_id, lease.lease_actor_id]);
    await client.query('SET LOCAL ROLE ocs_policy_worker');
    const result = await client.query(`SELECT * FROM app_finish_policy_extraction_job_fenced(
      $1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10)`, [
      lease.agency_id,
      lease.id,
      lease.lease_token,
      failureCode,
      candidates === null ? null : JSON.stringify(candidates),
      engine?.provider ?? null,
      engine?.model ?? null,
      engine?.version ?? null,
      maxAttempts,
      baseDelaySeconds,
    ]);
    if (!result.rows[0]) throw Object.assign(new Error('Policy extraction job transition returned no job.'), { code: 'POLICY_JOB_LEASE_LOST' });
    if (signal?.aborted) throw Object.assign(new Error('Policy extraction transition was interrupted.'), { code: 'POLICY_JOB_INTERRUPTED' });
    await client.query('COMMIT');
    transactionMayBeOpen = false;
    return result.rows[0];
  } catch (error) {
    let rollbackConfirmed = !transactionMayBeOpen;
    if (transactionMayBeOpen) {
      try { await client.query('ROLLBACK'); }
      catch { discardClient = true; }
      if (!discardClient) rollbackConfirmed = true;
    }
    if (error?.code === 'POLICY_JOB_INTERRUPTED' && rollbackConfirmed) throw error;
    if (error?.code === 'POLICY_JOB_LEASE_LOST') throw error;
    if (error?.code === '42501') throw Object.assign(new Error('Policy extraction lease is no longer valid.'), { code: 'POLICY_JOB_LEASE_LOST' });
    throw Object.assign(new Error('Policy extraction job transition failed.'), { code: 'POLICY_JOB_FINISH_FAILED' });
  } finally {
    client.release(discardClient);
  }
}
