import { createLocalPrivateStorageAdapter, normalizePrivateStorageSize, readPrivateStorageObjectVerified } from './private-storage.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sourceUnavailable() {
  return Object.assign(new Error('Leased policy source is no longer available to this worker.'), { code: 'POLICY_SOURCE_UNAVAILABLE' });
}

/** Read private bytes only after the database revalidates the active lease and source access in the same transaction. */
export async function readLeasedPolicyExtractionSource({ pool, documentRoot, privateStorageAdapter, lease } = {}) {
  if (!pool || typeof pool.connect !== 'function' || (!privateStorageAdapter && (typeof documentRoot !== 'string' || !documentRoot))) {
    throw new TypeError('Policy extraction source reader requires a database pool and private storage adapter.');
  }
  privateStorageAdapter??=createLocalPrivateStorageAdapter({root:documentRoot});
  if (!lease || !uuidPattern.test(lease.agency_id ?? '') || !uuidPattern.test(lease.id ?? '')
    || !uuidPattern.test(lease.lease_token ?? '') || !uuidPattern.test(lease.lease_actor_id ?? '')) {
    throw new TypeError('Policy extraction source reader requires a valid worker lease.');
  }

  const client = await pool.connect();
  let bytes;
  let transactionOpen = false;
  let discardClient = false;
  try {
    transactionOpen = true;
    await client.query('BEGIN');
    await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [lease.agency_id, lease.lease_actor_id]);
    await client.query('SET LOCAL ROLE ocs_policy_worker');
    const result = await client.query('SELECT * FROM app_read_leased_policy_extraction_source($1,$2,$3)', [lease.agency_id, lease.id, lease.lease_token]);
    const source = result.rows[0];
    if (!source) throw sourceUnavailable();
    const byteSize = normalizePrivateStorageSize(source.byte_size);

    bytes = await readPrivateStorageObjectVerified({
      adapter: privateStorageAdapter,
      storageKey: source.storage_key,
      expectedSha256: source.source_content_sha256,
      expectedSize: byteSize,
    });
    await client.query('COMMIT');
    transactionOpen = false;
    const leasedSource = Object.freeze({
      jobId: source.job_id,
      agencyId: source.agency_id,
      clientId: source.client_id,
      documentId: source.document_id,
      sourceDocument: Object.freeze({
        documentType: source.document_type,
        classification: source.classification,
        visibility: source.visibility,
        status: source.document_status,
        scanStatus: source.scan_status,
        mediaType: source.media_type,
        byteSize,
        contentSha256: source.source_content_sha256,
      }),
      bytes,
    });
    bytes = null;
    transactionOpen = false;
    return leasedSource;
  } catch (error) {
    bytes?.fill?.(0);
    if (transactionOpen) {
      try { await client.query('ROLLBACK'); }
      catch { discardClient = true; }
    }
    if (error?.code === 'POLICY_SOURCE_UNAVAILABLE') throw error;
    throw Object.assign(new Error('Private policy source could not be verified for extraction.'), {
      code: 'POLICY_SOURCE_INVALID',
    });
  } finally {
    client.release(discardClient);
  }
}
