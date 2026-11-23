import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash as createHashFunction, randomUUID } from 'node:crypto';
import { verifyDocumentBlobStorageProviderConformance } from '../test/document-blob-storage-provider-conformance.js';

function createSyntheticFixture() {
  const objects = new Map();
  const receipts = new Map();
  const resourceId = `objects:synthetic-${randomUUID()}`;
  let version = 0;
  let nextDeleteGate = null;

  function createAdapter() {
    return Object.freeze({
      kind: 'synthetic-versioned-store',
      resourceId,
      supportsAbortSignal: true,
      retentionCapabilities: Object.freeze({
        scope: 'tenant-private', versionedConditionalDelete: true, durableRemovalReceipts: true, abortSignal: true,
      }),
      async inspect({ storageKey }) {
        const object = objects.get(storageKey);
        return object ? { objectVersion: object.objectVersion, contentSha256: object.contentSha256, byteSize: object.bytes.length } : null;
      },
      async removeIfUnchanged(input, { signal } = {}) {
        const gate = nextDeleteGate;
        if (gate) {
          nextDeleteGate = null;
          gate.start();
          await new Promise((resolve, reject) => {
            if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'));
            const onAbort = () => reject(signal.reason ?? new Error('aborted'));
            signal?.addEventListener('abort', onAbort, { once: true });
            gate.wait.then(() => {
              signal?.removeEventListener('abort', onAbort);
              resolve();
            }, reject);
          });
        }
        if (signal?.aborted) throw signal.reason ?? new Error('aborted');
        const object = objects.get(input.storageKey);
        if (!object || object.objectVersion !== input.objectVersion || object.contentSha256 !== input.contentSha256 || object.bytes.length !== input.byteSize) {
          return { status: 'changed' };
        }
        const receipt = { ...input, deleted: true, receiptId: randomUUID(), deletedAt: new Date().toISOString() };
        objects.delete(input.storageKey);
        receipts.set(input.intentId, receipt);
        return { status: 'deleted', receipt };
      },
      async getRemovalReceipt({ intentId }) { return receipts.get(intentId) ?? null; },
    });
  }

  function put({ storageKey, bytes }) {
    const content = Buffer.from(bytes);
    version += 1;
    objects.set(storageKey, { bytes: content, contentSha256: createHash(content), objectVersion: `v-${version}` });
  }

  function createHash(bytes) {
    return createHashFunction('sha256').update(bytes).digest('hex');
  }

  return {
    isolated: true,
    scope: 'tenant-private',
    resourceId,
    createAdapter,
    async put(input) { put(input); },
    async replace(input) { objects.get(input.storageKey)?.bytes.fill(0); put(input); },
    async read({ storageKey }) { const object = objects.get(storageKey); return object ? Buffer.from(object.bytes) : null; },
    async blockNextDelete() {
      let start;
      let release;
      const started = new Promise((resolve) => { start = resolve; });
      const wait = new Promise((resolve) => { release = resolve; });
      nextDeleteGate = { started, wait, start };
      return { started, release };
    },
    async drainAbortedOperation() {},
    async cleanup() {
      for (const object of objects.values()) object.bytes.fill(0);
      objects.clear();receipts.clear();
    },
  };
}

test('provider conformance harness enforces version CAS, durable receipts, restart replay, and abort convergence', async () => {
  const result = await verifyDocumentBlobStorageProviderConformance({ createFixture: createSyntheticFixture });
  assert.equal(result.providerKind, 'synthetic-versioned-store');
  assert.deepEqual(result.completedChecks, [
    'versioned CAS refuses replacement',
    'concurrent replacement cannot be deleted or receipted',
    'durable idempotent receipt survives response loss and client restart',
    'abort settles within bound and converges to exact object or durable receipt',
  ]);
});

test('provider conformance refuses fixtures without bounded cancellation or isolated cleanup', async () => {
  let incompleteFixtureCleaned = false;
  await assert.rejects(verifyDocumentBlobStorageProviderConformance({ createFixture: async () => ({ cleanup: async () => { incompleteFixtureCleaned = true; } }) }), /fixture is incomplete/);
  assert.equal(incompleteFixtureCleaned, true, 'an incomplete fixture is cleaned when it provides cleanup');
  let nonIsolatedFixtureCleaned = false;
  const nonIsolatedFixture = createSyntheticFixture();
  nonIsolatedFixture.isolated = false;
  nonIsolatedFixture.cleanup = async () => { nonIsolatedFixtureCleaned = true; };
  await assert.rejects(verifyDocumentBlobStorageProviderConformance({ createFixture: async () => nonIsolatedFixture }), /fixture is incomplete/);
  assert.equal(nonIsolatedFixtureCleaned, true, 'a fixture not explicitly marked isolated is cleaned without opening a client');
  await assert.rejects(verifyDocumentBlobStorageProviderConformance({ createFixture: async () => createSyntheticFixture(), abortTimeoutMs: 0 }), /isolated fixture/);
});

test('provider conformance rejects a client bound to a different resource or capability contract', async () => {
  const fixture = createSyntheticFixture();
  const createAdapter = fixture.createAdapter;
  fixture.createAdapter = () => Object.freeze({
    ...createAdapter(),
    resourceId: 'objects:another-test-resource',
  });
  await assert.rejects(verifyDocumentBlobStorageProviderConformance({ createFixture: async () => fixture }), /fixture test resource/);
});

test('provider conformance cleans its isolated fixture when creating a client fails', async () => {
  let cleaned = false;
  const fixture = createSyntheticFixture();
  fixture.createAdapter = () => { throw new Error('synthetic client construction failure'); };
  fixture.cleanup = async () => { cleaned = true; };
  await assert.rejects(verifyDocumentBlobStorageProviderConformance({ createFixture: async () => fixture }), /client construction failure/);
  assert.equal(cleaned, true);
});
