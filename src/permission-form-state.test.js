import test from 'node:test';
import assert from 'node:assert/strict';
import { capabilityDecision, clearCustomerDataOnActorChange, clearCustomerDataOutsideAccessPolicy, clearFormsWithoutCapabilities, invalidateRequestContext, isRequestContextCurrent } from './permission-form-state.js';

test('permission refresh invalidates earlier pending reads so stale responses cannot repopulate protected state', () => {
  const context = { version: 0 };
  const pendingRead = invalidateRequestContext(context);
  assert.equal(isRequestContextCurrent(context, pendingRead), true);

  invalidateRequestContext(context);

  assert.equal(isRequestContextCurrent(context, pendingRead), false);
  const replacementRead = invalidateRequestContext(context);
  assert.equal(isRequestContextCurrent(context, replacementRead), true);
  assert.equal(isRequestContextCurrent(context, Number.NaN), false);
});

test('visibility policy refresh removes cached contact, mortgage, policy-source, and extraction records', () => {
  const customer = { data: {
    profile: { body: { displayName: 'Synthetic Client A', email: 'demo@example.invalid', phone: '+1-555-0100' } },
    mortgages: { body: { items: [{ id: 'demo-mortgage' }] } },
    documents: { body: { items: [{ id: 'demo-policy-source', documentType: 'policy_source' }, { id: 'demo-safe-document', documentType: 'estimate' }], nextCursor: 'private-cursor' } },
  }, intakeProgress: { actor: 'assistant-a', agencyContext: 'agency-a', clientId: 'demo-client', requestContextVersion: 8, status: 'ready', records: { mortgages: { status: 'ready', count: 1 } }, error: '' },
    policyDocuments: [{ id: 'demo-policy-source' }], policyDocumentsCursor: 'cursor', policyDocumentsMoreBusy: true,
    policyDrafts: { source: [{ id: 'demo-draft', candidates: { mortgage: { lenderName: 'Synthetic Lender' } } }] },
    policyDraftCursors: { source: 'draft-cursor' }, policyDraftPageBusy: 'source', policyDraftPageErrors: { source: 'old error' },
    policyExtractionJobs: { source: { items: [{ id: 'demo-job' }] } }, policyExtractionJobBusy: 'source',
    policyExtractionJobErrors: { source: 'old error' }, policyExtractionJobMutation: 'demo-job', policyExtractionDraftDetailBusy: 'demo-draft',
    policyDraftEditor: { draft: { id: 'demo-draft' } }, policyMetadataEditor: { documentId: 'demo-policy-source' }, policyApplyEditor: { targets: { mortgages: [{ id: 'demo-mortgage' }] } },
    policyIntakeOpen: true, policyUploadError: 'stale synthetic upload error',
  };

  clearCustomerDataOutsideAccessPolicy(customer, { clientContactVisibility: 'hidden', mortgageVisibility: 'hidden' });

  assert.deepEqual(customer.data.profile.body, { displayName: 'Synthetic Client A', email: '', phone: '' });
  assert.deepEqual(customer.data.mortgages.body.items, []);
  assert.equal(customer.data.documents, null);
  assert.deepEqual(customer.policyDocuments, []);
  assert.equal(customer.policyDocumentsCursor, null);
  assert.equal(customer.policyDocumentsMoreBusy, false);
  assert.deepEqual(customer.policyDrafts, {});
  assert.deepEqual(customer.policyDraftCursors, {});
  assert.deepEqual(customer.policyDraftPageErrors, {});
  assert.deepEqual(customer.policyExtractionJobs, {});
  assert.equal(customer.policyExtractionJobBusy, '');
  assert.deepEqual(customer.policyExtractionJobErrors, {});
  assert.equal(customer.policyExtractionJobMutation, '');
  assert.equal(customer.policyExtractionDraftDetailBusy, '');
  assert.equal(customer.policyDraftEditor, null);
  assert.equal(customer.policyMetadataEditor, null);
  assert.equal(customer.policyApplyEditor, null);
  assert.equal(customer.policyIntakeOpen, false, 'a hidden mortgage policy closes the intake form');
  assert.equal(customer.policyUploadError, '', 'a previous upload error is removed with the hidden policy data');
  assert.equal(customer.policyDraftMessage, 'Los documentos de póliza y sus borradores están ocultos por la política de visibilidad Mortgage.');
  assert.equal(JSON.stringify(customer).includes('Synthetic Lender'), false);
  assert.deepEqual(customer.intakeProgress, { actor: 'assistant-a', agencyContext: 'agency-a', clientId: 'demo-client', requestContextVersion: 8, status: 'idle', records: null, error: '' });

  customer.data.profile.body.email = 'demo@example.invalid';
  customer.data.mortgages.body.items = [{ id: 'demo-mortgage' }];
  clearCustomerDataOutsideAccessPolicy(customer, null);
  assert.equal(customer.data.profile.body.email, '');
  assert.deepEqual(customer.data.mortgages.body.items, []);
  assert.equal(customer.policyApplyEditor, null);
});

test('visible policy and Admin retain the currently authorized cached customer data', () => {
  const customer = { data: {
    profile: { body: { email: 'demo@example.invalid', phone: '+1-555-0100' } },
    mortgages: { body: { items: [{ id: 'demo-mortgage' }] } },
    documents: { body: { items: [{ id: 'demo-safe-document' }] } },
  } };
  const expected = structuredClone(customer);

  clearCustomerDataOutsideAccessPolicy(customer, { clientContactVisibility: 'visible', mortgageVisibility: 'visible' });
  assert.deepEqual(customer, expected);

  clearCustomerDataOutsideAccessPolicy(customer, { clientContactVisibility: 'hidden', mortgageVisibility: 'hidden' }, true);
  assert.deepEqual(customer, expected);
});

test('capability state distinguishes unavailable role lookup from explicit denial', () => {
  assert.equal(capabilityDecision({ role: 'Adjuster', activeRole: '', capabilities: null, status: 'unavailable' }, 'claims.read'), 'unavailable');
  assert.equal(capabilityDecision({ role: 'Adjuster', activeRole: 'Adjuster', capabilities: [], status: 'ready' }, 'claims.read'), 'denied');
  assert.equal(capabilityDecision({ role: 'Adjuster', activeRole: 'Adjuster', capabilities: ['claims.read'], status: 'ready' }, 'claims.read'), 'allowed');
  assert.equal(capabilityDecision({ role: 'Admin', activeRole: '', capabilities: null, status: 'unavailable' }, 'claims.read'), 'unavailable');
  assert.equal(capabilityDecision({ role: 'Admin', activeRole: 'Admin', capabilities: ['claims.read'], status: 'ready' }, 'claims.read'), 'allowed');
  assert.equal(capabilityDecision({ role: 'Admin', activeRole: 'Admin', capabilities: [], status: 'ready' }, 'claims.read'), 'denied');
});

test('actor change clears cached Customer 360 records, documents, editors, and directory before reload', () => {
  const customer = {
    actor: 'admin-a', clientId: 'demo-client', tab: 'profile', policyUploadError: 'stale upload error',
    data: { profile: { body: { displayName: 'Synthetic Client A', email: 'private@example.invalid' } }, claims: { body: { items: [{ id: 'demo-claim' }] } } },
    pageErrors: { claims: 'old cursor error' },
    busy: 'profile', editing: { kind: 'profile' }, welcomeDraftQuery: 'OCS-STALE123', policyIntakeOpen: true,
    intakeProgress: { actor: 'admin-a', agencyContext: 'agency-a', clientId: 'demo-client', status: 'ready', records: { mortgages: { count: 2 } } },
    policyDocuments: [{ id: 'demo-document' }], policyDocumentsError: 'old error',
    policyDraftCursors: { 'demo-document': 'old-cursor' }, policyDraftPageBusy: 'demo-document', policyDraftPageErrors: { 'demo-document': 'old failure' },
    policyDrafts: { 'demo-document': [{ id: 'demo-draft' }] }, policyDraftEditor: { id: 'demo-draft' },
    policyMetadataEditor: { documentId: 'demo-document', fileName: 'synthetic.pdf' },
    policyExtractionJobs: { 'demo-document': { items: [{ id: 'demo-job' }] } }, policyExtractionJobBusy: 'demo-document',
    policyExtractionJobErrors: { 'demo-document': 'old error' }, policyExtractionJobMutation: 'demo-job', policyExtractionDraftDetailBusy: 'demo-draft',
    policyApplyEditor: { id: 'demo-draft' }, policyDraftMessage: 'old draft state',
    claimDetail: { claimId: 'demo-claim', tab: 'documents', data: { documents: { body: { items: [{ id: 'demo-document' }] } } }, busy: 'documents', message: 'old detail', form: 'documents', editItem: { id: 'demo-document' } },
    entityStatus: { properties: 'active', policies: 'active' },
  };
  const directory = { actor: 'admin-a', items: [{ id: 'demo-client' }], query: 'previous tenant client', busy: true, error: 'old error', nextCursor: 'old-cursor', moreBusy: true, pageError: 'old page error' };

  clearCustomerDataOnActorChange(customer, directory);

  assert.deepEqual(customer.data, {});
  assert.deepEqual(customer.pageErrors, {});
  assert.equal(customer.busy, '');
  assert.equal(customer.editing, false);
  assert.equal(customer.welcomeDraftQuery, '');
  assert.equal(customer.policyIntakeOpen, false);
  assert.equal(customer.policyUploadError, '');
  assert.deepEqual(customer.intakeProgress, { actor: '', agencyContext: '', clientId: '', requestContextVersion: 0, status: 'idle', records: null, error: '' });
  assert.deepEqual(customer.policyDocuments, []);
  assert.deepEqual(customer.policyDrafts, {});
  assert.deepEqual(customer.policyDraftCursors, {});
  assert.equal(customer.policyDraftPageBusy, '');
  assert.deepEqual(customer.policyDraftPageErrors, {});
  assert.equal(customer.policyDraftEditor, null);
  assert.equal(customer.policyMetadataEditor, null);
  assert.equal(customer.policyApplyEditor, null);
  assert.deepEqual(customer.policyExtractionJobs, {});
  assert.equal(customer.policyExtractionJobBusy, '');
  assert.deepEqual(customer.policyExtractionJobErrors, {});
  assert.equal(customer.policyExtractionJobMutation, '');
  assert.equal(customer.policyExtractionDraftDetailBusy, '');
  assert.equal(customer.policyDraftMessage, '');
  assert.deepEqual(customer.claimDetail, { claimId: '', tab: 'tasks', data: {}, busy: '', message: '', form: '', editItem: null });
  assert.equal(customer.clientId, '');
  assert.equal(customer.tab, 'profile');
  assert.deepEqual(customer.entityStatus, { properties: 'active', policies: 'active' });
  assert.deepEqual(directory, { actor: 'admin-a', items: [], query: '', busy: false, error: '', nextCursor: null, moreBusy: false, pageError: '' });
});

test('permission refresh clears approval, task, and calendar drafts when write access is revoked', () => {
  const forms = {
    approvals: { form: 'edit', editing: { id: 'demo-approval' } },
    tasks: { form: 'new', editing: null, taskFormClaimId: 'demo-claim', formAssigneeId: 'demo-member' },
    calendar: { form: 'edit', editing: { id: 'demo-event' }, formError: 'old validation error' },
  };
  const allowed = new Set(['tasks.write']);

  clearFormsWithoutCapabilities(forms, capability => allowed.has(capability));

  assert.deepEqual(forms.approvals, { form: '', editing: null });
  assert.equal(forms.tasks.form, 'new');
  assert.equal(forms.tasks.taskFormClaimId, 'demo-claim');
  assert.deepEqual(forms.calendar, { form: '', editing: null, formError: '' });
});

test('permission refresh preserves forms that still have write access', () => {
  const forms = {
    approvals: { form: 'new', editing: null },
    tasks: { form: 'edit', editing: { id: 'demo-task' } },
    calendar: { form: 'new', editing: null },
  };

  clearFormsWithoutCapabilities(forms, () => true);

  assert.equal(forms.approvals.form, 'new');
  assert.equal(forms.tasks.form, 'edit');
  assert.equal(forms.calendar.form, 'new');
});

test('permission refresh clears claim and claim-detail editors when their write access is revoked', () => {
  const forms = {
    customer: {
      editing: { kind: 'claims', id: 'new' },
      claimDetail: { tab: 'documents', form: 'documents', editItem: { id: 'demo-document' } },
    },
  };

  clearFormsWithoutCapabilities(forms, () => false);

  assert.equal(forms.customer.editing, false);
  assert.equal(forms.customer.claimDetail.tab, 'documents');
  assert.equal(forms.customer.claimDetail.form, '');
  assert.equal(forms.customer.claimDetail.editItem, null);
  assert.equal(forms.customer.claimDetail.data.documents, null);
});

test('client-read revocation clears directory search text with cached client rows', () => {
  const forms = { clientDirectory: { items: [{ id: 'demo-client' }], query: 'private synthetic search', error: '', nextCursor: 'cursor', moreBusy: true, pageError: '' } };
  clearFormsWithoutCapabilities(forms, () => false);
  assert.deepEqual(forms.clientDirectory, { items: [], query: '', error: '', nextCursor: null, moreBusy: false, pageError: '' });
});

test('visibility policy refresh clears claim detail document snapshots with mixed policy records', () => {
  const customer = {
    data: {},
    claimDetail: { tab: 'documents', data: { documents: { body: { items: [{ id: 'demo-policy-source' }] } } } },
  };
  clearCustomerDataOutsideAccessPolicy(customer, { mortgageVisibility: 'hidden' });
  assert.equal(customer.claimDetail.data.documents, null);
});

test('document permission revocation clears only the policy editors and data it protects', () => {
  const forms = {
    customer: {
      editing: false,
      data: { policies: { body: { items: [{ id: 'demo-policy' }] } } },
      policyIntakeOpen: true,
      pageErrors: { documents: 'stale next page' },
      policyDocuments: [{ id: 'demo-document' }],
      policyDocumentsError: '',
      policyDocumentsCursor: 'private-cursor',
      policyDocumentsMoreBusy: true,
      policyDraftPageBusy: 'demo-document',
      policyDraftPageErrors: { 'demo-document': 'stale page error' },
      policyDrafts: { 'demo-document': [{ id: 'demo-draft' }] },
      policyDraftCursors: { 'demo-document': 'draft-cursor' },
      policyDraftEditor: { documentId: 'demo-document', draft: null },
      policyMetadataEditor: { documentId: 'demo-document', fileName: 'private.pdf' },
      policyApplyEditor: { documentId: 'demo-document', draft: { id: 'demo-draft' } },
      policyExtractionJobs: { 'demo-document': { items: [{ id: 'demo-job' }] } },
      policyExtractionJobBusy: 'demo-document',
      policyExtractionJobErrors: { 'demo-document': 'old error' },
      policyExtractionJobMutation: 'demo-job',
      policyExtractionDraftDetailBusy: 'demo-draft',
      policyDraftMessage: 'stale private result',
      policyUploadError: 'stale synthetic upload error',
      claimDetail: { tab: 'documents', form: 'documents', editItem: { id: 'demo-claim-document' }, data: { documents: { body: { items: [{ id: 'demo-claim-document' }] } } } },
    },
  };
  const allowed = new Set(['clients.read', 'clients.write', 'documents.write']);

  clearFormsWithoutCapabilities(forms, capability => allowed.has(capability));

  assert.equal(forms.customer.policyIntakeOpen, true, 'write-only upload remains available');
  assert.deepEqual(forms.customer.policyDocuments, []);
  assert.equal(forms.customer.policyDocumentsCursor, null);
  assert.equal(forms.customer.policyDocumentsMoreBusy, false);
  assert.deepEqual(forms.customer.pageErrors, {});
  assert.deepEqual(forms.customer.policyDrafts, {});
  assert.deepEqual(forms.customer.policyDraftCursors, {});
  assert.equal(forms.customer.policyDraftPageBusy, '');
  assert.deepEqual(forms.customer.policyDraftPageErrors, {});
  assert.equal(forms.customer.policyDraftEditor, null);
  assert.equal(forms.customer.policyMetadataEditor, null);
  assert.equal(forms.customer.policyApplyEditor, null);
  assert.deepEqual(forms.customer.policyExtractionJobs, {});
  assert.equal(forms.customer.policyExtractionJobBusy, '');
  assert.deepEqual(forms.customer.policyExtractionJobErrors, {});
  assert.equal(forms.customer.policyExtractionJobMutation, '');
  assert.equal(forms.customer.policyExtractionDraftDetailBusy, '');
  assert.equal(forms.customer.policyUploadError, '');
  assert.equal(forms.customer.policyDocumentsError, 'Los documentos están ocultos para este rol.');
  assert.equal(forms.customer.claimDetail.data.documents, null);
  assert.equal(forms.customer.claimDetail.form, 'documents', 'document create-only form remains available');
  assert.deepEqual(forms.customer.data.policies.body.items, [{ id: 'demo-policy' }], 'policy records are not document content');
});

test('document read revocation clears a cached claim document tab even while another claim tab is active', () => {
  const customer = {
    data: { documents: { body: { items: [{ id: 'demo-document' }] } } },
    claimDetail: { tab: 'tasks', data: { tasks: { body: { items: [{ id: 'demo-task' }] } }, documents: { body: { items: [{ id: 'demo-claim-document' }] } } } },
  };
  clearFormsWithoutCapabilities({ customer }, () => false);
  assert.equal(customer.data.documents, null);
  assert.deepEqual(customer.claimDetail.data.tasks.body.items, [{ id: 'demo-task' }]);
  assert.equal(customer.claimDetail.data.documents, null);
});

test('client read revocation clears policy editors and the client directory', () => {
  const forms = {
    customer: {
      editing: { kind: 'policies', id: 'new' },
      policyIntakeOpen: true,
      policyDocuments: [{ id: 'demo-document' }],
      policyDrafts: { 'demo-document': [{ id: 'demo-draft' }] },
      policyDraftEditor: { documentId: 'demo-document', draft: null },
      policyApplyEditor: { documentId: 'demo-document', draft: { id: 'demo-draft' } },
    },
    clientDirectory: { items: [{ id: 'demo-client' }], query: 'previous synthetic search', error: 'previous error', nextCursor: 'stale-cursor', moreBusy: true, pageError: 'stale page error' },
  };

  clearFormsWithoutCapabilities(forms, capability => capability === 'documents.write');

  assert.equal(forms.customer.editing, false);
  assert.equal(forms.customer.policyIntakeOpen, false);
  assert.deepEqual(forms.customer.policyDocuments, []);
  assert.deepEqual(forms.customer.policyDrafts, {});
  assert.deepEqual(forms.clientDirectory, { items: [], query: '', error: '', nextCursor: null, moreBusy: false, pageError: '' });
});
