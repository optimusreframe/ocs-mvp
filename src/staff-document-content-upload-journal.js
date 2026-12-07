import { createTaskWriteJournal } from './task-write-journal.js';
import { clientAssetId } from './staff-client-asset-sdk.js';

// The key identifies the original upload. Its per-document slot survives reload
// in the same tab without retaining bytes, filenames or metadata revisions.
export function createDocumentContentUploadJournal({ getContext, getStorage, claimId, documentId, role, current }) {
  const failure = () => Error('The original document upload key could not be verified.');
  if (!clientAssetId(claimId) || !clientAssetId(documentId)) throw failure();
  const scope = createTaskWriteJournal({ getContext, getStorage }).scope();
  if (scope.error || scope.role !== role) throw failure();
  const slot = scope.storageKey.replace('ocs.task-write.v1:', 'ocs.staff-document-upload.v1:') +
    ':' + claimId.toLowerCase() + ':' + documentId.toLowerCase();
  const check = () => { if (!current() || !scope.current()) throw failure(); };
  function read() {
    check();
    const key = scope.storage.getItem(slot);
    if (key !== null && !clientAssetId(key)) throw failure();
    check();
    return key;
  }
  function requireKey(key) {
    if (!clientAssetId(key) || read() !== key) throw failure();
  }
  return {
    read, requireKey,
    begin() {
      if (read() !== null) throw failure();
      const key = globalThis.crypto.randomUUID();
      scope.storage.setItem(slot, key);
      requireKey(key);
      return key;
    },
    finish(key) {
      requireKey(key);
      scope.storage.removeItem(slot);
      if (read() !== null) throw failure();
    },
  };
}
