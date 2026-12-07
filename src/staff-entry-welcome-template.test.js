import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceDocument } from './staff-document-source-test-fixture.js';
import { sharedText } from './staff-shared-view-dom-fixture.js';
import { mountStaffEntryWelcomeTemplate } from './staff-entry-welcome-template.js';

const agency = Object.freeze({
  agencyId: '11111111-1111-4111-8111-111111111111',
  membershipId: '71111111-1111-4111-8111-111111111111',
  role: 'adjuster',
  roleLabel: 'Ajustador',
});
const template = {
  subject: 'Welcome {{claim_number}}',
  body: 'Hello {{policyholder_name}} · {{agency_name}} · {{claim_number}} · /#portal',
  subjectEs: 'Bienvenido {{claim_number}}',
  bodyEs: 'Hola {{policyholder_name}} · {{agency_name}} · {{claim_number}} · /#portal',
  version: 0,
  externalServices: false,
};
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const attrs = (root, name) => {
  const key = name.slice(5, -1).replace(/-([a-z])/g, (_match, char) => char.toUpperCase());
  return [root, ...root.querySelectorAll('*')].find(node => Object.hasOwn(node.attrs ?? {}, name) || Object.hasOwn(node.dataset ?? {}, key));
};
const byAction = (root, action) => root.querySelectorAll('[data-staff-welcome-template-action]')
  .find(node => node.dataset.staffWelcomeTemplateAction === action);
const deferred = () => {
  let resolve;
  return { promise: new Promise(done => { resolve = done; }), resolve: value => resolve(value) };
};

test('Dedicated Welcome configuration keeps the reader surface bilingual and enables writes only after approvals.write', async () => {
  const doc = sourceDocument('en');
  const session = { snapshot: { mode: 'workspace-unavailable', selectedAgency: agency } };
  const calls = [];
  let capabilities = ['claims.read'];
  let currentTemplate = { ...template };
  const client = { async readCapabilitiesSnapshot() { return { role: 'adjuster', capabilities: [...capabilities] }; } };
  const request = async (path, init = {}) => {
    calls.push({ path, ...init });
    if (init.method === 'PATCH') {
      const body = JSON.parse(init.body);
      currentTemplate = { ...currentTemplate, ...body, version: currentTemplate.version + 1 };
    }
    return reply(200, { ...currentTemplate });
  };
  const view = await mountStaffEntryWelcomeTemplate({
    target: doc.body,
    document: doc,
    client,
    session,
    current: () => true,
    request,
    uiLanguage: 'en',
  });

  assert.ok(view);
  assert.equal(calls.filter(call => call.path === '/v1/agency/welcome-template' && call.method !== 'PATCH').length, 1);
  assert.equal(calls.some(call => call.method === 'PATCH'), false);
  assert.ok(sharedText(doc.body).includes('Client Welcome template · ES/EN'));
  assert.ok(sharedText(doc.body).includes('Read-only access'));
  for (const selector of ['data-staff-welcome-subject', 'data-staff-welcome-body', 'data-staff-welcome-subject-es', 'data-staff-welcome-body-es']) {
    const control = attrs(doc.body, selector);
    assert.equal(control?.tagName, 'textarea');
    assert.equal(control?.readOnly, true);
    assert.equal(control?.disabled, false);
    assert.equal(control?.tabIndex, 0);
  }
  assert.equal(byAction(doc.body, 'save')?.disabled, true);

  capabilities = ['claims.read', 'approvals.write'];
  assert.equal(await view.refresh(), true);
  for (const selector of ['data-staff-welcome-subject', 'data-staff-welcome-body', 'data-staff-welcome-subject-es', 'data-staff-welcome-body-es']) {
    assert.equal(attrs(doc.body, selector)?.disabled, false);
    assert.equal(attrs(doc.body, selector)?.readOnly, undefined);
  }
  const bodyEn = attrs(doc.body, 'data-staff-welcome-body');
  bodyEn.value = 'Synthetic {{policyholder_name}} {{claim_number}} {{agency_name}} /#portal';
  bodyEn.events.input({ target: bodyEn });
  assert.equal(byAction(doc.body, 'save')?.disabled, false);
  assert.equal(await view.save(), true);
  const write = calls.find(call => call.method === 'PATCH');
  assert.ok(write);
  assert.equal(write.headers['if-match'], '"0"');
  assert.equal(typeof write.headers['idempotency-key'], 'string');
  assert.equal(JSON.parse(write.body).body, bodyEn.value);
  assert.equal(view.state.welcomeTemplate.version, 1);
  assert.equal(view.state.welcomeTemplate.externalServices, false);
  view.dispose();
});

test('Initial loading does not present the empty editor as a read template', async () => {
  const doc = sourceDocument('en');
  const capabilities = deferred();
  const session = { snapshot: { mode: 'workspace-unavailable', selectedAgency: agency } };
  const mounting = mountStaffEntryWelcomeTemplate({
    target: doc.body,
    document: doc,
    client: { readCapabilitiesSnapshot: () => capabilities.promise },
    session,
    current: () => true,
    request: async () => reply(200, { ...template }),
    uiLanguage: 'en',
  });
  assert.ok(sharedText(doc.body).includes('Loading saved template…'));
  assert.equal(attrs(doc.body, 'data-staff-welcome-template-version'), undefined);
  assert.equal(attrs(doc.body, 'data-staff-welcome-subject'), undefined);
  assert.equal(attrs(doc.body, 'data-staff-welcome-template-read-only'), undefined);
  capabilities.resolve({ role: 'adjuster', capabilities: ['claims.read'] });
  const view = await mounting;
  assert.ok(view);
  assert.equal(attrs(doc.body, 'data-staff-welcome-subject')?.value, template.subject);
  view.dispose();
});

test('A profile replacement during capability read discards the dedicated editor before fetching template data', async () => {
  const doc = sourceDocument('es');
  const pending = deferred();
  const session = { snapshot: { mode: 'workspace-unavailable', selectedAgency: agency } };
  let templateReads = 0;
  const client = { readCapabilitiesSnapshot: () => pending.promise };
  const mounting = mountStaffEntryWelcomeTemplate({
    target: doc.body,
    document: doc,
    client,
    session,
    current: () => true,
    request: async () => { templateReads += 1; return reply(200, template); },
  });
  session.snapshot = { mode: 'workspace-unavailable', selectedAgency: agency };
  pending.resolve({ role: 'adjuster', capabilities: ['claims.read', 'approvals.write'] });
  assert.equal(await mounting, null);
  assert.equal(templateReads, 0);
  assert.equal(doc.body.children.length, 0);
});
