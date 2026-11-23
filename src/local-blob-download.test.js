import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadLocalBlob } from './local-blob-download.js';

function harness({ click, append, setTimeoutFn } = {}) {
  const revoked = [];
  const appended = [];
  const urlApi = {
    createObjectURL(blob) { assert.ok(blob instanceof Blob); return 'blob:ocs-demo'; },
    revokeObjectURL(url) { revoked.push(url); },
  };
  const documentRef = {
    body: { append(node) { if (append) append(node); appended.push(node); } },
    createElement(tag) {
      assert.equal(tag, 'a');
      return { click: click || (() => {}), remove() { this.removed = true; } };
    },
  };
  return { urlApi, documentRef, revoked, appended, setTimeoutFn };
}

test('downloads a local blob through a temporary link and schedules URL cleanup', () => {
  let scheduled;
  const env = harness({ setTimeoutFn(callback, delay) { scheduled = { callback, delay }; } });
  assert.equal(downloadLocalBlob(new Blob(['synthetic']), 'demo.pdf', env), true);
  assert.equal(env.appended.length, 1);
  assert.equal(env.appended[0].download, 'demo.pdf');
  assert.equal(env.appended[0].href, 'blob:ocs-demo');
  assert.equal(env.appended[0].removed, true);
  assert.deepEqual(env.revoked, []);
  assert.equal(scheduled.delay, 1000);
  scheduled.callback();
  assert.deepEqual(env.revoked, ['blob:ocs-demo']);
});

test('revokes the object URL if clicking the temporary link fails', () => {
  const env = harness({ click() { throw new Error('download blocked'); } });
  assert.throws(() => downloadLocalBlob(new Blob(['synthetic']), 'demo.pdf', env), /download blocked/);
  assert.deepEqual(env.revoked, ['blob:ocs-demo']);
});

test('revokes the URL if adding the temporary link fails', () => {
  const env = harness({ append() { throw new Error('DOM unavailable'); } });
  assert.throws(() => downloadLocalBlob(new Blob(['synthetic']), 'demo.pdf', env), /DOM unavailable/);
  assert.deepEqual(env.revoked, ['blob:ocs-demo']);
});

test('revokes immediately when delayed cleanup cannot be scheduled', () => {
  const env = harness({ setTimeoutFn() { throw new Error('timer unavailable'); } });
  assert.equal(downloadLocalBlob(new Blob(['synthetic']), 'demo.pdf', env), true);
  assert.deepEqual(env.revoked, ['blob:ocs-demo']);
});

test('rejects non-blob content and unsafe filenames before creating an object URL', () => {
  const env = harness();
  assert.throws(() => downloadLocalBlob('synthetic', 'demo.pdf', env), TypeError);
  assert.throws(() => downloadLocalBlob(new Blob(['synthetic']), '../demo.pdf', env), TypeError);
  assert.deepEqual(env.revoked, []);
});
