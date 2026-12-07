import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStaffEntryAccessPoliciesAdmin } from './staff-entry-access-policies-admin.js';
import { createStaffClaimsWorkspace } from './staff-claims-workspace.js';

const adminAgency = Object.freeze({
  agencyId: '11111111-1111-4111-8111-111111111111',
  membershipId: '71111111-1111-4111-8111-111111111111',
  role: 'agency_admin',
});
const auth = selectedAgency => ({ mode: 'workspace-unavailable', selectedAgency });
const agencyId = adminAgency.agencyId;

class FakeElement {
  constructor(tagName) { this.tagName = tagName.toUpperCase(); this.dataset = {}; this.children = []; this.listeners = {}; this.attributes = {}; this.isConnected = true; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(name, listener) { this.listeners[name] = listener; }
}
const treeText = node => [node.textContent || '', ...(node.children || []).flatMap(child => treeText(child))].filter(Boolean).join('\n');
const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const policies = ['adjuster', 'assistant'].map(role => ({
  role, clientScope: 'assigned_or_created', claimScope: 'assigned_or_created', taskScope: 'assigned_or_created',
  clientContactVisibility: 'visible', mortgageVisibility: 'visible', documentAccess: 'standard_only', noteAccess: 'standard_only',
  version: 1, updatedAt: '2026-12-06T12:00:00.000Z',
}));
const capabilities = {
  role: 'agency_admin', capabilities: ['agency.access.manage'], accessPolicyVersion: 1,
  accessPolicy: { clientScope: 'agency_wide', claimScope: 'agency_wide', taskScope: 'agency_wide', clientContactVisibility: 'visible', mortgageVisibility: 'visible', documentAccess: 'all', noteAccess: 'all' },
};

test('a non-admin or stale selected agency never reads the current access-policy grant', async () => {
  for (const [session, current] of [
    [{ snapshot: auth({ ...adminAgency, role: 'adjuster' }) }, () => true],
    [{ snapshot: auth(adminAgency) }, () => false],
  ]) {
    let capabilityReads = 0;
    const mounted = await mountStaffEntryAccessPoliciesAdmin({
      target: {}, session, current,
      client: { async readCapabilitiesSnapshot() { capabilityReads += 1; } },
    });
    assert.equal(mounted, null);
    assert.equal(capabilityReads, 0);
  }
});

test('an Admin whose agency.access.manage grant is absent cannot request policy data', async () => {
  let policyReads = 0;
  let sessionExpired = 0;
  const session = { snapshot: auth(adminAgency) };
  await assert.rejects(mountStaffEntryAccessPoliciesAdmin({
    target: {}, session, current: () => true,
    onSessionExpired: () => { sessionExpired += 1; },
    client: {
      async readCapabilitiesSnapshot() { return { role: 'agency_admin', capabilities: ['claims.read'] }; },
      async readAccessPolicies() { policyReads += 1; return { items: [] }; },
      async readAccessPolicyHistory() { policyReads += 1; return { items: [] }; },
      async updateAccessPolicy() { policyReads += 1; },
      async restoreAccessPolicyHistory() { policyReads += 1; },
    },
  }), error => error.status === 403);
  assert.equal(sessionExpired, 1);
  assert.equal(policyReads, 0);
});

test('the access-policy adapter wraps the frozen production SDK and rechecks the live grant around reads', async t => {
  const oldDocument = globalThis.document;
  const oldElement = globalThis.Element;
  globalThis.document = { createElement: tagName => new FakeElement(tagName) };
  globalThis.Element = FakeElement;
  t.after(() => {
    if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument;
    if (oldElement === undefined) delete globalThis.Element; else globalThis.Element = oldElement;
  });

  const calls = [];
  const sdk = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    if (url === '/v1/agency/my-capabilities') return json(200, capabilities);
    if (url === '/v1/agency/access-policies') return json(200, { items: policies });
    throw new Error(`Unexpected synthetic request: ${url}`);
  } });
  assert.equal(Object.isFrozen(sdk), true);
  const target = new FakeElement('div');
  const admin = await mountStaffEntryAccessPoliciesAdmin({
    target,
    client: sdk,
    session: { snapshot: auth(adminAgency) },
    current: () => true,
  });
  assert.ok(admin);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(calls.some(({ url }) => url === '/v1/agency/access-policies'));
  assert.ok(calls.filter(({ url }) => url === '/v1/agency/my-capabilities').length >= 3);
  assert.equal(target.children.length, 1);
  admin.dispose();
  assert.equal(target.children.length, 0);

  const englishTarget = new FakeElement('div');
  const englishAdmin = await mountStaffEntryAccessPoliciesAdmin({
    target: englishTarget,
    client: sdk,
    session: { snapshot: auth(adminAgency) },
    current: () => true,
    language: 'en',
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  const englishText = treeText(englishTarget);
  assert.match(englishText, /Agency role/);
  assert.match(englishText, /Mortgage information/);
  assert.match(englishText, /Version 1 · updated/);
  assert.match(englishText, /Save policy/);
  englishAdmin.dispose();
});
