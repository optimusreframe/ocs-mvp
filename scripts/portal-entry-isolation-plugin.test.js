import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPortalEntryIsolationPlugin } from './portal-entry-isolation-plugin.js';
test('production isolates classic scripts preserving exact bodies and leaves modules/data/external scripts alone', () => {
  const transform = createPortalEntryIsolationPlugin();
  assert.equal(transform.apply, 'build'); assert.equal(transform.transformIndexHtml.order, 'post');
  const html = '<body class="onboarding-mode"><script>\nconst x = 1;\n</script><script type="module" src="/src/bootstrap.js"></script><script type="application/json">{"a":1}</script><script src="/external.js"></script></body>';
  const output = transform.transformIndexHtml.handler(html);
  assert.ok(output.includes('class="onboarding-mode ocs-entry-pending"'));
  assert.ok(output.includes('<script type="application/x-ocs-shell" data-ocs-shell-script>\nconst x = 1;\n</script>'));
  assert.ok(output.includes('<script type="module" src="/src/bootstrap.js"></script>'));
  assert.ok(output.includes('<script type="application/json">{"a":1}</script>'));
  assert.ok(output.includes('<script src="/external.js"></script>'));
});
test('actual index classic globals retained byte-for-byte, not wrapped into a new scope', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const output = createPortalEntryIsolationPlugin().transformIndexHtml.handler(html);
  const bodies = value => [...value.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(([, attrs]) => !/\b(?:src|type)\s*=/.test(attrs)).map(([, , body]) => body);
  const inert = [...output.matchAll(/<script[^>]*data-ocs-shell-script>([\s\S]*?)<\/script>/gi)].map(([, body]) => body);
  assert.equal(inert.length, 2); assert.deepEqual(inert, bodies(html));
});
