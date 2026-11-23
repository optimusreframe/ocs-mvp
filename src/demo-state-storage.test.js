import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readdir, readFile } from 'node:fs/promises';
import { clearDemoStateStorage, readDemoState, writeDemoState } from './demo-state-storage.js';
import { DASHBOARD_PRIORITY_VIEWS_STORAGE_KEY } from './dashboard-priority-views.js';
import { COMMUNICATION_MATCH_DEMO_STORAGE_KEY } from './communication-match-demo-state.js';

function memoryStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test('demo entities survive a simulated reload and preserve edits and deletions', () => {
  const storage = memoryStorage();
  const defaults = () => ({ clients: [], tasks: [], documents: [], agency: null });
  const firstPage = readDemoState(storage, 'ocs-demo', defaults).state;
  firstPage.clients.push({ id: 'client-demo', name: 'Synthetic Client' });
  firstPage.tasks.push({ id: 'task-demo', title: 'Review demo file' });
  firstPage.documents.push({ id: 'document-demo', title: 'Synthetic policy metadata' });
  writeDemoState(storage, 'ocs-demo', firstPage);

  const reloaded = readDemoState(storage, 'ocs-demo', defaults).state;
  assert.equal(reloaded.clients[0].name, 'Synthetic Client');
  assert.equal(reloaded.tasks[0].title, 'Review demo file');
  assert.equal(reloaded.documents[0].title, 'Synthetic policy metadata');

  reloaded.clients[0].name = 'Edited Synthetic Client';
  reloaded.tasks = reloaded.tasks.filter((item) => item.id !== 'task-demo');
  writeDemoState(storage, 'ocs-demo', reloaded);
  const afterMutation = readDemoState(storage, 'ocs-demo', defaults).state;
  assert.equal(afterMutation.clients[0].name, 'Edited Synthetic Client');
  assert.deepEqual(afterMutation.tasks, []);
  assert.equal(afterMutation.documents[0].id, 'document-demo');
});

test('demo state merges new defaults and rejects malformed or array storage safely', () => {
  const storage = memoryStorage();
  storage.setItem('broken', '{');
  assert.deepEqual(readDemoState(storage, 'broken', () => ({ clients: [], tasks: [] })), {
    state: { clients: [], tasks: [] },
    recovered: true,
  });
  storage.setItem('array', '[]');
  assert.deepEqual(readDemoState(storage, 'array', () => ({ clients: [] })), {
    state: { clients: [] },
    recovered: false,
  });
  storage.setItem('older', JSON.stringify({ clients: [{ id: 'client-demo' }] }));
  assert.deepEqual(readDemoState(storage, 'older', () => ({ clients: [], tasks: [] })).state, {
    clients: [{ id: 'client-demo' }],
    tasks: [],
  });
});

test('demo state writes a sanitized clone without mutating the in-memory state', () => {
  const storage = memoryStorage();
  const state = { agency: { name: 'Demo Company' } };
  assert.equal(writeDemoState(storage, 'ocs-demo', state, (snapshot) => { snapshot.agency.name = 'Synthetic Demo Agency'; }), true);
  assert.equal(state.agency.name, 'Demo Company');
  assert.equal(JSON.parse(storage.getItem('ocs-demo')).agency.name, 'Synthetic Demo Agency');
});

test('demo state read recovers when browser storage cannot be accessed', () => {
  assert.deepEqual(readDemoState(null, 'ocs-demo', () => ({ clients: [], tasks: [] })), {
    state: { clients: [], tasks: [] },
    recovered: true,
  });
});

test('failed sanitized migration preserves recovered demo data and reports persistence failure', () => {
  const storage = {
    getItem: () => JSON.stringify({ clients: [{ id: 'client-demo' }], agency: { onboardingDemo: true } }),
    setItem() { throw new Error('quota exceeded'); },
  };
  const result = readDemoState(storage, 'ocs-demo', () => ({ clients: [], agency: null }), (state) => {
    state.agency = { onboardingDemo: true, name: 'Synthetic demo agency' };
    return true;
  });
  assert.equal(result.recovered, false);
  assert.equal(result.persistenceFailed, true);
  assert.equal(result.state.clients[0].id, 'client-demo');
  assert.equal(result.state.agency.name, 'Synthetic demo agency');
});

test('demo state write reports storage failures without throwing or mutating state', () => {
  const state = { clients: [{ id: 'client-demo', name: 'Synthetic Client' }] };
  const storage = { setItem() { throw new Error('quota exceeded'); } };
  assert.equal(writeDemoState(storage, 'ocs-demo', state), false);
  assert.equal(state.clients[0].name, 'Synthetic Client');
});

test('demo reset clears every known store and enumerated legacy demo key', () => {
  const storage = memoryStorage();
  storage.setItem('ocs-full-demo-state-v1', '{}');
  storage.setItem('ocs.browser-demo.tasks.v1', '[]');
  storage.setItem('ocs.whatsapp-assistant-demo.v1', '{"version":1,"rooms":[]}');
  storage.setItem('ocs-demo-old-client-records', '[]');
  storage.setItem('ocs-demo-attachment-quarantine-v1:agency-a', '[]');
  storage.setItem('ocs-demo-attachment-quarantine-annotations-v1:agency-b', '{}');
  storage.setItem('ocs-demo-whatsapp-assistant-v1:agency-a', '{"version":1}');
  storage.setItem('ocs-demo-email-intake-drafts-v1', '[]');
  storage.setItem('unrelated-local-preference', 'dark');
  assert.equal(clearDemoStateStorage(storage, ['ocs-full-demo-state-v1', 'ocs.browser-demo.tasks.v1', 'ocs.automation.browser-demo.v1', 'ocs.whatsapp-assistant-demo.v1']), true);
  assert.equal(storage.getItem('ocs-full-demo-state-v1'), null);
  assert.equal(storage.getItem('ocs.browser-demo.tasks.v1'), null);
  assert.equal(storage.getItem('ocs.whatsapp-assistant-demo.v1'), null);
  assert.equal(storage.getItem('ocs-demo-old-client-records'), null);
  assert.equal(storage.getItem('ocs-demo-attachment-quarantine-v1:agency-a'), null);
  assert.equal(storage.getItem('ocs-demo-attachment-quarantine-annotations-v1:agency-b'), null);
  assert.equal(storage.getItem('ocs-demo-whatsapp-assistant-v1:agency-a'), null);
  assert.equal(storage.getItem('ocs-demo-email-intake-drafts-v1'), null);
  assert.equal(storage.getItem('unrelated-local-preference'), 'dark');
});

test('demo reset includes saved Dashboard priority views without clearing unrelated preferences', async () => {
  const runtime = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const storage = memoryStorage();
  storage.setItem(DASHBOARD_PRIORITY_VIEWS_STORAGE_KEY, JSON.stringify({ 'staff:agency': [{ id: 'view-demo', name: 'My priorities' }] }));
  storage.setItem('ocs.claims-index-preferences.v1', JSON.stringify({ 'staff:agency': { status: 'open' } }));
  const registry = runtime.match(/const DEMO_STORAGE_KEYS = \[([^\]]+)\]/)?.[1] ?? '';
  assert.match(registry, /DASHBOARD_PRIORITY_VIEWS_STORAGE_KEY/);
  assert.equal(clearDemoStateStorage(storage, [DASHBOARD_PRIORITY_VIEWS_STORAGE_KEY]), true);
  assert.equal(storage.getItem(DASHBOARD_PRIORITY_VIEWS_STORAGE_KEY), null);
  assert.notEqual(storage.getItem('ocs.claims-index-preferences.v1'), null, 'search/sort preferences are not demo records');
});

test('every OCS browser-storage key is resettable, auto-cleared by the demo prefix, or explicitly retained', async () => {
  const sourceFiles = (await readdir(new URL('.', import.meta.url), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.js') && !entry.name.endsWith('.test.js') && !entry.name.startsWith('portal-preview-translations-'));
  const declarations = new Map();
  const keys = new Set();
  for (const entry of sourceFiles) {
    const source = await readFile(new URL(`./${entry.name}`, import.meta.url), 'utf8');
    for (const match of source.matchAll(/(?:export\s+)?const\s+([A-Z0-9_]+)\s*=\s*(['"])(ocs[^'"]+)\2/g)) {
      const [, name, , value] = match;
      declarations.set(name, value);
      if (/(?:_KEY|_KEY_PREFIX)$/.test(name)) keys.add(value);
    }
  }

  const demoSource = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const registryBody = demoSource.match(/const DEMO_STORAGE_KEYS = \[([^\]]+)\]/)?.[1] ?? '';
  const resettable = new Set([...registryBody.matchAll(/['"]([^'"]+)['"]/g)].map(([, value]) => value));
  resettable.add(COMMUNICATION_MATCH_DEMO_STORAGE_KEY);
  for (const [, identifier] of registryBody.matchAll(/\b([A-Z][A-Z0-9_]+)\b/g)) {
    if (declarations.has(identifier)) resettable.add(declarations.get(identifier));
  }
  const retained = new Set([
    'ocs.claims-index-preferences.v1',
    'ocs.client-create-attempt.v1',
    'ocs.automation-proposal-attempts.v1', // sessionStorage metadata only; retained until outcome review or explicit local removal
    'ocs-staff-active-agency-v1',
    'ocs:policy-extraction-job:v1:',
  ]);
  for (const key of keys) {
    assert.ok(key.startsWith('ocs-demo-') || resettable.has(key) || retained.has(key), `classify localStorage key ${key}`);
  }
  assert.ok(keys.size >= 15, 'the scan should cover all current OCS storage modules');
});

test('demo reset reports inaccessible storage and stops on removal failure', () => {
  assert.equal(clearDemoStateStorage(null, ['ocs-full-demo-state-v1']), false);
  const brokenStorage = { length: 0, key: () => null, removeItem() { throw new Error('blocked'); } };
  assert.equal(clearDemoStateStorage(brokenStorage, ['ocs-full-demo-state-v1']), false);
});

test('demo reset restores saved values when one removal fails partway through', () => {
  const values = new Map([['first', 'first-value'], ['second', 'second-value']]);
  let failOnce = true;
  const storage = {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem(key) {
      if (key === 'second' && failOnce) { failOnce = false; throw new Error('blocked'); }
      values.delete(key);
    },
  };
  assert.equal(clearDemoStateStorage(storage, ['first', 'second']), false);
  assert.equal(storage.getItem('first'), 'first-value');
  assert.equal(storage.getItem('second'), 'second-value');
});

test('runtime exposes failed main, automation, and workflow storage writes as a persistent warning', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /if \(saved\) \{ localPersistenceFailures\.delete\('state'\); demoStateRecoveryNotice = false; \}[\s\S]*?else localPersistenceFailures\.add\('state'\)/);
  assert.match(source, /function renderDemoStatePersistenceNotice\(\)[\s\S]*?notice\.setAttribute\('role', 'alert'\)[\s\S]*?may be lost on reload/);
  assert.match(source, /function saveBrowserDemoAutomations\(snapshot=\{items:localAutomationWorkspace\.browserItems,versions:localAutomationWorkspace\.browserVersions,runs:localAutomationWorkspace\.browserRuns,proposals:localAutomationWorkspace\.browserProposals\}\)\{try\{if\(localAutomationWorkspace\.browserStorageBlocked/);
  assert.match(source, /function commitBrowserDemoAutomations\(next\)[\s\S]*?commitAutomationBrowserDemoSnapshot\(current,next,snapshot=>saveBrowserDemoAutomations\(snapshot\)\)/);
  assert.match(source, /function saveBrowserDemoWorkflows\(snapshot=/);
  assert.match(source, /const DEMO_STORAGE_KEYS = \[STORE_KEY,[\s\S]*?'ocs\.retention-holds\.browser-demo\.v1',[\s\S]*?'ocs\.whatsapp-assistant-demo\.v1',[\s\S]*?DASHBOARD_PRIORITY_VIEWS_STORAGE_KEY,[\s\S]*?COMMUNICATION_MATCH_DEMO_STORAGE_KEY\]/);
  assert.match(source, /let storage = null;[\s\S]*?storage = window\.localStorage;[\s\S]*?if \(!clearDemoStateStorage\(storage, DEMO_STORAGE_KEYS\)\)[\s\S]*?markLocalPersistenceFailure\('reset'\)[\s\S]*?return;[\s\S]*?window\.location\.reload\(\)/);
});

test('demo reset clearly states that API database records are outside its scope', async () => {
  const runtime = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(runtime, /Restablecer demo'\s*,\s*'[^']*guardados en este navegador\.[^']*API en la base local no se borrarán\./);
  assert.match(html, /¿Restablecer los datos de demo guardados en este navegador\? Los registros sintéticos guardados por la API en la base local no se borrarán\./);
});

test('legacy inline reset fallback restores browser keys after a partial deletion failure and does not reload', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const fallback = html.match(/document\.getElementById\('resetDemo'\)[\s\S]*?\n/);
  assert.ok(fallback);
  const values = new Map([['ocs-demo-first', 'first-value'], ['ocs-full-demo-state-v1', 'state-value'], ['ocs-sidebar-expanded', '1']]);
  let failedOnce = false;
  let handler;
  let reloads = 0;
  let alertMessage = '';
  const localStorage = {
    getItem(key) { return values.get(key) ?? null; },
    removeItem(key) {
      if (key === 'ocs-full-demo-state-v1' && !failedOnce) { failedOnce = true; values.delete('ocs-demo-first'); delete this[key]; throw new Error('storage blocked'); }
      values.delete(key);
      delete this[key];
    },
    setItem(key, value) {
      values.set(key, String(value));
      Object.defineProperty(this, key, { configurable: true, enumerable: true, value: String(value) });
    },
  };
  for (const [key, value] of values) Object.defineProperty(localStorage, key, { configurable: true, enumerable: true, value });
  runInNewContext(fallback[0], {
    document: { getElementById: () => ({ addEventListener: (_event, callback) => { handler = callback; } }) },
    confirm: () => true,
    localStorage,
    location: { reload: () => { reloads += 1; } },
    alert: (message) => { alertMessage = message; },
  });
  assert.equal(typeof handler, 'function');
  handler();
  assert.equal(values.get('ocs-demo-first'), 'first-value');
  assert.equal(values.get('ocs-full-demo-state-v1'), 'state-value');
  assert.equal(values.get('ocs-sidebar-expanded'), '1');
  assert.equal(reloads, 0);
  assert.match(alertMessage, /no se recargó la página/);
});
