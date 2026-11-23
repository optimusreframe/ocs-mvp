import { assertPrivateStorageKey } from './private-storage.js';
import { assertTenantObjectStorageBinding } from '../tenant-deployment-manifest.js';

const sha256Pattern = /^[a-f0-9]{64}$/;
const objectVersionPattern = /^[A-Za-z0-9._:-]{1,512}$/;
const intentIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
const maxDocumentBytes = 50 * 1024 * 1024;

function invalidContract() {
  throw new TypeError('Document blob retention requires a versioned conditional-delete storage adapter with durable receipts.');
}

function assertSnapshot({ storageKey, objectVersion, contentSha256, byteSize } = {}) {
  assertPrivateStorageKey(storageKey);
  if (!objectVersionPattern.test(objectVersion ?? '') || !sha256Pattern.test(contentSha256 ?? '')
    || !Number.isSafeInteger(byteSize) || byteSize < 1 || byteSize > maxDocumentBytes) invalidContract();
}

export function assertDocumentBlobLifecycleStorageAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object' || Array.isArray(adapter)
    || typeof adapter.kind !== 'string' || !/^[a-z][a-z0-9-]{1,47}$/.test(adapter.kind)
    || typeof adapter.inspect !== 'function'
    || typeof adapter.removeIfUnchanged !== 'function'
    || typeof adapter.getRemovalReceipt !== 'function') invalidContract();
  return adapter;
}

/** Require an immutable, tenant-bound adapter before a retention worker can delete bytes. */
export function assertDocumentBlobRemovalWorkerStorageAdapter(adapter, { tenantStorageBinding, agencyId } = {}) {
  if (!adapter || typeof adapter !== 'object' || Array.isArray(adapter) || !Object.isFrozen(adapter)
    || ['kind','inspect','removeIfUnchanged','getRemovalReceipt','resourceId','supportsAbortSignal','retentionCapabilities']
      .some(name=>{const descriptor=Object.getOwnPropertyDescriptor(adapter,name);return !descriptor||!Object.hasOwn(descriptor,'value');})) {
    throw new TypeError('Document blob worker storage adapter does not declare the required tenant-bound retention capabilities.');
  }
  assertDocumentBlobLifecycleStorageAdapter(adapter);
  const signedBinding = assertTenantObjectStorageBinding(tenantStorageBinding, { agencyId });
  const resourceId = Object.getOwnPropertyDescriptor(adapter, 'resourceId');
  const abortSupport = Object.getOwnPropertyDescriptor(adapter, 'supportsAbortSignal');
  const capabilityDescriptor = Object.getOwnPropertyDescriptor(adapter, 'retentionCapabilities');
  const capabilities = capabilityDescriptor && Object.hasOwn(capabilityDescriptor, 'value') ? capabilityDescriptor.value : null;
  const capability = (name, expected) => {
    const descriptor = capabilities && Object.getOwnPropertyDescriptor(capabilities, name);
    return Boolean(descriptor && Object.hasOwn(descriptor, 'value') && descriptor.value === expected);
  };
  if (!resourceId || !Object.hasOwn(resourceId, 'value')
    || resourceId.value !== signedBinding.resourceId
    || !abortSupport || !Object.hasOwn(abortSupport, 'value') || abortSupport.value !== true
    || !capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities) || !Object.isFrozen(capabilities)
    || !capability('scope', 'tenant-private') || !capability('versionedConditionalDelete', true)
    || !capability('durableRemovalReceipts', true) || !capability('abortSignal', true)) {
    throw new TypeError('Document blob worker storage adapter does not declare the required tenant-bound retention capabilities.');
  }
  return adapter;
}

function normalizeReceipt(receipt, expected) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)
    || receipt.intentId !== expected.intentId
    || receipt.storageKey !== expected.storageKey
    || receipt.objectVersion !== expected.objectVersion
    || receipt.contentSha256 !== expected.contentSha256
    || receipt.byteSize !== expected.byteSize
    || receipt.deleted !== true
    || typeof receipt.receiptId !== 'string' || !intentIdPattern.test(receipt.receiptId)
    || typeof receipt.deletedAt !== 'string' || !Number.isFinite(Date.parse(receipt.deletedAt))) invalidContract();
  return Object.freeze({
    intentId: receipt.intentId,
    storageKey: receipt.storageKey,
    objectVersion: receipt.objectVersion,
    contentSha256: receipt.contentSha256,
    byteSize: receipt.byteSize,
    deleted: true,
    receiptId: receipt.receiptId,
    deletedAt: receipt.deletedAt,
  });
}

/** Read the immutable object identity without returning its bytes. */
export async function inspectDocumentBlobObject(adapter, { storageKey, objectVersion, contentSha256, byteSize } = {}, { signal } = {}) {
  assertDocumentBlobLifecycleStorageAdapter(adapter);
  assertPrivateStorageKey(storageKey);
  if (!sha256Pattern.test(contentSha256 ?? '') || !Number.isSafeInteger(byteSize) || byteSize < 1 || byteSize > maxDocumentBytes
    || (signal !== undefined && (!(signal instanceof AbortSignal) || adapter.supportsAbortSignal !== true))) invalidContract();
  const check = () => { if (signal?.aborted) throw Object.assign(new Error('Document blob inspection was interrupted.'), { code: 'DOCUMENT_BLOB_INSPECTION_ABORTED' }); };
  check();
  let inspected;
  try { inspected = await adapter.inspect({ storageKey }, { signal }); }
  catch (error) { check(); throw error; }
  check();
  if (!inspected || typeof inspected !== 'object' || Array.isArray(inspected)) return { status: 'changed' };
  // Provider metadata is external. Capture once so recycled objects/getters cannot alter a later proposal.
  const version = inspected.objectVersion, sha = inspected.contentSha256, size = inspected.byteSize;
  check();
  if (typeof version !== 'string' || !objectVersionPattern.test(version) || sha !== contentSha256 || size !== byteSize
    || (objectVersion !== undefined && version !== objectVersion)) return { status: 'changed' };
  return Object.freeze({ status: 'matched', storageKey, objectVersion: version, contentSha256: sha, byteSize: size });
}

/**
 * Delete only the exact inspected object version. `intentId` is also the
 * durable idempotency key so a lost response can be reconciled from a receipt.
 */
export async function removeDocumentBlobIfUnchanged(adapter, snapshot, { signal } = {}) {
  assertDocumentBlobLifecycleStorageAdapter(adapter);
  assertSnapshot(snapshot);
  if (!intentIdPattern.test(snapshot.intentId ?? '')) invalidContract();
  const expected = Object.freeze({
    intentId: snapshot.intentId,
    storageKey: snapshot.storageKey,
    objectVersion: snapshot.objectVersion,
    contentSha256: snapshot.contentSha256,
    byteSize: snapshot.byteSize,
  });
  const priorReceipt = await readDocumentBlobRemovalReceipt(adapter, expected, { signal });
  if (priorReceipt) return Object.freeze({ status: 'deleted', receipt: priorReceipt, recoveredAfterAmbiguousResponse: true });

  let result;
  try {
    result = await adapter.removeIfUnchanged(expected, { signal });
  } catch (error) {
    // Once the provider request has been aborted, do not start another
    // potentially unbounded network lookup while the caller still owns locks.
    if (!signal?.aborted) {
      const receipt = await readDocumentBlobRemovalReceipt(adapter, expected, { signal });
      if (receipt) return Object.freeze({ status: 'deleted', receipt, recoveredAfterAmbiguousResponse: true });
    }
    throw error;
  }
  if (result?.status === 'changed') return Object.freeze({ status: 'changed' });
  if (result?.status !== 'deleted' || !result.receipt) invalidContract();
  return Object.freeze({ status: 'deleted', receipt: normalizeReceipt(result.receipt, expected), recoveredAfterAmbiguousResponse: false });
}

export async function readDocumentBlobRemovalReceipt(adapter, expected, { signal } = {}) {
  assertDocumentBlobLifecycleStorageAdapter(adapter);
  assertSnapshot(expected);
  if (!intentIdPattern.test(expected.intentId ?? '')) invalidContract();
  const receipt = await adapter.getRemovalReceipt({ intentId: expected.intentId }, { signal });
  return receipt ? normalizeReceipt(receipt, expected) : null;
}
