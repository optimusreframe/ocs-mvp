import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { prepareAutomationScheduledCancelRetry } from './automation-scheduled-cancel-retry.js';

const input = { actor: 'actor-a', context: 'agency-a|admin|automation-manage', actionId: 'action-a' };

test('automation cancellation retains the exact key for the same actor, tenant context, and action', () => {
  const first = prepareAutomationScheduledCancelRetry(null, { ...input, makeId: () => 'automation-cancel-key-1' });
  const replay = prepareAutomationScheduledCancelRetry(first, { ...input, makeId: () => 'automation-cancel-key-2' });
  assert.equal(replay, first);
  assert.equal(replay.idempotencyKey, 'automation-cancel-key-1');
});

test('automation cancellation rotates the key when the actor, tenant context, or action changes', () => {
  const first = prepareAutomationScheduledCancelRetry(null, { ...input, makeId: () => 'automation-cancel-key-1' });
  for (const change of [
    { actor: 'actor-b' },
    { context: 'agency-b|admin|automation-manage' },
    { actionId: 'action-b' },
  ]) {
    const next = prepareAutomationScheduledCancelRetry(first, { ...input, ...change, makeId: () => 'automation-cancel-key-2' });
    assert.notEqual(next.idempotencyKey, first.idempotencyKey);
  }
});

test('automation cancellation fails closed for missing scope or malformed keys', () => {
  assert.throws(() => prepareAutomationScheduledCancelRetry(null, { ...input, actor: '', makeId: () => 'valid-cancel-key-123' }), /context/i);
  assert.throws(() => prepareAutomationScheduledCancelRetry(null, { ...input, makeId: () => 'short' }), /key/i);
});

test('automation queue retains uncertain cancellations and exposes an exact retry in the same scope', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const cancel = source.slice(source.indexOf('async function cancelLocalAutomationScheduledAction'), source.indexOf('\nasync function loadLocalAutomationScheduledActions'));
  assert.match(cancel, /prepareAutomationScheduledCancelRetry\(retrying\?current:null/);
  assert.match(cancel, /'idempotency-key':attempt\.idempotencyKey/);
  assert.match(cancel, /scheduledCancelRetries\[item\.id\]=attempt/);
  assert.match(cancel, /if\(!retryable\)delete localAutomationWorkspace\.scheduledCancelRetries\[item\.id\]/);
  assert.match(source, /canRetryCancel\?['"]Reintentar cancelación['"]:['"]Cancelar['"]/);
  assert.match(cancel, /context!==localAutomationContext\(\)\|\|actor!==localApiDemoActor\(\)/);
});
