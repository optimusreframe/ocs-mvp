import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { approvalStatusForAgency, setApprovalStatusForAgency } from './approval-status-scope.js';

const demoSource = readFileSync(fileURLToPath(new URL('./full-demo.js', import.meta.url)), 'utf8');

test('approval status is isolated by agency even when labels match', () => {
  const one = setApprovalStatusForAgency({}, 'agency-a', 'Maria Gonzalez', 'Aprobado · no enviado');
  assert.equal(approvalStatusForAgency({ scopedStatuses: one, agencyId: 'agency-a', label: 'Maria Gonzalez' }), 'Aprobado · no enviado');
  assert.equal(approvalStatusForAgency({ scopedStatuses: one, agencyId: 'agency-b', label: 'Maria Gonzalez' }), '');
});

test('legacy approval status is visible only in the local demo agency', () => {
  const legacyStatuses = { 'Maria Gonzalez': 'Descartado · demo' };
  assert.equal(approvalStatusForAgency({ legacyStatuses, agencyId: 'demo-agency', demoAgencyId: 'demo-agency', label: 'Maria Gonzalez' }), 'Descartado · demo');
  assert.equal(approvalStatusForAgency({ legacyStatuses, agencyId: 'tenant-a', demoAgencyId: 'demo-agency', label: 'Maria Gonzalez' }), '');
});

test('scoped approval update preserves other agencies', () => {
  const before = { 'agency-a': { first: 'Approved' } };
  const after = setApprovalStatusForAgency(before, 'agency-b', 'second', 'Discarded');
  assert.deepEqual(after, { 'agency-a': { first: 'Approved' }, 'agency-b': { second: 'Discarded' } });
  assert.deepEqual(before, { 'agency-a': { first: 'Approved' } });
});

test('approval screen renders agency-scoped status and scopes both static review activity events', () => {
  assert.match(demoSource, /const label = item\.querySelector\('b'\)\?\.textContent\.trim\(\); const status = localApprovalStatusFor\(label\)/);
  assert.match(demoSource, /logCommunicationActivity\('approval-approved'/);
  assert.match(demoSource, /logCommunicationActivity\('approval-discarded'/);
});
