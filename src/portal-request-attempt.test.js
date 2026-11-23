import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createPortalRequestAttemptStore } from './portal-request-attempt.js';

test('a same-claim, same-content retry reuses its idempotency key without persistence', () => {
  let sequence = 0;
  const attempts = createPortalRequestAttemptStore({ createKey: () => `demo-key-${++sequence}` });
  const firstPayload = { category: 'general', title: 'Help', body: 'Synthetic question' };
  assert.equal(attempts.get('claim-a', firstPayload), 'demo-key-1');
  assert.equal(attempts.get('claim-a', { body: 'Synthetic question', title: 'Help', category: 'general' }), 'demo-key-1');
  assert.equal(sequence, 1);
});

test('changing the claim or any payload field starts a new create attempt', () => {
  let sequence = 0;
  const attempts = createPortalRequestAttemptStore({ createKey: () => `demo-key-${++sequence}` });
  const payload = { category: 'general', title: 'Help', body: 'Synthetic question' };
  assert.equal(attempts.get('claim-a', payload), 'demo-key-1');
  assert.equal(attempts.get('claim-b', payload), 'demo-key-2');
  assert.equal(attempts.get('claim-b', { ...payload, title: 'Updated help' }), 'demo-key-3');
});

test('clearing the attempt store after logout starts a fresh session attempt', () => {
  let sequence = 0;
  const attempts = createPortalRequestAttemptStore({ createKey: () => `demo-key-${++sequence}` });
  const payload = { category: 'general', title: 'Help', body: 'Synthetic question' };
  assert.equal(attempts.get('claim-a', payload), 'demo-key-1');
  attempts.clear();
  assert.equal(attempts.get('claim-a', payload), 'demo-key-2');
});

test('Portal request attempts stay in memory, are cleared on session redaction, and survive only ambiguous retries', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const clearState = source.match(/function clearLocalDemoPortalRequestState\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const submit = source.match(/form\.addEventListener\('submit',async\(event\)=>\{([\s\S]*?)\n    \}\);/)?.[1] ?? '';
  assert.match(source, /createPortalRequestAttemptStore/);
  assert.match(clearState, /portalRequestAttempts\.clear\(\)/);
  assert.match(submit, /portalRequestAttempts\.get\(claimId,payload\)/);
  assert.match(submit, /portalRequestAttempts\.clear\(\)/);
  assert.match(submit, /La respuesta no se confirmó; reintenta sin cambiar el contenido para evitar duplicados\./);
  assert.doesNotMatch(source, /(?:localStorage|sessionStorage)\.(?:setItem|getItem)\([^\n]*(?:portalRequestAttempts|portal-request)/);
});
