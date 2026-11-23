import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchWithTimeout } from './fetch-with-timeout.js';

test('fetchWithTimeout aborts a stalled request and rejects after its configured deadline', async () => {
  let aborted = false;
  await assert.rejects(fetchWithTimeout((_url, options) => new Promise((_, reject) => {
    options.signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); }, { once: true });
  }), '/local', {}, 5), /timed out/);
  assert.equal(aborted, true);
});

test('fetchWithTimeout preserves synchronous transport failures without leaving a timer active', async () => {
  const start = Date.now();
  await assert.rejects(fetchWithTimeout(() => { throw new Error('offline'); }, '/local', {}, 500), /offline/);
  assert.ok(Date.now() - start < 250);
});

test('fetchWithTimeout forwards options and the abort signal, then returns the response', async () => {
  let observed;
  const response = { status: 200 };
  const result = await fetchWithTimeout((url, options) => {
    observed = { url, options };
    return Promise.resolve(response);
  }, '/local', { credentials: 'same-origin' }, 500);
  assert.equal(result, response);
  assert.equal(observed.url, '/local');
  assert.equal(observed.options.credentials, 'same-origin');
  assert.equal(observed.options.signal.aborted, false);
});
