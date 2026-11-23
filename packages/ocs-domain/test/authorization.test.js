import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CONFIGURABLE_ROLE_CAPABILITIES, DEFAULT_ROLE_CAPABILITIES } from '../src/authorization.js';

const expectedDefaults = {
  agency_admin: [
    'agency.access.manage', 'clients.read', 'clients.write', 'claims.read', 'claims.write', 'claims.assign', 'claims.reopen',
    'tasks.read', 'tasks.write', 'tasks.reopen', 'calendar.read', 'calendar.write', 'notes.read', 'notes.write',
    'documents.read', 'documents.write', 'documents.publish', 'documents.extract', 'documents.review_extraction',
    'support.tickets.read', 'support.tickets.write', 'support.tickets.assign',
    'portal_requests.read', 'portal_requests.write', 'mitigation_requests.read', 'mitigation_requests.write',
    'mitigation_shares.manage', 'approvals.read', 'approvals.write', 'approvals.decide', 'automations.manage', 'workflows.manage', 'workflows.publish', 'documents.templates.manage', 'activity.read', 'audit.read_all', 'finance.read', 'finance.reconcile',
  ],
  adjuster: [
    'clients.read', 'clients.write', 'claims.read', 'claims.write', 'claims.assign', 'tasks.read', 'tasks.write',
    'calendar.read', 'calendar.write', 'notes.read', 'notes.write', 'documents.read', 'documents.write',
    'documents.extract', 'support.tickets.read', 'support.tickets.write', 'support.tickets.assign', 'approvals.read', 'approvals.write', 'activity.read',
  ],
  assistant: [
    'clients.read', 'clients.write', 'claims.read', 'claims.write', 'tasks.read', 'tasks.write', 'calendar.read',
    'calendar.write', 'notes.read', 'notes.write', 'documents.read', 'documents.write', 'approvals.read',
    'support.tickets.read', 'support.tickets.write', 'approvals.write', 'activity.read',
  ],
  accounting: ['clients.read', 'finance.read', 'finance.reconcile'],
};

test('API and local Admin demo share the existing role capability defaults', () => {
  assert.deepEqual(DEFAULT_ROLE_CAPABILITIES, expectedDefaults);
  assert.ok(Object.isFrozen(DEFAULT_ROLE_CAPABILITIES));
  for (const capabilities of Object.values(DEFAULT_ROLE_CAPABILITIES)) {
    assert.ok(Object.isFrozen(capabilities));
    assert.equal(new Set(capabilities).size, capabilities.length, 'role defaults contain no duplicates');
  }
});

test('fresh synthetic agency seeds match the domain capability defaults', async () => {
  const seedSql = await readFile(new URL('../../../server/db/seed.sql', import.meta.url), 'utf8');
  for (const role of ['adjuster', 'assistant', 'accounting']) {
    const rows = seedSql.split('\n').filter((line) => line.includes(`','${role}',ARRAY[`));
    assert.equal(rows.length, 2, `${role} is seeded independently for both synthetic agencies`);
    for (const row of rows) {
      const match = /ARRAY\[([^\]]+)\]/.exec(row);
      assert.ok(match, `${role} seed row contains a capability list`);
      const capabilities = [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]);
      assert.deepEqual([...capabilities].sort(), [...DEFAULT_ROLE_CAPABILITIES[role]].sort(), `${role} seed matches the documented default set`);
    }
  }
});

test('agency delegation excludes global audit and agency administration privileges', () => {
  assert.ok(Object.isFrozen(CONFIGURABLE_ROLE_CAPABILITIES));
  assert.equal(new Set(CONFIGURABLE_ROLE_CAPABILITIES).size, CONFIGURABLE_ROLE_CAPABILITIES.length);
  for (const capability of ['agency.access.manage', 'audit.read_all', 'approvals.decide']) {
    assert.ok(DEFAULT_ROLE_CAPABILITIES.agency_admin.includes(capability));
    assert.equal(CONFIGURABLE_ROLE_CAPABILITIES.includes(capability), false, `${capability} is not delegable`);
  }
  for (const capability of CONFIGURABLE_ROLE_CAPABILITIES) {
    assert.ok(Object.values(DEFAULT_ROLE_CAPABILITIES).some((items) => items.includes(capability)), `${capability} has a default owner`);
  }
});

test('reopening claims is available to Admin by default and can be delegated explicitly', () => {
  assert.ok(DEFAULT_ROLE_CAPABILITIES.agency_admin.includes('claims.reopen'));
  assert.equal(DEFAULT_ROLE_CAPABILITIES.adjuster.includes('claims.reopen'), false);
  assert.equal(DEFAULT_ROLE_CAPABILITIES.assistant.includes('claims.reopen'), false);
  assert.ok(CONFIGURABLE_ROLE_CAPABILITIES.includes('claims.reopen'));
});

test('workflow editing and publication are distinct permissions with publication Admin-only by default', () => {
  assert.ok(DEFAULT_ROLE_CAPABILITIES.agency_admin.includes('workflows.manage'));
  assert.ok(DEFAULT_ROLE_CAPABILITIES.agency_admin.includes('workflows.publish'));
  for (const role of ['adjuster', 'assistant', 'accounting']) {
    assert.equal(DEFAULT_ROLE_CAPABILITIES[role].includes('workflows.publish'), false, `${role} cannot publish by default`);
  }
  assert.ok(CONFIGURABLE_ROLE_CAPABILITIES.includes('workflows.manage'));
  assert.ok(CONFIGURABLE_ROLE_CAPABILITIES.includes('workflows.publish'));
  assert.equal(DEFAULT_ROLE_CAPABILITIES.adjuster.includes('workflows.publish'),false);
});

test('the finance mirror is readable only by agency Admin and Accounting by default', () => {
  for (const [role, capabilities] of Object.entries(DEFAULT_ROLE_CAPABILITIES)) {
    assert.equal(capabilities.includes('finance.read'), ['agency_admin', 'accounting'].includes(role), `${role} finance.read default`);
    assert.equal(capabilities.includes('finance.reconcile'), ['agency_admin', 'accounting'].includes(role), `${role} finance.reconcile default`);
  }
});

test('task reopening is a separate explicitly delegable capability with Admin-only default', () => {
  assert.ok(CONFIGURABLE_ROLE_CAPABILITIES.includes('tasks.reopen'));
  for (const [role, capabilities] of Object.entries(DEFAULT_ROLE_CAPABILITIES)) {
    assert.equal(capabilities.includes('tasks.reopen'), role === 'agency_admin', role);
  }
});
