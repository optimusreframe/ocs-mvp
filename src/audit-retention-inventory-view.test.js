import assert from 'node:assert/strict';
import test from 'node:test';
import {
  loadAuditRetentionInventory,
  refreshAuditRetentionInventory,
  renderAuditRetentionInventory,
  validateAuditRetentionInventory,
} from './audit-retention-inventory-view.js';
import { loadPortalPreviewTranslations, translatePortalPreviewText } from './portal-preview-i18n.js';

const demoInventory = Object.freeze({
  eventCount: 24,
  ageBuckets: Object.freeze([
    Object.freeze({ bucket: 'last_24_hours', count: 5 }),
    Object.freeze({ bucket: '1_to_30_days', count: 13 }),
    Object.freeze({ bucket: '31_to_90_days', count: 4 }),
    Object.freeze({ bucket: 'over_90_days', count: 2 }),
  ]),
  resultCounts: Object.freeze({ success: 19, denied: 3, failure: 2 }),
  previewOnly: true,
  deletionEnabled: false,
  externalServices: false,
});

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.textContent = '';
  }

  append(...children) { this.children.push(...children); }
  setAttribute(name, value) { this.attributes[name] = value; }
}

function withFakeDocument(run) {
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: (tagName) => new FakeElement(tagName) };
  try { return run(); } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
}

function collectText(node) {
  return [node.textContent, ...node.children.map(collectText)].filter(Boolean).join('\n');
}

test('audit inventory accepts only complete non-negative aggregate counts and preview-only flags', () => {
  assert.equal(validateAuditRetentionInventory(demoInventory), true);
  assert.equal(validateAuditRetentionInventory({ ...demoInventory, deletionEnabled: true }), false);
  assert.equal(validateAuditRetentionInventory({ ...demoInventory, externalServices: true }), false);
  assert.equal(validateAuditRetentionInventory({ ...demoInventory, eventCount: -1 }), false);
  assert.equal(validateAuditRetentionInventory({ ...demoInventory, resultCounts: { ...demoInventory.resultCounts, denied: Number.MAX_SAFE_INTEGER + 1 } }), false);
  assert.equal(validateAuditRetentionInventory({ ...demoInventory, resultCounts: { success: 24, denied: 3, failure: 2 } }), false);
  assert.equal(validateAuditRetentionInventory({ ...demoInventory, ageBuckets: demoInventory.ageBuckets.map((item, index) => index ? item : { ...item, count: 25 }) }), false);
  assert.equal(validateAuditRetentionInventory({ ...demoInventory, ageBuckets: demoInventory.ageBuckets.slice(1) }), false);
  assert.equal(validateAuditRetentionInventory({ ...demoInventory, ageBuckets: [...demoInventory.ageBuckets, demoInventory.ageBuckets[0]] }), false);
  assert.equal(validateAuditRetentionInventory({ ...demoInventory, resultCounts: { success: 24, denied: 0 } }), false);
  assert.equal(validateAuditRetentionInventory(null), false);
});

test('API inventory loading validates the aggregate response and keeps the endpoint read-only', async () => {
  let requestedPath;
  const loaded = await loadAuditRetentionInventory({
    apiMode: true,
    request: async (path) => { requestedPath = path; return { body: demoInventory }; },
  });
  assert.equal(requestedPath, '/v1/agency/audit-retention-inventory');
  assert.equal(loaded, demoInventory);

  await assert.rejects(
    loadAuditRetentionInventory({ apiMode: true, request: async () => ({ body: { ...demoInventory, ageBuckets: [] } }) }),
    { message: 'La API devolvió un resumen de auditoría no válido.' },
  );
});

test('refresh renders loading, commits the current actor result, and normalizes transport errors', async () => {
  const state = { auditRequest: 0, auditInventory: null, auditInventoryLoading: false, auditInventoryError: '' };
  let renderCount = 0;
  await refreshAuditRetentionInventory({
    state,
    actor: 'admin-a',
    apiMode: true,
    request: async () => ({ body: demoInventory }),
    isCurrentActor: (actor) => actor === 'admin-a',
    render: () => { renderCount += 1; },
  });
  assert.equal(state.auditInventoryLoading, false);
  assert.equal(state.auditInventoryError, '');
  assert.equal(state.auditInventory, demoInventory);
  assert.equal(renderCount, 2);

  await refreshAuditRetentionInventory({
    state,
    actor: 'admin-a',
    apiMode: true,
    request: async () => { throw new Error('/private/tenant/claim storage details'); },
    isCurrentActor: (actor) => actor === 'admin-a',
    render: () => { renderCount += 1; },
  });
  assert.equal(state.auditInventoryError, 'No se pudo actualizar el resumen de auditoría.');
  assert.doesNotMatch(state.auditInventoryError, /private|tenant|claim/i);
  assert.equal(state.auditInventoryLoading, false);
});

test('late success and failure after an actor switch cannot replace the active inventory or expose old errors', async () => {
  for (const rejectRequest of [false, true]) {
    let activeActor = 'admin-a';
    let finishRequest;
    const response = new Promise((resolve, reject) => { finishRequest = rejectRequest ? reject : resolve; });
    const state = { auditRequest: 0, auditInventory: null, auditInventoryLoading: false, auditInventoryError: '' };
    let renderCount = 0;
    const pending = refreshAuditRetentionInventory({
      state,
      actor: 'admin-a',
      apiMode: true,
      request: () => response,
      isCurrentActor: (actor) => actor === activeActor,
      render: () => { renderCount += 1; },
    });
    activeActor = 'admin-b';
    state.auditRequest += 1;
    state.auditInventory = demoInventory;
    state.auditInventoryLoading = false;
    state.auditInventoryError = '';
    const renderCountAtSwitch = renderCount;
    if (rejectRequest) finishRequest(new Error('/old/agency/private/path'));
    else finishRequest({ body: { ...demoInventory, eventCount: 90 } });
    await pending;
    assert.equal(state.auditInventory, demoInventory);
    assert.equal(state.auditInventoryLoading, false);
    assert.equal(state.auditInventoryError, '');
    assert.equal(renderCount, renderCountAtSwitch);
  }
});

test('aggregate inventory is bilingual, visibly loading, and never renders invalid or event-level details', async () => {
  await loadPortalPreviewTranslations('en');
  const panel = withFakeDocument(() => renderAuditRetentionInventory({
    inventory: demoInventory,
    loading: false,
    error: '',
    apiMode: true,
    disabled: false,
    language: 'en-US',
    translate: translatePortalPreviewText,
  }));
  const englishText = collectText(panel);
  assert.match(panel.attributes['aria-label'], /Aggregate audit inventory/);
  assert.match(englishText, /Audit · aggregate volume/);
  assert.match(englishText, /24 audit events · read-only · no deletion · Agency-scoped local API/);
  assert.match(englishText, /Last 24 hours: 5/);
  assert.match(englishText, /Denied: 3/);
  assert.doesNotMatch(englishText, /Auditoría|Antigüedad|Denegados/);
  assert.match(englishText, /no events, people, objects, identifiers, or content/i);
  assert.doesNotMatch(englishText, /OCS-26-|@example\.invalid|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}/i);

  const loadingPanel = withFakeDocument(() => renderAuditRetentionInventory({
    inventory: null,
    loading: true,
    error: '',
    apiMode: false,
    disabled: true,
    language: 'es',
  }));
  assert.equal(loadingPanel.children.find((child) => child.tagName === 'p' && child.attributes.role === 'status')?.textContent, 'Consultando el resumen agregado de auditoría…');

  const invalidPanel = withFakeDocument(() => renderAuditRetentionInventory({
    inventory: { ...demoInventory, ageBuckets: [] },
    loading: false,
    error: 'La API devolvió un resumen de auditoría no válido.',
    apiMode: true,
    disabled: false,
    language: 'en',
    translate: translatePortalPreviewText,
  }));
  const invalidText = collectText(invalidPanel);
  assert.match(invalidText, /The API returned an invalid audit summary/);
  assert.doesNotMatch(invalidText, /24 audit events/);
});
