import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./staff-claim-document-panel.js', import.meta.url), 'utf8');
const redactDeniedActivityRead = source.match(/function redactDeniedActivityRead\(message\) \{[\s\S]*?\n  \}/)?.[0] ?? '';
const loadDocumentHistory = source.match(/async function loadDocumentHistory\(item, cursor = null\) \{[\s\S]*?\n  \}/)?.[0] ?? '';
const item = Object.freeze({ id: 'document-history-a' });

function makeRunner(client) {
  const state = {
    capabilities: ['claims.read', 'documents.read', 'documents.write', 'activity.read'],
    history: { [item.id]: { claimId: 'claim-a', items: [{ id: 'old-authorized-event', objectType: 'document', objectId: item.id }], nextCursor: 'next' } },
    historyErrors: Object.create(null), historyLoading: '', historyGeneration: 0, error: '',
  };
  const run = new Function('client', 'state', 'render', `
    const claimId = 'claim-a';
    const hasCapability = capability => state.capabilities.includes(capability);
    ${redactDeniedActivityRead}
    ${loadDocumentHistory}
    return { loadDocumentHistory, get state() { return state; } };
  `)(client, state, () => {});
  return { run, state };
}

test('document activity 403 clears only activity history and preserves authorized document access', async () => {
  const denied = Object.assign(new Error('Activity history denied.'), { status: 403 });
  const { run, state } = makeRunner({ async readActivity() { throw denied; } });
  await run.loadDocumentHistory(item, 'next');
  assert.equal(state.capabilities.includes('activity.read'), false);
  assert.equal(state.capabilities.includes('documents.read'), true);
  assert.equal(state.capabilities.includes('documents.write'), true);
  assert.deepEqual(Object.keys(state.history), []);
  assert.deepEqual(Object.keys(state.historyErrors), []);
  assert.equal(state.historyLoading, '');
  assert.match(state.error, /Activity history denied/);
});

test('a successful document activity page stays scoped to the current document', async () => {
  const page = { items: [{ id: 'new-event', objectType: 'document', objectId: item.id }], nextCursor: null };
  const { run, state } = makeRunner({ async readActivity() { return page; } });
  await run.loadDocumentHistory(item, 'next');
  assert.deepEqual(state.history[item.id].items.map(event => event.id), ['old-authorized-event', 'new-event']);
  assert.equal(state.capabilities.includes('activity.read'), true);
});
