import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStaffAccessPoliciesAdmin } from './staff-access-policies-admin.js';
import { loadPortalPreviewTranslations, translatePortalPreviewText } from './portal-preview-i18n.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const screen = readFileSync(resolve(root, 'src/staff-access-policies-admin.js'), 'utf8');
const entry = readFileSync(resolve(root, 'src/staff-entry.js'), 'utf8');
const adapter = readFileSync(resolve(root, 'src/staff-entry-access-policies-admin.js'), 'utf8');
const css = readFileSync(resolve(root, 'src/staff-entry.css'), 'utf8');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const staffAuthGateView = readFileSync(resolve(root, 'src/staff-auth-gate-view.js'), 'utf8');
const authenticatedWorkspace = `${demo}\n${staffAuthGateView}`;

await Promise.all([loadPortalPreviewTranslations('es'), loadPortalPreviewTranslations('en')]);

class ControllerElement {
  constructor(tagName) { this.tagName = tagName.toUpperCase(); this.dataset = {}; this.children = []; this.listeners = {}; this.attributes = {}; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  focus() { this.focused = true; }
  querySelector(selector) {
    const match = selector.match(/^\[data-([a-z0-9-]+)(?:="([^"]*)")?\]$/);
    if (!match) return null;
    const key = match[1].replace(/-([a-z])/g, (_full, letter) => letter.toUpperCase());
    const visit = node => {
      if (Object.hasOwn(node.dataset, key) && (match[2] === undefined || node.dataset[key] === match[2])) return node;
      for (const child of node.children || []) { const found = visit(child); if (found) return found; }
      return null;
    };
    return visit(this);
  }
}
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const policy = (role, version, overrides = {}) => ({
  role, clientScope: 'assigned_or_created', claimScope: 'assigned_or_created', taskScope: 'assigned_or_created',
  clientContactVisibility: 'visible', mortgageVisibility: 'visible', documentAccess: 'standard_only', noteAccess: 'standard_only',
  version, updatedAt: '2026-12-06T12:00:00.000Z', ...overrides,
});
const findDataset = (root, key) => {
  if (Object.hasOwn(root.dataset || {}, key)) return root;
  for (const child of root.children || []) { const found = findDataset(child, key); if (found) return found; }
  return null;
};
const findText = (root, text) => {
  if (root.textContent === text) return root;
  for (const child of root.children || []) { const found = findText(child, text); if (found) return found; }
  return null;
};
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const useControllerDom = t => {
  const originalDocument = globalThis.document, originalElement = globalThis.Element;
  globalThis.document = { createElement: tag => new ControllerElement(tag) };
  globalThis.Element = ControllerElement;
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
    if (originalElement === undefined) delete globalThis.Element; else globalThis.Element = originalElement;
  });
};

test('access policy administration is reachable only from the authenticated agency Admin workspace', () => {
  const gate = authenticatedWorkspace.match(/if\(context.staffClaimsView==='home'\)\{([\s\S]*?)\n    \}else if\(context.staffClaimsView==='custom-fields'\)/)?.[1] || '';
  assert.match(gate, /auth\.selectedAgency\.role==='agency_admin'\)button\('Alcance y visibilidad'/);
  assert.match(gate, /createStaffAccessPoliciesAdmin\(\{client/);
  assert.match(authenticatedWorkspace, /context.staffClaimsView==='access-policies'[\s\S]*?staffAccessPoliciesAdmin\.mount\(mount\)/);
  assert.doesNotMatch(screen, /localApiDemoActor|x-ocs-local-demo-actor/);
  assert.match(entry, /if\(customFieldsManage\)add\(t\('Alcance y visibilidad','Access scope and visibility'\),openAccessPoliciesAdmin\)\.dataset\.staffAccessPoliciesOpen=''/);
  assert.match(entry, /back\.dataset\.staffAccessPoliciesBack\s*=\s*''/);
  assert.match(entry, /await inspect\(\);\s*document\.querySelector\('\[data-staff-access-policies-open\]'\)\?\.focus\(\)/);
  assert.match(adapter, /agency\.access\.manage/);
  assert.match(adapter, /await requireAuthority\(\);[\s\S]*?client\[name\]\(\.\.\.args\)/);
  for (const operation of ['readAccessPolicies', 'readAccessPolicyHistory', 'updateAccessPolicy', 'restoreAccessPolicyHistory']) {
    assert.match(adapter, new RegExp(`'${operation}'`));
  }
  assert.match(adapter, /await requireAuthority\(\);\s*return result/);
  assert.match(css, /\[data-staff-access-policies-host\]/);
  assert.match(css, /\.staff-access-policy-fields\s*\{[^}]*min\(100%, 14rem\)/);
});

test('access policy controls cover all enforced client, claim, task, contact, mortgage and document scopes', () => {
  for (const field of ['clientScope', 'claimScope', 'taskScope', 'clientContactVisibility', 'mortgageVisibility', 'documentAccess', 'noteAccess']) {
    assert.match(screen, new RegExp(`\\['${field}',`));
  }
  assert.match(screen, /La API vuelve a aplicar la política por solicitud/);
  assert.match(screen, /select\.dataset\.accessPolicyField = key/);
  assert.match(screen, /data-access-policy-save/);
  assert.match(screen, /data-access-policy-discard/);
});

test('access policy edits require confirmation and history restores are paginated, confirmed new versions', () => {
  assert.match(screen, /const prompt = `Guardar reglas de alcance y visibilidad para \$\{roleName\}\?\\n\\nVersión actual: \$\{version\}/);
  assert.match(screen, /confirm\(translate\(prompt\)\)/);
  assert.match(screen, /updateAccessPolicy\(role, version, fields, key\)/);
  assert.match(screen, /readAccessPolicyHistory\(role, \{ cursor, limit: 25 \}\)/);
  assert.match(screen, /restoreAccessPolicyHistory\(role, version, currentVersion, key\)/);
  assert.match(screen, /Se creará una nueva versión auditada/);
  assert.match(screen, /state\.historyRequest\+\+; state\.container\?\.replaceChildren\(\)/);
  assert.match(screen, /versionSummary\.dataset\.accessPolicyCurrentVersion/);
  assert.match(screen, /row\.dataset\.accessPolicyHistoryVersion/);
  assert.match(screen, /restoreButton\.dataset\.accessPolicyHistoryRestore/);
  assert.match(screen, /if \(error\?\.status === 412\)[\s\S]*?const loaded = await load\(\)/);
  assert.match(screen, /No se repetirá este envío/);
  assert.match(screen, /state\.uncertain\.policyReconciled/);
  assert.match(screen, /state\.saving \|\| state\.stale \|\| Boolean\(state\.uncertain\)/);
  assert.ok(screen.indexOf('uncertainPanel.append(note)') < screen.indexOf("const panel = el('section', 'staff-access-policy-history')"));
  assert.match(screen, /reconcile\.setAttribute\('aria-describedby', note\.id\)/);
  assert.match(screen, /state\.focusUncertainReview = true;\s*renderAndFocusUncertainReview\(\)/);
  assert.match(screen, /state\.container\?\.querySelector\('\[data-access-policy-uncertain-review\]'\)\?\.focus\?\.\(\)/);
  assert.match(screen, /state\.loading \|\| state\.saving \|\| state\.stale \|\| Boolean\(state\.uncertain\)/);
  assert.doesNotMatch(screen, /catch \(error\)[\s\S]*?updateAccessPolicy\(role, version, fields, crypto\.randomUUID/);
});

test('versioned policy confirmations translate role and version separately in both locales', () => {
  const translatedChange = `${translatePortalPreviewText('Información hipotecaria', 'en')}: Visible → ${translatePortalPreviewText('Ocultos', 'en')}`;
  const spanishUpdate = `Guardar reglas de alcance y visibilidad para Adjuster?\n\nVersión actual: 7\n\n${translatedChange}\n\nEl servidor aplicará estos límites a las siguientes solicitudes.`;
  const englishUpdate = translatePortalPreviewText(spanishUpdate, 'en');
  assert.match(englishUpdate, /for Adjuster\?\n\nCurrent version: 7/);
  assert.match(englishUpdate, /Mortgage information: Visible → Hidden/);
  const spanishUpdateAgain = translatePortalPreviewText(englishUpdate, 'es');
  assert.match(spanishUpdateAgain, /para Adjuster\?\n\nVersión actual: 7/);

  const spanishRestore = 'Restaurar la versión 3 de Assistant desde la versión actual 7? Se creará una nueva versión auditada y no se borrará la configuración actual.';
  const englishRestore = translatePortalPreviewText(spanishRestore, 'en');
  assert.match(englishRestore, /Restore version 3 of Assistant from current version 7\?/);
  assert.match(translatePortalPreviewText(englishRestore, 'es'), /versión 3 de Assistant desde la versión actual 7\?/);
});

test('a failed initial policy read can be retried in place', async t => {
  useControllerDom(t);
  let reads = 0;
  const admin = createStaffAccessPoliciesAdmin({ client: {
    async readAccessPolicies() {
      reads += 1;
      if (reads === 1) throw Object.assign(new Error('synthetic unavailable'), { status: 503 });
      return { items: [policy('adjuster', 1), policy('assistant', 1)] };
    },
    async readAccessPolicyHistory() { return { items: [], nextCursor: null }; },
    async updateAccessPolicy() { throw new Error('must not write'); },
    async restoreAccessPolicyHistory() { throw new Error('must not write'); },
  } });
  const container = new ControllerElement('div');
  admin.mount(container);
  await flush();
  assert.equal(findText(container, 'Reintentar lectura de políticas')?.disabled, false);
  findText(container, 'Reintentar lectura de políticas').listeners.click();
  await flush();
  assert.equal(reads, 2);
  assert.equal(container.querySelector('[data-access-policy-state]').dataset.accessPolicyState, 'ready');
  assert.equal(container.querySelector('[data-access-policy-current-version]').dataset.accessPolicyCurrentVersion, '1');
  admin.dispose();
});

test('a policy refresh disables stale edits and restores in both controls and action handlers', async t => {
  useControllerDom(t);
  const pendingRefresh = deferred();
  let reads = 0, updates = 0, restores = 0, confirms = 0;
  const admin = createStaffAccessPoliciesAdmin({ confirm: () => { confirms += 1; return true; }, client: {
    async readAccessPolicies() {
      reads += 1;
      return reads === 1 ? { items: [policy('adjuster', 2), policy('assistant', 1)] } : pendingRefresh.promise;
    },
    async readAccessPolicyHistory() { return { items: [policy('adjuster', 1)], nextCursor: null }; },
    async updateAccessPolicy() { updates += 1; return policy('adjuster', 3); },
    async restoreAccessPolicyHistory() { restores += 1; return { policy: policy('adjuster', 3), restoredFromVersion: 1 }; },
  } });
  const container = new ControllerElement('div');
  admin.mount(container);
  await flush();
  const historyToggle = findText(container, 'Ver historial');
  historyToggle.listeners.click();
  await flush();
  const mortgage = container.querySelector('[data-access-policy-field="mortgageVisibility"]');
  mortgage.value = 'hidden'; mortgage.listeners.change();
  const saveButton = container.querySelector('[data-access-policy-save]');
  const restoreButton = container.querySelector('[data-access-policy-history-restore="1"]');
  assert.equal(saveButton.disabled, false);
  assert.equal(restoreButton.disabled, false);

  findDataset(container, 'accessPolicyRefresh').listeners.click();
  assert.equal(container.querySelector('[data-access-policy-state]').dataset.accessPolicyState, 'loading');
  assert.equal(container.querySelector('[data-access-policy-field="mortgageVisibility"]').disabled, true);
  assert.equal(container.querySelector('[data-access-policy-save]').disabled, true);
  assert.equal(container.querySelector('[data-access-policy-history-restore="1"]').disabled, true);
  saveButton.listeners.click();
  restoreButton.listeners.click();
  await flush();
  assert.equal(updates, 0);
  assert.equal(restores, 0);
  assert.equal(confirms, 0);

  pendingRefresh.resolve({ items: [policy('adjuster', 3), policy('assistant', 1)] });
  await flush();
  assert.equal(container.querySelector('[data-access-policy-state]').dataset.accessPolicyState, 'ready');
  assert.equal(container.querySelector('[data-access-policy-current-version]').dataset.accessPolicyCurrentVersion, '3');
  assert.equal(container.querySelector('[data-access-policy-field="mortgageVisibility"]').value, 'visible');
  admin.dispose();
});

test('agency membership label inputs have distinct accessible names even when IDs share a prefix', () => {
  assert.match(demo, /labelInput\.setAttribute\('aria-label',`Etiqueta visible de agencia para \$\{member\.displayLabel\|\|'membresía'\} · ID termina en \$\{member\.id\.slice\(-6\)\}`\)/);
  assert.doesNotMatch(demo, /aria-label`, `Etiqueta visible de membresía \$\{member\.id\.slice\(0,8\)\}`/);
});
