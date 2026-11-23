import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createGlobalSearchController, globalSearchContextKey, normalizeGlobalSearchQuery } from './global-search.js';

class FakeElement {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.listeners = new Map(); this.dataset = {}; this.attributes = {}; this.hidden = false; this.value = ''; this.id = ''; this.className = ''; this.textContent = ''; }
  createElement(tag) { return new FakeElement(tag); }
  addEventListener(type, callback) { const list = this.listeners.get(type) || []; list.push(callback); this.listeners.set(type, list); }
  removeEventListener(type, callback) { this.listeners.set(type, (this.listeners.get(type) || []).filter((item) => item !== callback)); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  replaceChildren(...children) { this.children = children; }
  append(...children) { this.children.push(...children); }
  dispatch(type, data = {}) {
    const event = { target: this, preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() { this.immediateStopped = true; }, ...data };
    for (const callback of this.listeners.get(type) || []) callback(event);
    return event;
  }
  contains(target) { return this === target || this.children.some((child) => child?.contains?.(target)); }
  closest(selector) {
    if (selector === '.global-search-result' && this.className === 'global-search-result') return this;
    return selector === '[data-global-search-kind][data-global-search-id]' && this.dataset.globalSearchKind && this.dataset.globalSearchId ? this : null;
  }
  querySelector(selector) {
    if (selector !== '.global-search-result') return null;
    for (const child of this.children) { if (child.className === 'global-search-result') return child; const nested = child.querySelector?.(selector); if (nested) return nested; }
    return null;
  }
  querySelectorAll(selector) {
    if (selector !== '.global-search-result') return [];
    return this.children.flatMap((child) => child.className === 'global-search-result' ? [child] : child.querySelectorAll?.(selector) || []);
  }
  focus() { this.focused = true; }
}

function createHarness(options = {}) {
  const input = new FakeElement('input');
  const panel = new FakeElement('div'); panel.id = 'globalSearchResults';
  const documentRef = new FakeElement('document');
  const selected = [];
  const timers = new Map(); let nextTimer = 1;
  const controller = createGlobalSearchController({
    input, panel, documentRef,
    getContext: options.getContext || (() => 'agency-a|adjuster'),
    search: options.search || (async () => ({ clients: [], claims: [], documents: [] })),
    onSelect: (kind, record) => selected.push({ kind, record }),
    debounceMs: 0,
    setTimer: options.setTimer || ((callback) => { const id = nextTimer++; timers.set(id, callback); return id; }),
    clearTimer: (id) => timers.delete(id),
    ...options.controllerOptions,
  });
  return { input, panel, documentRef, selected, controller, timers };
}

test('global search bounds input and binds results to agency, role, actor and permissions', () => {
  assert.equal(normalizeGlobalSearchQuery('  Synthetic   Client  '), 'Synthetic Client');
  assert.equal(normalizeGlobalSearchQuery('x'.repeat(120)).length, 100);
  const one = globalSearchContextKey({ actor: 'adjuster-a', agencyId: 'agency-a', role: 'Adjuster', claimRead: 'allowed' });
  const other = globalSearchContextKey({ actor: 'adjuster-b', agencyId: 'agency-a', role: 'Adjuster', claimRead: 'allowed' });
  assert.notEqual(one, other);
});

test('global search renders only allowlisted client, claim and document metadata', async () => {
  const harness = createHarness({ search: async () => ({
    clients: [{ id: 'client-1', displayName: 'Synthetic Client', status: 'active', email: 'private@example.invalid', phone: '555-0100', extra: 'secret' }],
    claims: [{ id: 'claim-1', clientId: 'client-1', clientName: 'Synthetic Client', claimNumber: 'OCS-DEMO-1', lossType: 'water', region: 'FL', stage: 'review', status: 'open', version: 2, privateData: 'secret' }],
    documents: [{ id: 'document-1', fileName: 'Synthetic policy.pdf', claimId: 'claim-1', claimReference: 'OCS-DEMO-1', clientReference: 'CLIENT-DEMO-1', documentType: 'policy_source', classification: 'internal', status: 'metadata_only', rawBytes: 'secret' }],
  }) });
  harness.input.value = 'Synthetic';
  await harness.controller.searchNow();
  assert.equal(harness.panel.hidden, false);
  assert.equal(harness.panel.children.length, 3);
  assert.equal(harness.panel.children[0].children[1].children[0].textContent, 'Synthetic Client');
  const claim = harness.panel.children[1].children[1].children[0];
  assert.equal(claim.textContent.includes('secret'), false);
  assert.equal(harness.panel.children[2].children[1].children[0].textContent, 'Synthetic policy.pdf');
  const clientButton = harness.panel.children[0].children[1];
  harness.panel.dispatch('click', { target: clientButton });
  assert.deepEqual(harness.selected, [{ kind: 'client', record: { id: 'client-1', displayName: 'Synthetic Client', status: 'active' } }]);
  assert.equal(harness.panel.hidden, true);
});

test('global search hides stale responses when the role or agency context changes', async () => {
  let context = 'agency-a|adjuster';
  let resolve;
  const harness = createHarness({
    getContext: () => context,
    search: () => new Promise((done) => { resolve = done; }),
  });
  harness.input.value = 'Synthetic';
  const pending = harness.controller.searchNow();
  context = 'agency-b|assistant';
  resolve({ clients: [{ id: 'client-b', displayName: 'Other Agency Client' }] });
  await pending;
  assert.equal(harness.panel.hidden, true);
});

test('global search supports loading, empty, error, keyboard, outside-close and debounce cancellation', async () => {
  const harness = createHarness({ search: async () => ({ clients: [], claims: [], documents: [] }) });
  harness.input.value = 'No match';
  await harness.controller.searchNow();
  assert.match(harness.panel.children[0].textContent, /Sin resultados/);
  harness.input.dispatch('keydown', { key: 'Escape' });
  assert.equal(harness.panel.hidden, true);
  harness.input.dispatch('input');
  assert.equal(harness.timers.size, 1);
  harness.documentRef.dispatch('click', { target: new FakeElement('button') });
  assert.equal(harness.panel.hidden, true);
  assert.equal(harness.timers.size, 0);
  assert.equal(harness.input.attributes['aria-expanded'], 'false');
});

test('global search converts endpoint failures to an accessible retry message', async () => {
  const harness = createHarness({ search: async () => { throw new Error('secret internal details'); } });
  harness.input.value = 'Synthetic';
  await harness.controller.searchNow();
  assert.equal(harness.panel.children[0].attributes.role, 'alert');
  assert.match(harness.panel.children[0].textContent, /vuelve a intentar/);
  assert.doesNotMatch(harness.panel.children[0].textContent, /secret internal details/);
});

test('global search Enter opens the focused result after keyboard navigation', async () => {
  const claim = { id: 'claim-keyboard', clientId: 'client-a', claimNumber: 'OCS-DEMO-21', clientName: 'Synthetic Client', lossType: 'wind', region: 'FL', stage: 'review', status: 'open' };
  const secondClaim = { ...claim, id: 'claim-keyboard-2', claimNumber: 'OCS-DEMO-22' };
  const harness = createHarness({ search: async () => ({ claims: [claim, secondClaim] }) });
  harness.input.value = 'OCS-DEMO-21';
  await harness.controller.searchNow();
  harness.input.dispatch('keydown', { key: 'ArrowDown' });
  const [first, second] = harness.panel.querySelectorAll('.global-search-result');
  assert.equal(first.focused, true);
  harness.panel.dispatch('keydown', { key: 'ArrowDown', target: first });
  assert.equal(second.focused, true);
  harness.panel.dispatch('keydown', { key: 'ArrowUp', target: second });
  assert.equal(first.focused, true);
  const enter = harness.panel.dispatch('keydown', { key: 'Enter', target: second });
  assert.equal(enter.defaultPrevented, true);
  assert.equal(enter.immediateStopped, true);
  assert.equal(harness.selected[0].kind, 'claim');
  assert.equal(harness.selected[0].record.id, 'claim-keyboard-2');
});

test('global search Enter in the input opens the first result when none is focused', async () => {
  const claim = { id: 'claim-default', clientId: 'client-a', claimNumber: 'OCS-DEMO-31', clientName: 'Synthetic Client', lossType: 'wind', region: 'FL', stage: 'review', status: 'open' };
  const harness = createHarness({ search: async () => ({ claims: [claim] }) });
  harness.input.value = 'OCS-DEMO-31';
  await harness.controller.searchNow();
  const enter = harness.input.dispatch('keydown', { key: 'Enter' });
  assert.equal(enter.defaultPrevented, true);
  assert.equal(harness.selected[0].record.id, 'claim-default');
});

test('global search is local-only, capability-gated, tenant-bound and routes to the chosen record', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const searchAdapter = source.match(/async function searchLocalGlobalRecords\(query,context\)\{[\s\S]*?\n\}/)?.[0] || '';
  const install = source.match(/function installLocalGlobalSearch\(\)\{[\s\S]*?\n\}/)?.[0] || '';
  const ensure = source.match(/async function ensureLocalGlobalSearchController\(input,panel\)\{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(searchAdapter, /if\(!actor\)/);
  for (const capability of ['clients.read', 'claims.read', 'documents.read']) assert.ok(searchAdapter.includes(`localApiCapabilityDecision('${capability}')`));
  for (const path of ['/v1/clients', '/v1/claims', '/v1/documents']) assert.ok(searchAdapter.includes(path));
  assert.match(searchAdapter, /URLSearchParams\(\{q:query,limit:'5'\}\)/);
  assert.match(searchAdapter, /localCustomerRequest\(\`\$\{path\}\?\$\{params\}\`,\{\},actor\)/);
  assert.match(install, /if\(!import\.meta\.env\.DEV\)return/);
  assert.match(install, /input\.addEventListener\('focus',mount\)/);
  assert.match(install, /input\.addEventListener\('input',mount\)/);
  assert.match(ensure, /import\('\.\/global-search\.js'\)/);
  assert.match(ensure, /openLocalDocumentClient\(record\.id\)/);
  assert.match(ensure, /openLocalApiClaimInWorkspace\(record,false,'tasks'\)/);
  assert.match(ensure, /classification:'',query:record\.fileName/);
  assert.match(ensure, /context!==localGlobalSearchContext\(\)/);
  assert.match(install, /ocs:capabilities-updated/);
});
