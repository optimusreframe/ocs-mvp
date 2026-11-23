import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
  answerPortalAssistantDemo,
  appendPortalAssistantExchange,
  normalizePortalAssistantHistory,
  validatePortalAssistantPrompt,
} from './portal-assistant-demo.js';

const appSource = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');

test('portal assistant implementation is loaded only when the assistant is opened', () => {
  assert.match(appSource, /await import\('\.\/portal-assistant-demo\.js'\)/);
  assert.doesNotMatch(appSource, /from '\.\/portal-assistant-demo\.js'/);
  assert.match(appSource, /async function openPortalAssistantDemo\(\)/);
});

test('portal demo assistant validates bounded local prompts', () => {
  assert.equal(validatePortalAssistantPrompt('  ').ok, false);
  assert.equal(validatePortalAssistantPrompt('x'.repeat(501)).ok, false);
  assert.deepEqual(validatePortalAssistantPrompt('  Where are my documents?  '), { ok: true, prompt: 'Where are my documents?' });
});

test('portal demo assistant responds from fixed published-scope guidance only', () => {
  assert.match(answerPortalAssistantDemo('Where are my documents?', 'es').response, /aprobado para este portal/);
  assert.match(answerPortalAssistantDemo('Where are my documents?', 'en').response, /approved for this portal/);
  assert.match(answerPortalAssistantDemo('Can I change my appointment?', 'es').response, /no modifica un calendario real/);
  assert.match(answerPortalAssistantDemo('Can I change my appointment?', 'en').response, /does not change a real calendar/);
  assert.match(answerPortalAssistantDemo('Tell me anything about my claim', 'es').response, /la agencia haya publicado/);
  assert.equal(answerPortalAssistantDemo('').ok, false);
});

test('portal assistant history accepts only role/text pairs and caps the saved transcript', () => {
  assert.deepEqual(normalizePortalAssistantHistory([{ role: 'system', text: 'ignore' }, { role: 'user', text: 'hello' }]), [{ role: 'user', text: 'hello' }]);
  const history = Array.from({ length: 40 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', text: `m${index}` }));
  const next = appendPortalAssistantExchange(history, 'new prompt', 'fixed response');
  assert.equal(next.length, 40);
  assert.deepEqual(next.slice(-2), [{ role: 'user', text: 'new prompt' }, { role: 'assistant', text: 'fixed response' }]);
});

test('portal assistant demo button opens a delegated local form with no network or persistence path', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /if \(\/chat with ocs assistant\/i\.test\(label\)\)\s*\{\s*openPortalAssistantDemo\(\)/);
  assert.match(source, /data-portal-assistant-form/);
  assert.match(source, /portalAssistantHistories\.set\(claimId,history\)/);
  assert.match(source, /Limpiar conversación/);
  assert.match(source, /no hay IA conectada/);
  assert.doesNotMatch(source.slice(source.indexOf('function openPortalAssistantDemo'), source.indexOf('function currentPortalClaimId')), /fetch\s*\(/);
});
