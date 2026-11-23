import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalReadinessVitePlugin } from './local-readiness-vite-plugin.js';

function invoke(plugin, request) {
  let handler;
  plugin.configureServer({ middlewares: { use(value) { handler = value; } } });
  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(value = '') { this.body = value; },
  };
  return Promise.resolve(handler(request, response, () => { response.next = true; })).then(() => response);
}

test('Vite readiness endpoint is development-only, GET-only, uncached and offline', async () => {
  let reads = 0;
  const plugin = createLocalReadinessVitePlugin({ collect: () => { reads += 1; return { source: 'local_offline_checker', externalConnectionsAttempted: false }; } });
  assert.equal(plugin.apply, 'serve');
  const response = await invoke(plugin, { method: 'GET', url: '/__ocs/local-readiness?refresh=1' });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(response.headers['X-Content-Type-Options'], 'nosniff');
  assert.deepEqual(JSON.parse(response.body), { source: 'local_offline_checker', externalConnectionsAttempted: false });
  const denied = await invoke(plugin, { method: 'POST', url: '/__ocs/local-readiness' });
  assert.equal(denied.statusCode, 405);
  assert.equal(reads, 1);
});

test('Vite readiness endpoint does not intercept unrelated routes and reports a stable error', async () => {
  const passThrough = await invoke(createLocalReadinessVitePlugin(), { method: 'GET', url: '/healthz' });
  assert.equal(passThrough.next, true);
  const unavailable = await invoke(createLocalReadinessVitePlugin({ collect: () => { throw new Error('private'); } }), { method: 'GET', url: '/__ocs/local-readiness' });
  assert.equal(unavailable.statusCode, 503);
  assert.deepEqual(JSON.parse(unavailable.body), { error: 'offline_readiness_snapshot_unavailable' });
});
