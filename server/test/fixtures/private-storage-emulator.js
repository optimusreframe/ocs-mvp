import { randomUUID } from 'node:crypto';
import { assertPrivateStorageKey } from '../../documents/private-storage.js';

/** In-memory test emulator for the private object-store contract; it never opens a socket. */
export function createPrivateStorageEmulator({ now = () => Date.now() } = {}) {
  if (typeof now !== 'function') throw new TypeError('The private storage emulator clock must be a function.');
  const objects = new Map();
  const snapshots = new Map();
  const cursors = new Map();
  const failures = new Map();

  function failIfScheduled(operation) {
    const queue = failures.get(operation);
    if (!queue?.length) return;
    const error = queue.shift();
    if (!queue.length) failures.delete(operation);
    throw error;
  }

  function writeVersion({ storageKey, bytes, modifiedAt = now() }) {
    assertPrivateStorageKey(storageKey);
    if (!Buffer.isBuffer(bytes) || bytes.length < 1 || !Number.isFinite(modifiedAt)) throw new TypeError('The private storage emulator accepts non-empty bytes and a valid timestamp.');
    const object = { bytes: Buffer.from(bytes), modifiedAt, version: randomUUID() };
    objects.set(storageKey, object);
    return object.version;
  }

  function pageFor(snapshotId, offset, limit) {
    const snapshot = snapshots.get(snapshotId);
    if (!snapshot) throw new Error('The private storage emulator cursor has expired.');
    const items = snapshot.slice(offset, offset + limit).map(({ key, size, modifiedAt, version }) => ({ key, size, modifiedAt, version }));
    const nextOffset = offset + items.length;
    if (nextOffset >= snapshot.length) {
      snapshots.delete(snapshotId);
      return { items, nextCursor: null };
    }
    const nextCursor = randomUUID();
    cursors.set(nextCursor, { snapshotId, offset: nextOffset });
    return { items, nextCursor };
  }

  const adapter = {
    kind: 'synthetic-private-object-store',
    async write({ storageKey, bytes }) {
      failIfScheduled('write');
      writeVersion({ storageKey, bytes });
      failIfScheduled('writeAfterCommit');
      return storageKey;
    },
    async read({ storageKey }) {
      failIfScheduled('read');
      assertPrivateStorageKey(storageKey);
      const object = objects.get(storageKey);
      if (!object) throw Object.assign(new Error('Synthetic private object not found.'), { code: 'ENOENT' });
      return Buffer.from(object.bytes);
    },
    async remove({ storageKey }) {
      failIfScheduled('remove');
      assertPrivateStorageKey(storageKey);
      return objects.delete(storageKey);
    },
    async list({ cursor = null, limit = 250 } = {}) {
      failIfScheduled('list');
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new RangeError('The private storage emulator page size is invalid.');
      if (cursor === null) {
        const snapshotId = randomUUID();
        const snapshot = [...objects.entries()].sort(([left], [right]) => left.localeCompare(right))
          .map(([key, object]) => ({ key, size: object.bytes.length, modifiedAt: object.modifiedAt, version: object.version }));
        snapshots.set(snapshotId, snapshot);
        return pageFor(snapshotId, 0, limit);
      }
      const state = cursors.get(cursor);
      if (!state) throw new Error('The private storage emulator cursor is invalid or already consumed.');
      cursors.delete(cursor);
      return pageFor(state.snapshotId, state.offset, limit);
    },
    async removeIfUnchanged({ storageKey, version }) {
      failIfScheduled('removeIfUnchanged');
      assertPrivateStorageKey(storageKey);
      const object = objects.get(storageKey);
      if (!object) return Object.freeze({status:'already_absent'});
      if (object.version !== version) return Object.freeze({status:'version_changed'});
      objects.delete(storageKey);
      return Object.freeze({status:'deleted'});
    },
  };

  return Object.freeze({
    adapter: Object.freeze(adapter),
    failNext(operation, error = Object.assign(new Error(`Synthetic ${operation} timeout.`), { code: 'ETIMEDOUT' })) {
      if (!['write', 'writeAfterCommit', 'read', 'remove', 'list', 'removeIfUnchanged'].includes(operation)) throw new TypeError('The private storage emulator operation is unknown.');
      if (!(error instanceof Error)) throw new TypeError('The private storage emulator failure must be an Error.');
      const queue = failures.get(operation) ?? [];
      queue.push(error);
      failures.set(operation, queue);
    },
    seed({ storageKey, bytes, modifiedAt = now() }) { return writeVersion({ storageKey, bytes, modifiedAt }); },
    has(storageKey) { return objects.has(storageKey); },
    get size() { return objects.size; },
    versionOf(storageKey) { return objects.get(storageKey)?.version ?? null; },
  });
}
