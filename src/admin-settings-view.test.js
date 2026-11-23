import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderAdminSettingsView } from './admin-settings-view.js';

function fixture() {
  const elements = new Map(['adminSettingsPanel', 'adminRoleMatrix', 'adminSettingsDetails'].map((id) => [id, createElement(id)]));
  const documentRef = {
    getElementById: (id) => elements.get(id) || null,
    createElement,
  };
  return { documentRef, ...Object.fromEntries(elements) };
}

function createElement(id = '') {
  return {
    id,
    dataset: {},
    attributes: {},
    children: [],
    hidden: false,
    textContent: '',
    listeners: {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = [...children]; },
    addEventListener(name, listener) { this.listeners[name] = listener; },
  };
}

test('Admin roles tab restores the illustrative permission matrix without loading linked editors', () => {
  const context = fixture();
  const tab = { id: 'admin-tab-roles', dataset: { adminTab: 'roles' } };
  assert.equal(renderAdminSettingsView(tab, context), true);
  assert.equal(context.adminSettingsPanel.attributes['aria-labelledby'], tab.id);
  assert.equal(context.adminRoleMatrix.hidden, false);
  assert.equal(context.adminSettingsDetails.hidden, true);
  assert.equal(context.adminSettingsDetails.children.length, 0);
});

test('linked settings route opens its correct local destination', () => {
  const context = fixture();
  const tab = { id: 'admin-tab-automation-rules', textContent: 'Automation rules', dataset: { adminTab: 'automation-rules' } };
  assert.equal(renderAdminSettingsView(tab, context), true);
  const action = context.adminSettingsDetails.children.at(-1);
  assert.equal(action.dataset.screen, 'automations');
  assert.match(context.adminSettingsDetails.children[1].textContent, /no conecta cuentas ni servicios/);
});

test('AI and retention settings delegate to their existing stateful local workspaces', () => {
  const context = fixture();
  const calls = [];
  context.renderAiPolicySettings = (details) => calls.push(['ai', details]);
  context.renderRetentionPolicySettings = (details) => calls.push(['retention', details]);
  const aiTab = { id: 'admin-tab-ai-limits', dataset: { adminTab: 'ai-limits' } };
  const retentionTab = { id: 'admin-tab-retention', dataset: { adminTab: 'retention' } };
  assert.equal(renderAdminSettingsView(aiTab, context), true);
  assert.equal(renderAdminSettingsView(retentionTab, context), true);
  assert.deepEqual(calls.map(([name]) => name), ['ai', 'retention']);
  assert.ok(calls.every(([, details]) => details === context.adminSettingsDetails));
});

test('custom field settings retain the local API view and only request data when needed', () => {
  const context = fixture();
  context.localAdminCustomFields = { loaded: false, busy: false };
  const calls = [];
  context.renderAdminCustomFields = (details) => calls.push(['render', details]);
  context.loadLocalAdminCustomFields = () => calls.push(['load']);
  const tab = { id: 'admin-tab-custom-fields', dataset: { adminTab: 'custom-fields' } };
  assert.equal(renderAdminSettingsView(tab, context), true);
  assert.deepEqual(calls, [['render', context.adminSettingsDetails], ['load']]);
});

test('Users settings open the existing API-backed membership and invitation administration panel', () => {
  const context = fixture();
  context.state = { uiLanguage: 'es' };
  context.canManageAgencyInvitations = true;
  let opened = 0;
  context.openAgencyAccessAdmin = () => { opened += 1; };
  const tab = { id: 'admin-tab-users', dataset: { adminTab: 'users' } };
  assert.equal(renderAdminSettingsView(tab, context), true);
  assert.equal(context.adminSettingsDetails.children[0].textContent, 'Users & invitations');
  const action = context.adminSettingsDetails.children[2];
  assert.equal(action.textContent, 'Abrir membresías e invitaciones');
  assert.equal(action.disabled, false);
  action.listeners.click();
  assert.equal(opened, 1);
  assert.match(context.adminSettingsDetails.children[1].textContent, /API local/);
});

test('full demo loads Admin settings renderer on demand with loading and retry feedback', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const body = source.match(/function renderAdminSettingsTab\(tab\)[\s\S]*?\n\}\n\nasync function loadLocalAdminCustomFields/)?.[0] || '';
  assert.match(body, /Cargando configuración local de la agencia/);
  assert.match(body, /Reintentar carga/);
  assert.match(body, /import\('\.\/admin-settings-view\.js'\)/);
  assert.match(body, /tab\.isConnected[\s\S]*?\.screen\.active/);
  assert.match(body, /renderAdminSettingsView\(tab/);
});
