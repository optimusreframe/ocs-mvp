import assert from 'node:assert/strict';
import test from 'node:test';
import { appendDocumentListPage, documentListFilterKey, documentListQuery, documentListRequestIsCurrent, generatedDocumentClaimVersionState, redactDocumentListOnDeniedRead, resetDocumentListFilters, sortDocumentList, validateDocumentListPage } from './document-list-workspace.js';

const row = { id: '11111111-1111-4111-8111-111111111111', claimId: '22222222-2222-4222-8222-222222222222', claimReference: 'OCS-22222222', clientId: '44444444-4444-4444-8444-444444444444', clientReference: 'CLIENT-44444444', documentType: 'generated_template', fileName: 'letter-v2.pdf', mediaType: 'application/pdf', byteSize: 64, classification: 'internal', scanStatus: 'pending', status: 'quarantined', visibility: 'internal', templateSource: { draftId: '33333333-3333-4333-8333-333333333333', version: 2, name: 'Letter', claimVersion: 4 }, version: 1, visibilityRevision: 1, createdAt: '2026-10-24T12:00:00.000000Z', updatedAt: '2026-10-24T12:00:00.000000Z' };

test('global document query preserves validated filters and cursor', () => {
  const query = documentListQuery({ documentType: 'generated_template', status: 'quarantined', classification: 'internal', q: ' letter ', cursor: 'opaque', limit: 10 });
  assert.equal(query.toString(), 'limit=10&documentType=generated_template&status=quarantined&classification=internal&q=letter&cursor=opaque');
  assert.equal(documentListQuery({ documentType: 'new_agency_specific_type' }).get('documentType'), 'new_agency_specific_type');
  assert.equal(documentListQuery({ clientId: '44444444-4444-4444-8444-444444444444' }).get('clientId'), '44444444-4444-4444-8444-444444444444');
  assert.throws(() => documentListQuery({ clientId: 'not-a-client-id' }), TypeError);
  assert.throws(() => documentListQuery({ status: 'published' }), TypeError);
  assert.throws(() => documentListQuery({ documentType: 'x'.repeat(81) }), TypeError);
});

test('document filter key binds a response to normalized filters without binding its cursor', () => {
  const filters = { documentType: 'generated_template', status: 'quarantined', classification: 'internal', q: ' letter ' };
  assert.equal(documentListFilterKey(filters), documentListFilterKey({ ...filters, q: 'letter', cursor: 'next-page' }));
  assert.notEqual(documentListFilterKey(filters), documentListFilterKey({ ...filters, classification: 'restricted' }));
  assert.notEqual(documentListFilterKey(filters), documentListFilterKey({ ...filters, q: 'policy' }));
});

test('local document sorting is stable, allowlisted, and leaves cursor page data untouched',()=>{
  const items=[{...row,id:'b',fileName:'report-10.pdf',updatedAt:'2026-10-20T00:00:00.000Z'},{...row,id:'a',fileName:'report-2.pdf',updatedAt:'2026-10-21T00:00:00.000Z',claimReference:'OCS-11111111'}];
  assert.deepEqual(sortDocumentList(items,'name-asc').map(item=>item.id),['a','b']);
  assert.deepEqual(sortDocumentList(items,'updated-newest').map(item=>item.id),['a','b']);
  assert.deepEqual(sortDocumentList(items,'updated-oldest').map(item=>item.id),['b','a']);
  assert.deepEqual(sortDocumentList(items,'claim-asc').map(item=>item.id),['a','b']);
  assert.deepEqual(items.map(item=>item.id),['b','a']);
  assert.throws(()=>sortDocumentList(items,'tenant-input'),TypeError);
  assert.throws(()=>sortDocumentList({},'name-asc'),TypeError);
});

test('document metadata is redacted after a current authorization denial',()=>{
  const workspace={items:[row],nextCursor:'opaque',loaded:true,loading:false,moreBusy:true,documentType:'generated_template',status:'quarantined',classification:'restricted',query:'private client name',sort:'name-asc'};
  for(const status of [401,403,404])assert.deepEqual(redactDocumentListOnDeniedRead(workspace,status),{...workspace,documentType:'',status:'',classification:'',query:'',sort:'updated-newest',items:[],nextCursor:null,loaded:false,loading:false,moreBusy:false});
  assert.deepEqual(workspace.items,[row]);
  assert.equal(resetDocumentListFilters(workspace).query,'');
  assert.equal(redactDocumentListOnDeniedRead(workspace,503),workspace);
  assert.equal(redactDocumentListOnDeniedRead(workspace,200),workspace);
});

test('global document page allowlists metadata and rejects private bytes or malformed provenance', () => {
  const page = validateDocumentListPage({ items: [row], nextCursor: 'next' }, 10);
  assert.equal(page.items[0].templateSource.version, 2);
  assert.equal(page.items[0].clientReference, 'CLIENT-44444444');
  assert.equal(Object.hasOwn(page.items[0], 'storageKey'), false);
  assert.throws(() => validateDocumentListPage({ items: [{ ...row, content: 'PRIVATE' }], nextCursor: null }), /validación segura/);
  assert.throws(() => validateDocumentListPage({ items: [{ ...row, templateSource: { ...row.templateSource, name: '' } }], nextCursor: null }), /procedencia/);
  assert.throws(() => validateDocumentListPage({ items: [{ ...row, templateSource: { ...row.templateSource, storageKey: '/private' } }], nextCursor: null }), /procedencia/);
  assert.throws(() => validateDocumentListPage({ items: [row], nextCursor: null }, 0), /validación del cliente/);
});

test('global document page accepts the canonical claim reference length supported by persisted claim numbers', () => {
  const claimReference = `OCS-${'A'.repeat(116)}`;
  const page = validateDocumentListPage({ items: [{ ...row, claimReference }], nextCursor: null });
  assert.equal(page.items[0].claimReference, claimReference);
  assert.throws(() => validateDocumentListPage({ items: [{ ...row, claimReference: `${claimReference}A` }], nextCursor: null }), /validación segura/);
});

test('generated document provenance flags claim versions changed after output generation', () => {
  assert.deepEqual(generatedDocumentClaimVersionState(row, 4), { templateName: 'Letter', templateVersion: 2, sourceClaimVersion: 4, currentClaimVersion: 4, needsReview: false, versionMismatch: false });
  assert.deepEqual(generatedDocumentClaimVersionState(row, 5), { templateName: 'Letter', templateVersion: 2, sourceClaimVersion: 4, currentClaimVersion: 5, needsReview: true, versionMismatch: true });
  assert.deepEqual(generatedDocumentClaimVersionState(row, 3), { templateName: 'Letter', templateVersion: 2, sourceClaimVersion: 4, currentClaimVersion: 3, needsReview: false, versionMismatch: true });
  assert.equal(generatedDocumentClaimVersionState({ ...row, templateSource: null }, 4), null);
  assert.throws(() => generatedDocumentClaimVersionState(row, 0), TypeError);
});

test('client-level policy documents without a claim are accepted only with a client reference', () => {
  const clientDocument = validateDocumentListPage({ items: [{ ...row, claimId: null, claimReference: null, documentType: 'policy_source' }], nextCursor: null });
  assert.equal(clientDocument.items[0].claimId, null);
  assert.equal(clientDocument.items[0].clientReference, 'CLIENT-44444444');
  assert.throws(() => validateDocumentListPage({ items: [{ ...row, claimId: null, claimReference: null, clientId: null }], nextCursor: null }), /validación segura/);
  assert.throws(() => validateDocumentListPage({ items: [{ ...row, claimId: null, claimReference: 'OCS-22' }], nextCursor: null }), /validación segura/);
});

test('global document pagination merges unique rows and ignores stale actor or screen responses', () => {
  const first = validateDocumentListPage({ items: [row], nextCursor: 'next' });
  const second = validateDocumentListPage({ items: [row, { ...row, id: '44444444-4444-4444-8444-444444444444' }, { ...row, id: '44444444-4444-4444-8444-444444444444' }], nextCursor: null });
  assert.deepEqual(appendDocumentListPage(first, second).items.map((item) => item.id), [row.id, '44444444-4444-4444-8444-444444444444']);
  const current = { request: 3, currentRequest: 3, actor: 'admin-a', currentActor: 'admin-a', context: 'agency-a|Admin|documents.read:allowed', currentContext: 'agency-a|Admin|documents.read:allowed', filters: 'status=quarantined', currentFilters: 'status=quarantined', canReadDocuments: true, isDocumentsScreen: true };
  assert.equal(documentListRequestIsCurrent(current), true);
  assert.equal(documentListRequestIsCurrent({ ...current, currentActor: 'adjuster-a' }), false);
  assert.equal(documentListRequestIsCurrent({ ...current, currentContext: 'agency-b|Admin|documents.read:allowed' }), false);
  assert.equal(documentListRequestIsCurrent({ ...current, currentContext: 'agency-a|Admin|documents.read:denied', canReadDocuments: false }), false);
  assert.equal(documentListRequestIsCurrent({ ...current, context: '' }), false);
  assert.equal(documentListRequestIsCurrent({ ...current, currentFilters: 'status=archived' }), false);
  assert.equal(documentListRequestIsCurrent({ ...current, isDocumentsScreen: false }), false);
});
