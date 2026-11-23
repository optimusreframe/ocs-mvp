import { createHash } from 'node:crypto';

const ARTIFACT_ID = /^[a-f0-9-]{36}$/;
const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024 + 64;
const storageAdapters = new WeakSet();
const verifiedObjects = new WeakSet();
const deletionReceipts = new WeakMap();

function invalid() {
  throw new Error('Backup artifact storage contract is invalid or unavailable.');
}

function metadata(value, artifactId) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'artifactId,byteSize,createdAt,keyId,retentionUntil,sha256'
    || !ARTIFACT_ID.test(value.artifactId ?? '') || value.artifactId !== artifactId
    || !KEY_ID.test(value.keyId ?? '') || typeof value.createdAt !== 'string'
    || !Number.isFinite(Date.parse(value.createdAt)) || new Date(value.createdAt).toISOString() !== value.createdAt
    || typeof value.retentionUntil !== 'string' || !Number.isFinite(Date.parse(value.retentionUntil))
    || new Date(value.retentionUntil).toISOString() !== value.retentionUntil
    || Date.parse(value.retentionUntil) < Date.parse(value.createdAt)
    || !Number.isSafeInteger(value.byteSize) || value.byteSize < 1 || value.byteSize > MAX_ARTIFACT_BYTES
    || !SHA256.test(value.sha256 ?? '')) invalid();
  return Object.freeze({ ...value });
}

function verifyObject(value, artifactId) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'body,metadata,version'
    || !Buffer.isBuffer(value.body) || value.body.length < 1 || value.body.length > MAX_ARTIFACT_BYTES
    || !VERSION.test(value.version ?? '')) invalid();
  const itemMetadata = metadata(value.metadata, artifactId);
  const digest = createHash('sha256').update(value.body).digest('hex');
  if (itemMetadata.byteSize !== value.body.length || itemMetadata.sha256 !== digest) invalid();
  const verified = Object.freeze({ body: Buffer.from(value.body), metadata: itemMetadata, version: value.version });
  verifiedObjects.add(verified);
  return verified;
}

/** Composition boundary for backup artifact object storage; no provider or credentials are selected here. */
export function createBackupArtifactStorageAdapter({ read, putIfAbsent, removeIfUnchanged, inspectVersion } = {}) {
  if (typeof read !== 'function' || typeof putIfAbsent !== 'function' || typeof removeIfUnchanged !== 'function'
    || typeof inspectVersion !== 'function') invalid();
  const adapter = Object.freeze({
    kind: 'backup-object-store',
    async read({ artifactId } = {}) {
      if (!ARTIFACT_ID.test(artifactId ?? '')) invalid();
      let object;
      try { object = await read({ artifactId }); } catch { invalid(); }
      if (object === null) return null;
      return verifyObject(object, artifactId);
    },
    async putIfAbsent({ artifactId, body, metadata: objectMetadata } = {}) {
      if (!ARTIFACT_ID.test(artifactId ?? '') || !Buffer.isBuffer(body) || body.length < 1 || body.length > MAX_ARTIFACT_BYTES) invalid();
      const itemMetadata = metadata(objectMetadata, artifactId);
      const digest = createHash('sha256').update(body).digest('hex');
      if (itemMetadata.sha256 !== digest || itemMetadata.byteSize !== body.length) invalid();
      let result;
      try { result = await putIfAbsent({ artifactId, body: Buffer.from(body), metadata: itemMetadata }); } catch { invalid(); }
      if (result !== true && result !== false) invalid();
      return result;
    },
    async removeIfUnchanged({ artifactId, objectVersion, sha256 } = {}) {
      if (!ARTIFACT_ID.test(artifactId ?? '') || !VERSION.test(objectVersion ?? '') || !SHA256.test(sha256 ?? '')) invalid();
      const confirmAbsent = async () => {
        let state;
        try { state = await inspectVersion({ artifactId, objectVersion }); } catch { invalid(); }
        if (!state || typeof state !== 'object' || Array.isArray(state)) invalid();
        if (Object.keys(state).sort().join(',') === 'status' && state.status === 'absent') return true;
        if (Object.keys(state).sort().join(',') !== 'objectVersion,sha256,status'
          || state.status !== 'present' || state.objectVersion !== objectVersion || state.sha256 !== sha256) invalid();
        return false;
      };
      let result;
      try { result = await removeIfUnchanged({ artifactId, objectVersion, sha256 }); }
      catch {
        if (await confirmAbsent()) result = { deleted: true, objectVersion, sha256 };
        else invalid();
      }
      if (!result || typeof result !== 'object' || Array.isArray(result)
        || Object.keys(result).sort().join(',') !== 'deleted,objectVersion,sha256'
        || typeof result.deleted !== 'boolean' || !VERSION.test(result.objectVersion ?? '') || !SHA256.test(result.sha256 ?? '')) invalid();
      if (!result.deleted) {
        if (await confirmAbsent()) result = { deleted: true, objectVersion, sha256 };
        else return false;
      }
      if (result.objectVersion !== objectVersion || result.sha256 !== sha256) invalid();
      const receipt = Object.freeze({ artifactId, objectVersion, sha256 });
      deletionReceipts.set(receipt, { artifactId, objectVersion, sha256, consumed: false });
      return receipt;
    },
  });
  storageAdapters.add(adapter);
  return adapter;
}

export function assertBackupArtifactStorageAdapter(adapter) {
  if (!adapter || !storageAdapters.has(adapter)) invalid();
  return adapter;
}

export function assertVerifiedBackupArtifactObject(object, artifactId) {
  if (!object || !verifiedObjects.has(object) || object.metadata.artifactId !== artifactId) invalid();
  return object;
}

export function assertBackupArtifactDeletionReceipt(receipt, { artifactId, objectVersion, sha256 } = {}) {
  const issued = receipt && typeof receipt === 'object' ? deletionReceipts.get(receipt) : null;
  if (!issued || issued.consumed || issued.artifactId !== artifactId
    || issued.objectVersion !== objectVersion || issued.sha256 !== sha256) invalid();
  return receipt;
}

export function consumeBackupArtifactDeletionReceipt(receipt, binding) {
  assertBackupArtifactDeletionReceipt(receipt, binding);
  deletionReceipts.get(receipt).consumed = true;
  return receipt;
}
