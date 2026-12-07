import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStaffEntryCustomFieldsAdmin } from './staff-entry-custom-fields-admin.js';

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const agency = Object.freeze({
  agencyId: '11111111-1111-4111-8111-111111111111',
  membershipId: '71111111-1111-4111-8111-111111111111',
  role: 'agency_admin',
});
const snapshot = selectedAgency => ({ mode: 'workspace-unavailable', selectedAgency });

test('a membership change while current capabilities load cannot mount field administration or read definitions', async () => {
  const pending = deferred();
  const session = { snapshot: snapshot(agency) };
  let active = true;
  let fieldReads = 0;
  const task = mountStaffEntryCustomFieldsAdmin({
    target: { append() {} },
    client: {
      readCapabilitiesSnapshot: () => pending.promise,
      async listCustomFields() { fieldReads += 1; return { items: [], nextCursor: null }; },
    },
    session,
    current: () => active,
  });

  session.snapshot = snapshot({ ...agency });
  active = false;
  pending.resolve({ role: 'agency_admin', capabilities: ['agency.access.manage'] });

  assert.equal(await task, null);
  assert.equal(fieldReads, 0);
});

test('a non-admin with normal claim access cannot request the field editor or its definitions', async () => {
  let fieldReads = 0;
  let capabilityReads = 0;
  const session = { snapshot: snapshot({ ...agency, role: 'adjuster' }) };
  assert.equal(await mountStaffEntryCustomFieldsAdmin({
    target: { append() {} },
    client: {
      async readCapabilitiesSnapshot() { capabilityReads += 1; return { role: 'adjuster', capabilities: ['claims.read'] }; },
      async listCustomFields() { fieldReads += 1; return { items: [], nextCursor: null }; },
    },
    session,
    current: () => true,
  }), null);
  assert.equal(capabilityReads, 0);
  assert.equal(fieldReads, 0);
});

test('an Admin whose agency.access.manage grant was removed cannot mount the editor', async () => {
  let fieldReads = 0;
  const session = { snapshot: snapshot(agency) };
  await assert.rejects(mountStaffEntryCustomFieldsAdmin({
    target: { append() {} },
    client: {
      async readCapabilitiesSnapshot() { return { role: 'agency_admin', capabilities: ['claims.read'] }; },
      async listCustomFields() { fieldReads += 1; return { items: [], nextCursor: null }; },
    },
    session,
    current: () => true,
  }), error => error.status === 403);
  assert.equal(fieldReads, 0);
});
