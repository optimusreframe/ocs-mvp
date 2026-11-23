import { createDocumentFamilyProposalEvidence } from './document-family-proposal-evidence.js';
import { createDocumentFamilyRetentionProposal } from './document-family-retention-proposal.js';
import { createDocumentFamilyRetentionInventory } from './document-family-retention-inventory.js';
import { assertProductionAgencyBinding } from '../db/production-agency-binding.js';
import {
  assertVerifiedTenantWorkerMatches,
  deriveTenantObjectStorageBinding,
  getTenantWorkerLeasePolicy,
} from '../tenant-deployment-manifest.js';
import { createDocumentBlobRemovalEffectWorker } from './document-blob-removal-effect-worker.js';

const workerKind = 'document-blob-retention';
const workerActorId = '00000000-0000-4000-8000-000000000019';

function invalid() {
  throw new Error('Production document blob retention resources are invalid or unavailable.');
}

/**
 * Prepare a tenant-bound worker candidate for a future statically reviewed
 * registry. This module does not register a selector or create an entrypoint.
 */
export async function prepareProductionDocumentBlobRetentionWorker({
  context,
  database,
  databaseResourceId,
  storageAdapter,
  close,
  leaseSeconds = 120,
  storageTimeoutMs = 10_000,
  pollIntervalMs = 1_000,
  familyInspectionTimeoutMs = 10_000,
} = {}) {
  if (typeof close !== 'function') invalid();
  let closePromise;
  let closeStarted = false;
  let closed = false;
  let familyProposal;
  const closeResources = async () => {
    closeStarted = true;
    familyProposal?.dispose();
    if (closed) return;
    closePromise ??= Promise.resolve().then(close);
    try {
      await closePromise;
      closed = true;
    } finally {
      if (!closed) closePromise = undefined;
    }
  };

  try {
    if (!context || context.runtime !== 'production' || context.workerKind !== workerKind
      || !database || typeof database.connect !== 'function'
      || !Number.isSafeInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 900
      || !Number.isSafeInteger(storageTimeoutMs) || storageTimeoutMs < 100 || storageTimeoutMs > 30_000
      || leaseSeconds * 1000 < storageTimeoutMs + 5_000
      || !Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 100 || pollIntervalMs > 60_000) invalid();

    const tenantDeployment = context.tenantDeployment;
    assertVerifiedTenantWorkerMatches({
      verified: tenantDeployment,
      agencyId: context.agencyId,
      publicOrigin: tenantDeployment?.manifest?.publicOrigin,
      workerKind,
      workerRuntimeId: context.workerRuntimeId,
      releaseId: context.releaseId,
    });
    if (tenantDeployment.manifest.schemaVersion !== 7) invalid();
    getTenantWorkerLeasePolicy({ manifest: tenantDeployment, workerKind });

    const expectedDatabaseResourceId = tenantDeployment.manifest.resourceBindings.database;
    const expectedStorageResourceId = tenantDeployment.manifest.resourceBindings.objectStorage;
    if (databaseResourceId !== expectedDatabaseResourceId) invalid();
    const tenantStorageBinding = deriveTenantObjectStorageBinding({ verified: tenantDeployment, agencyId: context.agencyId });

    // Constructing the core validates the immutable storage contract and every
    // local bound synchronously, before the first database connection.
    const worker = createDocumentBlobRemovalEffectWorker({
      pool: database,
      storageAdapter,
      tenantStorageBinding,
      agencyId: context.agencyId,
      workerActorId,
      leaseSeconds,
      storageTimeoutMs,
    });

    const familyEvidence = createDocumentFamilyProposalEvidence({ pool:database, agencyId:context.agencyId, storageResourceId:expectedStorageResourceId, current:()=>!closeStarted });
    const familyInventory = createDocumentFamilyRetentionInventory(database);
    familyProposal = createDocumentFamilyRetentionProposal({ agencyId: context.agencyId, storageAdapter, tenantStorageBinding,
      readInventory: ({ documentId, limit }) => familyInventory.read({ agencyId: context.agencyId, documentId, workerActorId, limit }),
      current: () => !closeStarted, inspectionTimeoutMs: familyInspectionTimeoutMs });

    await assertProductionAgencyBinding({
      database,
      agencyId: context.agencyId,
      databaseResourceId: expectedDatabaseResourceId,
      databaseRole: 'ocs_document_blob_retention_worker',
      workerActorId,
    });

    return Object.freeze({
      kind: 'ocs-document-blob-retention-worker-candidate',
      runtime: 'production',
      workerKind,
      agencyId: context.agencyId,
      readFamilyInventory: async ({ documentId, limit = 1000 } = {}) => {
        if (closeStarted) invalid();
        const result = await familyInventory.read({ agencyId: context.agencyId, documentId, workerActorId, limit });
        if (closeStarted) invalid();
        return result;
      },
      proposeFamilyRetention: async ({ documentId, limit = 1000, signal } = {}) => {
        if (closeStarted) invalid();
        const result = await familyProposal.propose({ documentId, limit, signal });
        if (closeStarted) invalid();
        return result;
      },
      run: async ({ signal, onResult = () => {} } = {}) => {
        if (closeStarted || !(signal instanceof AbortSignal) || typeof onResult !== 'function') invalid();
        return worker.run({ signal, pollIntervalMs, onResult });
      },
      processOne: async ({ signal } = {}) => {
        if (closeStarted || (signal !== undefined && !(signal instanceof AbortSignal))) invalid();
        return worker.processOne({ signal });
      },
      async persistFamilyRetentionProposal({ proposalId, proposal, signal } = {}) {
        if (closeStarted) invalid();
        const result = await familyEvidence.save({ proposalId, proposal, signal });
        if (closeStarted) invalid();
        return result;
      },
      async readFamilyRetentionProposal({ proposalId, documentId, signal } = {}) {
        if (closeStarted) invalid();
        const result = await familyEvidence.read({ proposalId, documentId, signal });
        if (closeStarted) invalid();
        return result;
      },
      close: closeResources,
    });
  } catch {
    try { await closeResources(); } catch {}
    invalid();
  }
}
