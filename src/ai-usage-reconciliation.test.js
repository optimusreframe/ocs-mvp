import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { aiUsageObservedCostMicros, aiUsageReconciliationPayload, renderAiUsageReconciliationDialog } from './ai-usage-reconciliation.js';

const demoSource = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const dashboardSource = await readFile(new URL('./ai-usage-dashboard.js', import.meta.url), 'utf8');

class FakeElement {
  constructor(tagName) { this.tagName = tagName; this.children = []; this.attributes = {}; this.handlers = {}; this.disabled = false; this.hidden = false; this.value = ''; this.name = ''; this._text = ''; }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(name, handler) { this.handlers[name] = handler; }
  remove() { this.removed = true; }
  add(option) { this.children.push(option); }
  get textContent() { return this._text + this.children.map((child) => child.textContent ?? child.text ?? '').join(''); }
  set textContent(value) { this._text = String(value); this.children = []; }
}

async function withFakeDom(fn) {
  const previousDocument = globalThis.document;
  const previousOption = globalThis.Option;
  globalThis.document = { createElement: (tag) => new FakeElement(tag) };
  globalThis.Option = function Option(text, value) { return { text, value }; };
  try { return await fn(); }
  finally {
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
    if (previousOption === undefined) delete globalThis.Option; else globalThis.Option = previousOption;
  }
}

function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children || []) { const match = find(child, predicate); if (match) return match; }
  return null;
}

function reservation(reservationId = 'reservation-synthetic-1') {
  return { reservationId, provider: 'anthropic-demo', model: 'demo-model', attempt: 2, reservedCostMicros: '120000', jobId: 'job-synthetic-1', providerStartedAt: '2026-11-02T12:00:00.000Z', review: null };
}

test('AI usage reconciliation converts USD text to exact bounded microdollars', () => {
  assert.equal(aiUsageObservedCostMicros('0.09'), '90000');
  assert.equal(aiUsageObservedCostMicros('5'), '5000000');
  assert.equal(aiUsageObservedCostMicros('0.000001'), '1');
  assert.equal(aiUsageObservedCostMicros('5000'), '5000000000');
  assert.throws(() => aiUsageObservedCostMicros('0'), /mayor que cero|greater than zero/);
  assert.throws(() => aiUsageObservedCostMicros('5000.000001'), /no superar USD 5,000|not exceed USD 5,000/);
  assert.throws(() => aiUsageObservedCostMicros('1.1234567'), /seis decimales|six decimals/);
  assert.throws(() => aiUsageObservedCostMicros('1e2'), /seis decimales|six decimals/);
});

test('AI review decisions produce a closed local observation payload', () => {
  assert.deepEqual(aiUsageReconciliationPayload('provider_charge_observed', '0.09'), {
    decision: 'provider_charge_observed', decisionCode: 'provider_record_matched', observedCostMicros: '90000',
  });
  assert.deepEqual(aiUsageReconciliationPayload('no_provider_charge_observed'), {
    decision: 'no_provider_charge_observed', decisionCode: 'no_record_found', observedCostMicros: null,
  });
  assert.deepEqual(aiUsageReconciliationPayload('follow_up_required'), {
    decision: 'follow_up_required', decisionCode: 'record_pending', observedCostMicros: null,
  });
  assert.throws(() => aiUsageReconciliationPayload('unknown'), /decisión de conciliación válida|valid reconciliation/);
});

test('reconciliation dialog records an Admin observation without settling or releasing the local ledger', async () => {
  await withFakeDom(async () => {
    const calls = [];
    const dialog = renderAiUsageReconciliationDialog({
      items: [reservation()],
      onSave: async (input) => { calls.push(input); return { review: { decision: input.payload.decision, version: 1, observedCostMicros: input.payload.observedCostMicros } }; },
    });
    assert.match(dialog.textContent, /no contacta al proveedor/i);
    const decision = find(dialog, (node) => node.tagName === 'select');
    const amount = find(dialog, (node) => node.name === 'observedUsd');
    const form = find(dialog, (node) => node.tagName === 'form');
    const save = find(form, (node) => node.tagName === 'button');
    assert.equal(amount.disabled, true, 'cost entry remains disabled unless a charge was observed');
    decision.value = 'provider_charge_observed';
    decision.handlers.change();
    amount.value = '0.09';
    await form.handlers.submit({ preventDefault() {} });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].payload, { decision: 'provider_charge_observed', decisionCode: 'provider_record_matched', observedCostMicros: '90000' });
    assert.equal(calls[0].expectedVersion, 0);
    assert.match(dialog.textContent, /El ledger de costos permanece sin cambios/);
    assert.match(dialog.textContent, /La reserva sigue abierta/);
    assert.equal(save.disabled, false);
  });
});

test('reconciliation dialog validates observed cost, shows save errors, and restores the action control', async () => {
  await withFakeDom(async () => {
    let saveCalls = 0;
    const dialog = renderAiUsageReconciliationDialog({ items: [reservation()], onSave: async () => { saveCalls++; throw new Error('La revisión cambió; vuelve a cargarla.'); } });
    const decision = find(dialog, (node) => node.tagName === 'select');
    const amount = find(dialog, (node) => node.name === 'observedUsd');
    const form = find(dialog, (node) => node.tagName === 'form');
    const save = find(form, (node) => node.tagName === 'button');
    decision.value = 'provider_charge_observed'; decision.handlers.change(); amount.value = '0';
    await form.handlers.submit({ preventDefault() {} });
    assert.equal(saveCalls, 0, 'invalid cost is rejected before an API write');
    assert.match(dialog.textContent, /mayor que cero/);
    amount.value = '0.50';
    await form.handlers.submit({ preventDefault() {} });
    assert.equal(saveCalls, 1);
    assert.match(dialog.textContent, /vuelve a cargarla/);
    assert.equal(save.disabled, false, 'failed saves remain retryable');
  });
});

test('reconciliation dialog paginates additional synthetic reservations and preserves retry on page failure', async () => {
  await withFakeDom(async () => {
    let fail = true;
    const dialog = renderAiUsageReconciliationDialog({
      items: [reservation()], nextCursor: 'synthetic-cursor', onSave: async () => ({ review: { decision: 'follow_up_required', version: 1 } }),
      onLoadMore: async (cursor) => { assert.equal(cursor, 'synthetic-cursor'); if (fail) throw new Error('La página no está disponible.'); return { items: [reservation('reservation-synthetic-2')], nextCursor: null }; },
    });
    const loadMore = find(dialog, (node) => node.tagName === 'button' && node.textContent === 'Cargar más');
    assert.equal(loadMore.hidden, false);
    await loadMore.handlers.click();
    assert.match(dialog.textContent, /La página no está disponible/);
    assert.equal(loadMore.disabled, false);
    fail = false;
    await loadMore.handlers.click();
    assert.match(dialog.textContent, /1 reservas adicionales cargadas/);
    assert.equal(find(dialog, (node) => node.textContent.includes('reservation-synthetic-2')) !== null, true);
    assert.equal(loadMore.hidden, true);
  });
});

test('the tenant AI reconciliation queue remains Admin-only, stale-response guarded, and disconnected from providers', () => {
  const dashboard = demoSource.match(/function syncAiPolicyDashboard\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const queue = demoSource.match(/async function openLocalAiUsageReconciliation\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(dashboard, /import\.meta\.env\.DEV&&state\.roleDemo==='Admin'/);
  assert.match(dashboard, /started===0/);
  assert.match(queue, /if\(!import\.meta\.env\.DEV\|\|state\.roleDemo!=='Admin'\|\|!localApiDemoActor\(\)\)return/);
  assert.match(queue, /localCustomerRequest\('\/v1\/agency\/ai-usage\/reconciliations\?limit=50'/);
  assert.match(queue, /request!==localAiUsage\.reconciliationRequest\|\|actor!==localApiDemoActor\(\)\|\|state\.roleDemo!=='Admin'/);
  assert.match(queue, /const \{renderAiUsageReconciliationDialog\}=await import\('\.\/ai-usage-reconciliation\.js'\)/,'load the Admin-only dialog only after its list response is current');
  assert.match(queue, /await import\('\.\/ai-usage-reconciliation\.js'\);\s*if\(request!==localAiUsage\.reconciliationRequest\|\|actor!==localApiDemoActor\(\)\|\|state\.roleDemo!=='Admin'\)return/,'recheck role and actor after the lazy module resolves');
  assert.match(queue, /method:'PUT',[\s\S]*?'if-match':`"\$\{expectedVersion\}"`/);
  assert.match(queue, /void loadLocalAiUsage\(true\)/);
  assert.match(queue, /renderAiUsageReconciliationDialog/);
  assert.match(dashboardSource, /provider execution disabled/);
  assert.match(demoSource, /no provider connected|provider disconnected/);
  assert.doesNotMatch(queue, /fetch\(['"]https?:|gmail|anthropic\.com|openai\.com/i);
});
