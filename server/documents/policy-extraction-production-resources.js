import { assertProductionAgencyBinding } from '../db/production-agency-binding.js';
import { assertVerifiedTenantWorkerMatches } from '../tenant-deployment-manifest.js';
import { assertTenantPrivateStorageAdapter } from './private-storage.js';
import { createPolicyExtractionAiUsageLedger } from './policy-extraction-ai-usage-ledger.js';
import { assertAiReservationCoversTokenCaps } from '../../packages/ocs-domain/src/ai-model-catalog.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const scopedResources = new WeakSet();

function invalid() {
  throw new Error('Production policy extraction resources are invalid or unavailable.');
}

async function assertPolicyWorkerIdentity({ database, agencyId, workerActorId }) {
  if (!database || typeof database.connect !== 'function' || !uuidPattern.test(agencyId ?? '')
    || !uuidPattern.test(workerActorId ?? '')) invalid();
  let client;
  let transactionOpen = false;
  try {
    client = await database.connect();
    if (!client || typeof client.query !== 'function' || typeof client.release !== 'function') invalid();
    await client.query('BEGIN READ ONLY');
    transactionOpen = true;
    await client.query('SET LOCAL ROLE ocs_policy_worker');
    await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, workerActorId]);
    const result = await client.query('SELECT app_verify_policy_extraction_worker_identity($1) AS matches', [agencyId]);
    await client.query('COMMIT');
    transactionOpen = false;
    if (!Array.isArray(result.rows) || result.rows.length !== 1 || result.rows[0].matches !== true) invalid();
  } catch {
    if (transactionOpen && client) {
      try { await client.query('ROLLBACK'); } catch {}
    }
    invalid();
  } finally {
    try { client?.release(); } catch {}
  }
}

/** Prepare only agency-bound DB/storage capabilities; AI provider setup remains a separate reviewed factory. */
export async function createProductionPolicyExtractionResources({
  context,
  database,
  databaseResourceId,
  privateStorageAdapter,
  workerActorId,
  close,
} = {}) {
  if (typeof close !== 'function') invalid();
  let closePromise;
  let closeStarted = false;
  let closeFinished = false;
  let resources;
  const closeResources = async () => {
    if (closeFinished) return;
    if (closePromise) return closePromise;
    closeStarted = true;
    closePromise = Promise.resolve().then(close).then(() => { closeFinished = true; }, (error) => {
      closePromise = undefined;
      throw error;
    });
    return closePromise;
  };

  try {
    if (!context || context.runtime !== 'production' || context.workerKind !== 'policy-extraction'
      || !database || typeof database.connect !== 'function' || !uuidPattern.test(workerActorId ?? '')) invalid();
    const tenantDeployment = context.tenantDeployment;
    assertVerifiedTenantWorkerMatches({
      verified: tenantDeployment,
      agencyId: context.agencyId,
      publicOrigin: tenantDeployment.manifest.publicOrigin,
      workerKind: context.workerKind,
      workerRuntimeId: context.workerRuntimeId,
      releaseId: context.releaseId,
    });
    const expectedDatabaseResourceId = tenantDeployment.manifest.resourceBindings.database;
    const expectedStorageResourceId = tenantDeployment.manifest.resourceBindings.objectStorage;
    if (databaseResourceId !== expectedDatabaseResourceId) invalid();
    assertTenantPrivateStorageAdapter(privateStorageAdapter, {
      runtime: 'production', expectedResourceId: expectedStorageResourceId,
    });
    await assertProductionAgencyBinding({
      database, agencyId: context.agencyId,
      databaseResourceId: expectedDatabaseResourceId,
      databaseRole: 'ocs_policy_worker',
    });
    await assertPolicyWorkerIdentity({ database, agencyId: context.agencyId, workerActorId });

    const assertOpen = () => {
      assertProductionPolicyExtractionResources(resources, context);
      if (closeStarted) invalid();
    };
    const boundStorage = Object.freeze({
      kind: 'production-agency-private-storage',
      resourceId: expectedStorageResourceId,
      read(options) { assertOpen(); return privateStorageAdapter.read(options); },
      write(options) { assertOpen(); return privateStorageAdapter.write(options); },
      remove(options) { assertOpen(); return privateStorageAdapter.remove(options); },
    });
    resources = Object.freeze({
      kind: 'ocs-production-policy-extraction-resources',
      agencyId: context.agencyId,
      workerActorId,
      workerRuntimeId: context.workerRuntimeId,
      deploymentId: tenantDeployment.manifest.deploymentId,
      databaseResourceId: expectedDatabaseResourceId,
      privateStorageResourceId: expectedStorageResourceId,
      database,
      privateStorageAdapter: boundStorage,
      createUsageLedger({ pricing, reservationCostMicros, tokenCaps, modelApproval, monthlyBudget } = {}) {
        assertOpen();
        assertAiReservationCoversTokenCaps({ pricing, reservationCostMicros, ...tokenCaps });
        const ledger = createPolicyExtractionAiUsageLedger({
          pool: database,
          agencyId: context.agencyId,
          workerActorId,
          pricing,
          reservationCostMicros,
          tokenCaps,
          modelApproval,
          monthlyBudget,
        });
        return Object.freeze(Object.fromEntries(Object.entries(ledger).map(([name, transition]) => [name,
          typeof transition === 'function' ? (...args) => { assertOpen(); return transition(...args); } : transition,
        ])));
      },
      close: closeResources,
    });
    scopedResources.add(resources);
    return resources;
  } catch {
    try { await closeResources(); } catch {}
    invalid();
  }
}

export function assertProductionPolicyExtractionResources(resources, context) {
  if (!scopedResources.has(resources) || resources.kind !== 'ocs-production-policy-extraction-resources'
    || !context || context.runtime !== 'production' || context.workerKind !== 'policy-extraction'
    || resources.agencyId !== context.agencyId
    || resources.workerRuntimeId !== context.workerRuntimeId
    || resources.deploymentId !== context.tenantDeployment?.manifest?.deploymentId
    || resources.databaseResourceId !== context.tenantDeployment?.manifest?.resourceBindings?.database
    || resources.privateStorageResourceId !== context.tenantDeployment?.manifest?.resourceBindings?.objectStorage) invalid();
  try {
    assertVerifiedTenantWorkerMatches({
      verified: context.tenantDeployment,
      agencyId: context.agencyId,
      publicOrigin: context.tenantDeployment.manifest.publicOrigin,
      workerKind: context.workerKind,
      workerRuntimeId: context.workerRuntimeId,
      releaseId: context.releaseId,
    });
  } catch { invalid(); }
  return resources;
}
