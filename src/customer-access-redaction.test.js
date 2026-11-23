import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applyPolicySourceReadFailure, redactClaimPublicationRecipients, redactClaimsIndexState, redactCustomerClaimDetailState, redactCustomerMortgageMutationState, redactCustomerTabState, redactWelcomeTemplateHistoryState } from './customer-access-redaction.js';

test('denied Customer 360 pagination removes old rows and policy documents, drafts, and editors', () => {
  const customer = {
    data: { policies: { body: { items: [{ id: 'policy-private' }], nextCursor: 'next' } } },
    pageErrors: { policies: '' }, busy: 'policies', editing: { kind: 'policies' },
    policyDocuments: [{ id: 'document-private' }], policyDocumentsCursor: 'docs-next',
    policyDrafts: { 'document-private': [{ id: 'draft-private' }] }, policyDraftCursors: { 'document-private': 'draft-next' },
    policyDraftEditor: { documentId: 'document-private' }, policyMetadataEditor: { documentId: 'document-private' },
    policyApplyEditor: { documentId: 'document-private' }, policyExtractionJobs: { 'document-private': [{ id: 'job-private' }] },
    policyDraftPageBusy: 'document-private', policyDraftPageErrors: { 'document-private': 'old error' }, policyExtractionJobBusy: 'document-private',
  };
  assert.equal(redactCustomerTabState(customer, 'policies', 'Acceso revocado.'), true);
  assert.deepEqual(customer.data.policies, { error: 'Acceso revocado.' });
  assert.deepEqual(customer.policyDocuments, []);
  assert.deepEqual(customer.policyDrafts, {});
  assert.deepEqual(customer.policyDraftCursors, {});
  assert.equal(customer.policyDocumentsCursor, null);
  assert.equal(customer.policyDraftEditor, null);
  assert.equal(customer.policyMetadataEditor, null);
  assert.equal(customer.policyApplyEditor, null);
  assert.deepEqual(customer.policyExtractionJobs, {});
  assert.equal(customer.policyDraftPageBusy, '');
  assert.deepEqual(customer.policyDraftPageErrors, {});
  assert.equal(customer.policyExtractionJobBusy, '');
  assert.equal(customer.busy, '');
  assert.equal(customer.editing, false);
});

test('denied claim detail reads invalidate its page and close an editor', () => {
  const detail = { requestVersions: { notes: 3 }, data: { notes: { body: { items: [{ id: 'note-private' }], nextCursor: 'next' } } }, pageErrors: {}, busy: 'notes', message: '', form: 'notes', editItem: { id: 'note-private' } };
  assert.equal(redactCustomerClaimDetailState(detail, 'notes', 'Claim no disponible.'), true);
  assert.equal(detail.requestVersions.notes, 4);
  assert.deepEqual(detail.data.notes, { error: 'Claim no disponible.' });
  assert.equal(detail.busy, '');
  assert.equal(detail.form, '');
  assert.equal(detail.editItem, null);
});

test('denied mortgage mutations clear stale rows, pagination, and loading state', () => {
  const mortgage = { items: [{ id: 'mortgage-private', lenderName: 'Synthetic Lender' }], nextCursor: 'private-cursor', moreError: 'old error', busy: true, errorStatus: 0, message: '' };
  assert.equal(redactCustomerMortgageMutationState(mortgage, 404, 'Hipoteca retirada.'), true);
  assert.deepEqual(mortgage, { items: [], nextCursor: null, moreError: '', busy: false, errorStatus: 404, message: 'Hipoteca retirada.' });
  assert.equal(JSON.stringify(mortgage).includes('Synthetic Lender'), false);
  assert.equal(redactCustomerMortgageMutationState(mortgage, 500, 'error'), false);
});

test('denied main claims page clears records, cursor, and pending response generation', () => {
  const claims = { requestToken: 7, items: [{ id: 'claim-private' }], nextCursor: 'next', busy: true, error: '', loaded: false };
  assert.equal(redactClaimsIndexState(claims, 'Acceso revocado.'), true);
  assert.deepEqual(claims, { requestToken: 8, items: [], nextCursor: null, busy: false, error: 'Acceso revocado.', loaded: true });
});

test('denied Welcome history reads clear rows, cursor, loading state, and pending generation', () => {
  const workspace = { welcomeTemplateHistoryRequest: 4, welcomeTemplateHistory: [{ version: 2 }], welcomeTemplateHistoryCursor: 'next', welcomeTemplateHistoryLoading: true, welcomeTemplateHistoryError: '' };
  assert.equal(redactWelcomeTemplateHistoryState(workspace, 'Acceso revocado.'), true);
  assert.deepEqual(workspace, { welcomeTemplateHistoryRequest: 5, welcomeTemplateHistory: [], welcomeTemplateHistoryCursor: null, welcomeTemplateHistoryLoading: false, welcomeTemplateHistoryError: 'Acceso revocado.' });
});

test('denied recipient reads clear policyholder choices without retaining an old selection list', () => {
  const detail = { publicationPolicyholdersRequest: 3, publicationPolicyholders: [{ id: 'holder-private' }], publicationPolicyholdersBusy: true, publicationPolicyholdersError: '' };
  assert.equal(redactClaimPublicationRecipients(detail, 'Acceso revocado.'), true);
  assert.equal(detail.publicationPolicyholdersRequest, 4);
  assert.equal(detail.publicationPolicyholders, undefined);
  assert.equal(detail.publicationPolicyholdersBusy, false);
  assert.equal(detail.publicationPolicyholdersError, 'Acceso revocado.');
});

test('Customer and claim loaders call redaction for denied reads and fence stale list responses', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const customer = source.slice(source.indexOf('async function loadLocalCustomerTab('), source.indexOf('const customerIntakeRecord='));
  const directoryFirst = source.slice(source.indexOf('async function loadLocalClientDirectory('), source.indexOf('async function loadMoreLocalClientDirectory('));
  const directory = source.slice(source.indexOf('async function loadMoreLocalClientDirectory('), source.indexOf('function refreshLocalCustomerAccess('));
  const claims = source.slice(source.indexOf('async function loadLocalClaimsIndex('), source.indexOf('if(import.meta.env.DEV){\n  const TASK_BROWSER_DEMO_KEY'));
  const detail = source.slice(source.indexOf('async function loadLocalClaimLinkedDetail('), source.indexOf('async function refreshLocalClaimDetailConflict('));
  const recipients = source.slice(source.indexOf('async function loadLocalClaimPublicationPolicyholders('), source.indexOf('async function saveLocalClaimDocumentPublication('));
  const history = source.slice(source.indexOf('async function loadLocalCustomerWelcomeHistory('), source.indexOf('async function restoreLocalCustomerWelcomeTemplate('));
  const assignees = source.slice(source.indexOf('async function loadLocalCustomerClaimAssignees('), source.indexOf('async function openLocalClaimCreateForm('));
  assert.match(customer, /readAccessDenied\(error\)[\s\S]*?redactCustomerTabState\(localCustomerWorkspace,tab,error\.message\)/);
  assert.match(directoryFirst, /readAccessDenied\(error\)[\s\S]*?redactLocalCustomerDossierAfterDeniedRead\(error\.message,error\.status\)/);
  assert.match(directory, /readAccessDenied\(error\)[\s\S]*?redactLocalCustomerDossierAfterDeniedRead\(error\.message,error\.status\)/);
  assert.match(claims, /readAccessDenied\(error\)[\s\S]*?redactClaimsIndexState\(localClaimsIndex,error\.message\)/);
  assert.match(detail, /readAccessDenied\(error\)[\s\S]*?redactCustomerClaimDetailState\(detail,tab,error\.message\)/);
  assert.match(recipients, /readAccessDenied\(error\)[\s\S]*?redactClaimPublicationRecipients\(detail,error\.message\)/);
  assert.match(history, /error\.status=response\.status/);
  assert.match(history, /readAccessDenied\(error\)[\s\S]*?redactWelcomeTemplateHistoryState\(localCustomerWorkspace,error\.message\)/);
  assert.match(history, /welcomeTemplateHistoryRequest===requestId/);
  assert.match(assignees, /error\.status===401\).*?redactLocalCustomerDossierAfterDeniedRead/);
  assert.match(assignees, /readAccessDenied\(error\)\)\{editor\.assignees=\[\];editor\.assigneeCursor=null/);
});

test('policy source pagination and extraction job reads redact cached policy data after access is denied', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const documentPager = source.match(/async function loadMoreLocalPolicyDocuments\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const jobLoader = source.match(/async function loadLocalPolicyExtractionJobs\(documentId,\{append=false\}=\{\}\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const draftPager = source.match(/async function loadMoreLocalPolicyDrafts\(documentId\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  for (const [name, body] of [['policy document page', documentPager], ['extraction job page', jobLoader], ['extraction draft page', draftPager]]) {
    assert.ok(body, `${name} loader exists`);
    assert.match(body, /applyPolicySourceReadFailure\(localCustomerWorkspace,error\)/, `${name} uses the shared, executable denial-vs-retry transition`);
    assert.match(body, /failure\.accessDenied/, `${name} renders redaction only for access-denied outcomes`);
  }
});

test('loading an exact extraction draft redacts the policy workspace when the draft read is denied', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const loader = source.match(/async function loadLocalPolicyExtractionDraftFromJob\(documentId,draftId\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.ok(loader, 'exact extraction-draft loader exists');
  assert.match(loader, /applyPolicySourceReadFailure\(localCustomerWorkspace,error\)/, 'the loader uses the shared denial-vs-retry state transition');
  assert.match(loader, /failure\.accessDenied/, 'a denied detail read clears policy, document, and job data already cached in the workspace');
});

test('policy source read failure transition redacts denials but preserves authorized state on retryable errors', () => {
  for (const status of [401, 403, 404]) {
    const customer = { data: { policies: { body: { items: [{ id: 'policy-private' }] } } }, policyDocuments: [{ id: 'document-private' }], policyDrafts: { private: [{ id: 'draft-private' }] }, policyExtractionJobs: { private: { items: [{ id: 'job-private' }] } }, policyDraftMessage: '' };
    const result = applyPolicySourceReadFailure(customer, Object.assign(new Error(`denied ${status}`), { status }));
    assert.deepEqual(result, { accessDenied: true, status, message: `denied ${status}` });
    assert.deepEqual(customer.data.policies, { error: `denied ${status}` });
    assert.deepEqual(customer.policyDocuments, []);
    assert.deepEqual(customer.policyDrafts, {});
    assert.deepEqual(customer.policyExtractionJobs, {});
  }

  const customer = { data: { policies: { body: { items: [{ id: 'policy-private' }] } } }, policyDocuments: [{ id: 'document-private' }], policyDrafts: { private: [{ id: 'draft-private' }] }, policyExtractionJobs: { private: { items: [{ id: 'job-private' }] } }, policyDraftMessage: '' };
  const result = applyPolicySourceReadFailure(customer, Object.assign(new Error('temporary storage timeout'), { status: 503 }));
  assert.deepEqual(result, { accessDenied: false, status: 503, message: 'temporary storage timeout' });
  assert.equal(customer.data.policies.body.items[0].id, 'policy-private');
  assert.equal(customer.policyDocuments[0].id, 'document-private');
  assert.equal(customer.policyDrafts.private[0].id, 'draft-private');
  assert.equal(customer.policyExtractionJobs.private.items[0].id, 'job-private');
});

test('policy document cursor page requires the Policies tab to remain active before committing', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const loader = source.match(/async function loadMoreLocalPolicyDocuments\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.ok(loader, 'policy document pager exists');
  assert.match(loader, /isCurrentCustomerTabRequest\(request,localCustomerTabRequestVersions,[\s\S]*?requireVisibleTab:true/, 'the cursor page uses the shared visible-tab fence');
});

test('policy draft cursor page requires the Policies tab to remain active before committing', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const loader = source.match(/async function loadMoreLocalPolicyDrafts\(documentId\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.ok(loader, 'policy draft pager exists');
  assert.match(loader, /isCurrentCustomerTabRequest\(request,localCustomerTabRequestVersions,[\s\S]*?requireVisibleTab:true/, 'draft pages use the shared visible-tab fence');
});
