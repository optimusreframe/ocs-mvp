import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { inspectDocumentBlobObject, readDocumentBlobRemovalReceipt, removeDocumentBlobIfUnchanged } from '../documents/document-blob-storage-lifecycle.js';

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function objectSnapshot(storageKey, objectVersion, bytes) {
  return { storageKey, objectVersion, contentSha256: sha256(bytes), byteSize: bytes.length };
}

function exactReceipt(receipt, snapshot, intentId) {
  assert.deepEqual(receipt, {
    intentId,
    ...snapshot,
    deleted: true,
    receiptId: receipt.receiptId,
    deletedAt: receipt.deletedAt,
  });
  assert.match(receipt.receiptId, /^[A-Za-z0-9_-]{1,128}$/);
  assert.ok(Number.isFinite(Date.parse(receipt.deletedAt)));
}

async function within(promise, timeoutMs, message) {
  let timeout;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error(message)), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Runs destructive adapter checks only through a caller-owned isolated fixture.
 * The fixture must explicitly identify an isolated tenant-private test resource
 * and use disposable synthetic objects or a dedicated provider test bucket; this
 * helper never chooses credentials, a bucket, or a service.
 *
 * Required fixture methods:
 *   isolated: true, scope: 'tenant-private', resourceId: opaque test-resource ID
 *   createAdapter() -> adapter (a fresh client over the same durable store)
 *   put({storageKey, bytes}), replace({storageKey, bytes}), read({storageKey})
 *   blockNextDelete() -> {started: Promise, release(): void}
 *   drainAbortedOperation(), cleanup()
 */
export async function verifyDocumentBlobStorageProviderConformance({ createFixture, abortTimeoutMs = 5_000 } = {}) {
  if (typeof createFixture !== 'function' || !Number.isSafeInteger(abortTimeoutMs) || abortTimeoutMs < 100 || abortTimeoutMs > 30_000) {
    throw new TypeError('Storage provider conformance requires an isolated fixture and a bounded abort timeout.');
  }

  const fixture = await createFixture();
  const keyPrefix = `ocs-conformance/${randomUUID()}`;
  const firstBytes = Buffer.from(`synthetic-original-${randomUUID()}`);
  const replacementBytes = Buffer.from(`synthetic-replacement-${randomUUID()}`);
  const abortBytes = Buffer.from(`synthetic-abort-${randomUUID()}`);
  const completedChecks = [];
  let adapter;
  let secondAdapter;

  try {
    if (!fixture || fixture.isolated !== true || fixture.scope !== 'tenant-private'
      || typeof fixture.resourceId !== 'string' || !/^[A-Za-z0-9:_-]{3,160}$/.test(fixture.resourceId)
      || typeof fixture.createAdapter !== 'function' || typeof fixture.put !== 'function'
      || typeof fixture.replace !== 'function' || typeof fixture.read !== 'function'
      || typeof fixture.blockNextDelete !== 'function' || typeof fixture.drainAbortedOperation !== 'function'
      || typeof fixture.cleanup !== 'function') {
      throw new TypeError('Storage provider conformance fixture is incomplete.');
    }
    adapter = fixture.createAdapter();
    secondAdapter = fixture.createAdapter();
    assert.equal(adapter.supportsAbortSignal, true, 'provider must explicitly support AbortSignal');
    assert.equal(adapter.resourceId, fixture.resourceId, 'provider adapter must stay bound to the fixture test resource');
    assert.deepEqual(adapter.retentionCapabilities, {
      scope: 'tenant-private', versionedConditionalDelete: true, durableRemovalReceipts: true, abortSignal: true,
    }, 'provider must declare the exact private, CAS, receipt, and cancellation contract under test');
    assert.equal(secondAdapter.resourceId, fixture.resourceId, 'a restarted client must reopen the same isolated test resource');

    const staleKey = `${keyPrefix}/stale.bin`;
    await fixture.put({ storageKey: staleKey, bytes: firstBytes });
    const staleSnapshot = objectSnapshot(staleKey, (await adapter.inspect({ storageKey: staleKey })).objectVersion, firstBytes);
    const inspection = await inspectDocumentBlobObject(adapter, staleSnapshot);
    assert.deepEqual(inspection, { status: 'matched', ...staleSnapshot });
    await fixture.replace({ storageKey: staleKey, bytes: replacementBytes });
    const staleRemoval = await removeDocumentBlobIfUnchanged(adapter, { ...staleSnapshot, intentId: randomUUID() });
    assert.deepEqual(staleRemoval, { status: 'changed' }, 'CAS must refuse an object replaced after inspection');
    assert.deepEqual(await fixture.read({ storageKey: staleKey }), replacementBytes, 'replacement bytes must remain intact');
    completedChecks.push('versioned CAS refuses replacement');

    const raceKey = `${keyPrefix}/race.bin`;
    const racingReplacementBytes = Buffer.from(`synthetic-racing-replacement-${randomUUID()}`);
    let raceGate;
    try {
      await fixture.put({ storageKey: raceKey, bytes: firstBytes });
      const raceSnapshot = objectSnapshot(raceKey, (await adapter.inspect({ storageKey: raceKey })).objectVersion, firstBytes);
      const raceIntentId = randomUUID();
      raceGate = await fixture.blockNextDelete();
      const deleting = removeDocumentBlobIfUnchanged(adapter, { ...raceSnapshot, intentId: raceIntentId });
      await within(raceGate.started, abortTimeoutMs, 'provider did not enter conditional delete during replacement race');
      await within(fixture.replace({ storageKey: raceKey, bytes: racingReplacementBytes }), abortTimeoutMs,
        'provider fixture did not complete a replacement during the conditional delete race');
      raceGate.release();
      assert.deepEqual(await within(deleting, abortTimeoutMs, 'provider did not settle the replacement race'),
        { status: 'changed' }, 'a concurrent replacement must fence deletion');
      assert.deepEqual(await fixture.read({ storageKey: raceKey }), racingReplacementBytes, 'racing replacement bytes must remain intact');
      assert.equal(await readDocumentBlobRemovalReceipt(secondAdapter, { ...raceSnapshot, intentId: raceIntentId }), null,
        'a rejected racing delete must not create a deletion receipt');
      completedChecks.push('concurrent replacement cannot be deleted or receipted');
    } finally {
      raceGate?.release();
      racingReplacementBytes.fill(0);
    }

    const receiptKey = `${keyPrefix}/receipt.bin`;
    await fixture.put({ storageKey: receiptKey, bytes: firstBytes });
    const receiptSnapshot = objectSnapshot(receiptKey, (await adapter.inspect({ storageKey: receiptKey })).objectVersion, firstBytes);
    const intentId = randomUUID();
    const lostResponseAdapter = Object.freeze({
      ...adapter,
      async removeIfUnchanged(input, options) {
        const result = await adapter.removeIfUnchanged(input, options);
        if (result?.status === 'deleted') throw new Error('synthetic response lost after provider commit');
        return result;
      },
    });
    const recovered = await removeDocumentBlobIfUnchanged(lostResponseAdapter, { ...receiptSnapshot, intentId });
    assert.equal(recovered.status, 'deleted');
    assert.equal(recovered.recoveredAfterAmbiguousResponse, true, 'response loss must reconcile from the durable provider receipt');
    exactReceipt(recovered.receipt, receiptSnapshot, intentId);
    assert.equal(await fixture.read({ storageKey: receiptKey }), null, 'the committed object must no longer be live');

    const reopenedReceipt = await readDocumentBlobRemovalReceipt(secondAdapter, { ...receiptSnapshot, intentId });
    exactReceipt(reopenedReceipt, receiptSnapshot, intentId);
    const replay = await removeDocumentBlobIfUnchanged(secondAdapter, { ...receiptSnapshot, intentId });
    assert.equal(replay.status, 'deleted');
    assert.equal(replay.receipt.receiptId, recovered.receipt.receiptId, 'receipt identity must survive a fresh adapter instance and replay');
    assert.equal(replay.recoveredAfterAmbiguousResponse, true);
    completedChecks.push('durable idempotent receipt survives response loss and client restart');

    const abortKey = `${keyPrefix}/abort.bin`;
    await fixture.put({ storageKey: abortKey, bytes: abortBytes });
    const abortSnapshot = objectSnapshot(abortKey, (await adapter.inspect({ storageKey: abortKey })).objectVersion, abortBytes);
    const abortIntentId = randomUUID();
    const gate = await fixture.blockNextDelete();
    const controller = new AbortController();
    const pending = removeDocumentBlobIfUnchanged(adapter, { ...abortSnapshot, intentId: abortIntentId }, { signal: controller.signal });
    let operationResult = null;
    let operationError = null;
    const settled = pending.then((value) => { operationResult = value; }, (error) => { operationError = error; });
    try {
      await within(gate.started, abortTimeoutMs, 'provider did not start the conditional delete within the test bound');
      controller.abort(new Error('conformance_abort'));
      gate.release();
      await within(settled, abortTimeoutMs, 'provider did not settle the aborted conditional delete within the test bound');
      await fixture.drainAbortedOperation();
    } finally {
      gate.release();
    }

    const abortReceipt = await readDocumentBlobRemovalReceipt(secondAdapter, { ...abortSnapshot, intentId: abortIntentId });
    const remainingBytes = await fixture.read({ storageKey: abortKey });
    if (abortReceipt) {
      exactReceipt(abortReceipt, abortSnapshot, abortIntentId);
      assert.equal(remainingBytes, null, 'receipt and live object state must agree after cancellation');
    } else {
      assert.ok(operationError, 'an aborted request without a durable receipt must reject as ambiguous');
      assert.equal(operationResult, null);
      assert.deepEqual(remainingBytes, abortBytes, 'unreceipted cancellation must leave the exact object intact');
    }
    completedChecks.push('abort settles within bound and converges to exact object or durable receipt');

    return Object.freeze({ providerKind: adapter.kind, completedChecks: Object.freeze(completedChecks) });
  } finally {
    firstBytes.fill(0);
    replacementBytes.fill(0);
    abortBytes.fill(0);
    if (typeof fixture?.cleanup === 'function') await fixture.cleanup();
  }
}
