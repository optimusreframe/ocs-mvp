import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAgencyAuditLogController } from './agency-audit-log.js';

test('agency audit feed requests bounded pages and appends without duplicate rows', async () => {
  const urls = [];
  const pages = [
    { body: { items: [{ id: 'a', eventType: 'claim.created' }, { id: 'b', eventType: 'task.updated' }], nextCursor: 'cursor-1' } },
    { body: { items: [{ id: 'b', eventType: 'task.updated' }, { id: 'c', eventType: 'document.scan_clean' }], nextCursor: null } },
  ];
  const controller = createAgencyAuditLogController({ request: async (url) => { urls.push(url); return pages.shift(); }, getContext: () => 'agency-a|admin' });
  controller.setContext('agency-a|admin');
  assert.equal(await controller.load(), true);
  assert.equal(await controller.load({ more: true }), true);
  assert.deepEqual(urls, ['/v1/activity?limit=25', '/v1/activity?limit=25&cursor=cursor-1']);
  assert.deepEqual(controller.snapshot().items.map((item) => item.id), ['a', 'b', 'c']);
  assert.equal(controller.snapshot().nextCursor, null);
});

test('agency audit feed drops a late page after the selected tenant changes', async () => {
  let resolvePage;
  let context = 'agency-a|admin';
  const controller = createAgencyAuditLogController({ request: () => new Promise((resolve) => { resolvePage = resolve; }), getContext: () => context });
  controller.setContext(context);
  const pending = controller.load();
  context = 'agency-b|admin';
  controller.setContext(context);
  resolvePage({ body: { items: [{ id: 'foreign', eventType: 'claim.created' }], nextCursor: null } });
  assert.equal(await pending, false);
  assert.deepEqual(controller.snapshot().items, []);
  assert.equal(controller.snapshot().loaded, false);
});

test('agency audit feed converts API failures into a retryable fixed state', async () => {
  let attempts = 0;
  const controller = createAgencyAuditLogController({
    request: async () => { attempts += 1; if (attempts === 1) throw new Error('sensitive infrastructure detail'); return { body: { items: [], nextCursor: null } }; },
    getContext: () => 'agency-a|admin',
  });
  controller.setContext('agency-a|admin');
  assert.equal(await controller.load(), false);
  assert.equal(controller.snapshot().error, 'unavailable');
  assert.equal(await controller.load(), true);
  assert.equal(controller.snapshot().error, '');
  assert.equal(controller.snapshot().loaded, true);
});

test('agency audit screen uses the global audit permission and keeps event payloads out of the view', () => {
  const fullDemo = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
  const view = readFileSync(new URL('./agency-audit-log.js', import.meta.url), 'utf8');
  assert.match(fullDemo, /localApiHasCapability\('audit\.read_all'\)/);
  assert.match(fullDemo, /createAgencyAuditLogController\(\{request:localCustomerRequest/);
  assert.match(fullDemo, /data-agency-audit-log-host/);
  assert.match(fullDemo, /renderLocalAgencyAuditLog\(\{load:true\}\)/);
  assert.doesNotMatch(fullDemo, /screenId === 'support' && \/open agency audit log\/i\.test\(label\)\) \{ window\.go\?\.\('admin'\)/);
  assert.match(view, /item\.eventType/);
  assert.match(view, /item\.objectType/);
  assert.match(view, /item\.result/);
  assert.doesNotMatch(view, /item\.(?:actorId|changes|objectId)/);
});
