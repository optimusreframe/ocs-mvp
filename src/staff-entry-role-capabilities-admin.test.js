import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStaffEntryRoleCapabilitiesAdmin } from './staff-entry-role-capabilities-admin.js';

const adminAgency = Object.freeze({
  agencyId: '11111111-1111-4111-8111-111111111111',
  membershipId: '71111111-1111-4111-8111-111111111111',
  role: 'agency_admin',
});
const auth = selectedAgency => ({ mode: 'workspace-unavailable', selectedAgency });
const rows = ['adjuster', 'assistant', 'accounting'].map(role => ({
  role, capabilities: ['clients.read', 'tasks.read', 'tasks.write'], version: 4, updatedAt: '2026-12-06T12:00:00.000Z',
}));

class FakeElement {
  constructor(tagName) { this.tagName = tagName.toUpperCase(); this.dataset = {}; this.children = []; this.listeners = {}; this.attributes = {}; this.isConnected = true; this.textContent = ''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  querySelector() { return null; }
  focus() {}
}
const treeText = node => [node.textContent || '', ...(node.children || []).flatMap(child => treeText(child))].filter(Boolean).join('\n');
const delay = () => new Promise(resolve => setTimeout(resolve, 0));

test('role-capability mount rejects missing agency identity and non-Admin sessions before protected reads', async () => {
  const originalDocument = globalThis.document;
  const originalElement = globalThis.Element;
  globalThis.document = { createElement: tag => new FakeElement(tag), createTextNode: text => Object.assign(new FakeElement('#text'), { textContent: text }) };
  globalThis.Element = FakeElement;
  try {
    let reads = 0;
    const client = { async readCapabilitiesSnapshot() { reads++; return { role: 'agency_admin', capabilities: ['agency.access.manage'] }; } };
    for (const selectedAgency of [
      { agencyId: undefined, membershipId: adminAgency.membershipId, role: 'agency_admin' },
      { agencyId: adminAgency.agencyId, membershipId: '', role: 'agency_admin' },
      { ...adminAgency, role: 'adjuster' },
    ]) {
      const mounted = await mountStaffEntryRoleCapabilitiesAdmin({ target: new FakeElement('div'), client, session: { snapshot: auth(selectedAgency) }, current: () => true });
      assert.equal(mounted, null);
    }
    assert.equal(reads, 0);
  } finally {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
    if (originalElement === undefined) delete globalThis.Element; else globalThis.Element = originalElement;
  }
});

test('the role-capability adapter rechecks live agency authority around SDK reads and translates the Staff editor', async t => {
  const originalDocument = globalThis.document;
  const originalElement = globalThis.Element;
  globalThis.document = { createElement: tag => new FakeElement(tag), createTextNode: text => Object.assign(new FakeElement('#text'), { textContent: text }) };
  globalThis.Element = FakeElement;
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
    if (originalElement === undefined) delete globalThis.Element; else globalThis.Element = originalElement;
  });

  let authority = { role: 'agency_admin', capabilities: ['agency.access.manage'] };
  let authorityReads = 0;
  let policyReads = 0;
  const client = {
    async readCapabilitiesSnapshot() { authorityReads++; return authority; },
    async readRoleCapabilities() { policyReads++; return { items: rows }; },
    async readRoleCapabilityHistory(role) { return { role, items: rows.filter(item => item.role === role), nextCursor: null }; },
    async updateRoleCapabilities(role, version, capabilities) { return { role, capabilities, version: version + 1, updatedAt: '2026-12-06T12:00:00.000Z' }; },
    async restoreRoleCapabilityHistory(role, historyVersion, version) { return { restoredFromVersion: historyVersion, policy: { ...rows[0], role, version: version + 1 } }; },
  };
  const target = new FakeElement('div');
  const editor = await mountStaffEntryRoleCapabilitiesAdmin({
    target, client, session: { snapshot: auth(adminAgency) }, current: () => true, language: 'en',
  });
  assert.ok(editor);
  await delay();
  const rendered = treeText(target);
  assert.match(rendered, /Agency role/);
  assert.match(rendered, /View tasks/);
  assert.match(rendered, /Save permissions/);
  assert.ok(authorityReads >= 3, 'the list read has both before and after authority checks');
  assert.equal(policyReads, 1);
  editor.dispose();
  assert.equal(target.children.length, 0);
});

test('a retained role-policy read is discarded and not repeated after agency.access.manage is revoked', async t => {
  const originalDocument = globalThis.document;
  const originalElement = globalThis.Element;
  globalThis.document = { createElement: tag => new FakeElement(tag), createTextNode: text => Object.assign(new FakeElement('#text'), { textContent: text }) };
  globalThis.Element = FakeElement;
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
    if (originalElement === undefined) delete globalThis.Element; else globalThis.Element = originalElement;
  });
  let authorityCalls = 0;
  let policyCalls = 0;
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let target;
  let expired = 0;
  const client = {
    async readCapabilitiesSnapshot() {
      authorityCalls++;
      return authorityCalls >= 3 ? { role: 'agency_admin', capabilities: ['clients.read'] } : { role: 'agency_admin', capabilities: ['agency.access.manage'] };
    },
    async readRoleCapabilities() { policyCalls++; await held; return { items: rows }; },
    async readRoleCapabilityHistory(role) { return { role, items: [], nextCursor: null }; },
    async updateRoleCapabilities() { assert.fail('no role write after management is revoked'); },
    async restoreRoleCapabilityHistory() { assert.fail('no role restore after management is revoked'); },
  };
  target = new FakeElement('div');
  const editor = await mountStaffEntryRoleCapabilitiesAdmin({
    target, client, session: { snapshot: auth(adminAgency) }, current: () => true,
    onSessionExpired() { expired++; target.replaceChildren(); },
  });
  assert.ok(editor);
  for (let attempt = 0; attempt < 20 && policyCalls === 0; attempt++) await delay();
  assert.equal(policyCalls, 1);
  release();
  await delay();
  await delay();
  assert.equal(expired, 1);
  assert.equal(policyCalls, 1);
  assert.equal(target.children.length, 0);
  editor.dispose();
});
