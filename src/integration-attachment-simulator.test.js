import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

test('attachment metadata simulator submit is not intercepted as an integration setting action', () => {
  const start = source.indexOf('function handleSemanticControl(button, event)');
  const end = source.indexOf('\nfunction installFullNavigationHandlers()', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const handler = source.slice(start, end);
  const simulatorGuard = handler.indexOf("if (button.closest('[data-email-attachment-simulator]')) return false;");
  const integrationFallback = handler.indexOf("if (screenId === 'integrations') {");
  assert.notEqual(simulatorGuard, -1, 'the simulator submit button must reach its own form handler');
  assert.ok(integrationFallback > simulatorGuard, 'the integration fallback must run after the simulator guard');
});
