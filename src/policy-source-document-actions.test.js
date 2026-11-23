import test from 'node:test';
import assert from 'node:assert/strict';
import { policySourceDocumentAction } from './policy-source-document-actions.js';

test('only metadata-only policy sources expose reversible archive actions to writers', () => {
  const base = { documentType: 'policy_source', status: 'metadata_only', scanStatus: 'not_uploaded', version: 1, visibilityRevision: 1 };
  assert.equal(policySourceDocumentAction(base, true), 'archive');
  assert.equal(policySourceDocumentAction(base, false), '');
  assert.equal(policySourceDocumentAction({ ...base, documentType: 'estimate' }, true), '');
  assert.equal(policySourceDocumentAction({ ...base, status: 'quarantined', scanStatus: 'pending' }, true), '');
  assert.equal(policySourceDocumentAction({ ...base, status: 'available_internal', scanStatus: 'clean', byteSize: 100 }, true), 'archive');
  assert.equal(policySourceDocumentAction({ ...base, status: 'archived' }, true), 'restore');
  assert.equal(policySourceDocumentAction({ ...base, status: 'archived', scanStatus: 'clean', byteSize: 100 }, true), 'restore');
  assert.equal(policySourceDocumentAction({ ...base, status: 'quarantined', scanStatus: 'pending', byteSize: 100 }, true), '');
  assert.equal(policySourceDocumentAction({ ...base, status: 'available_internal', scanStatus: 'clean', byteSize: null }, true), '');
  assert.equal(policySourceDocumentAction({ ...base, visibilityRevision: undefined }, true), '');
  assert.equal(policySourceDocumentAction({ ...base, version: 0 }, true), '');
  assert.equal(policySourceDocumentAction(null, true), '');
});
