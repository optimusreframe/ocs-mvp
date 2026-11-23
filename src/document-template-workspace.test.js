import{createHash}from'node:crypto';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createDocumentTemplateWorkspace, documentTemplateRequestIsCurrent } from './document-template-workspace.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const demoSource = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const draftId = 'da111111-1111-4111-8111-111111111111';
const actorId = '81111111-1111-4111-8111-111111111111';
const draft = { id: draftId, renderMode:'text-v1', name: 'Letter', documentType: 'letter_of_representation', content: 'Hello {{client.name}}', fieldMappings: [{ pdfField: 'insured_name', sourceField: 'client.name' }], status: 'draft', version: 1, createdBy: actorId, updatedBy: actorId, createdAt: '2026-10-24T12:00:00.000000Z', updatedAt: '2026-10-24T12:00:00.000000Z' };
const json = (status, body, etag = null) => ({ ok: status >= 200 && status < 300, status, headers: { get: (key) => key === 'etag' ? etag : null }, json: async () => body });

test('document template workspace binds list filters and validates pages', async () => {
  const calls = [];
  const workspace = createDocumentTemplateWorkspace({ agencyId, fetchImpl: async (url, options) => { calls.push({ url, options }); return json(200, { items: [draft], nextCursor: 'cursor-page-2' }); } });
  const page = await workspace.list({ q: ' Letter ', status: 'draft', limit: 10 });
  assert.equal(page.items[0].id, draftId);
  assert.match(calls[0].url, /q=Letter/);
  assert.equal(calls[0].options.headers['x-ocs-agency-id'], agencyId);
  await assert.rejects(workspace.list({ q: 'x'.repeat(101) }), TypeError);
  const incomplete = createDocumentTemplateWorkspace({ agencyId, fetchImpl: async () => { const { fieldMappings: _fieldMappings, ...legacyDraft } = draft; return json(200, { items: [legacyDraft], nextCursor: null }); } });
  await assert.rejects(incomplete.list(), /validación del cliente/);
});

test('document template workspace creates and updates mappings with idempotency and ETags', async () => {
  const calls = [];
  const workspace = createDocumentTemplateWorkspace({ agencyId, fetchImpl: async (url, options) => { calls.push({ url, options }); const body = options.method === 'POST' ? draft : { ...draft, content: 'Edited', version: 2 }; return json(200, body, `"${body.version}"`); } });
  const created = await workspace.create({ name: 'Letter', documentType: draft.documentType, content: draft.content, fieldMappings: draft.fieldMappings }, 'document-template-create-01');
  assert.equal(created.version, 1);
  const updated = await workspace.update(draftId, 1, { content: 'Edited', fieldMappings: [] }, 'document-template-update-01');
  assert.equal(updated.version, 2);
  assert.equal(calls[0].options.headers['idempotency-key'], 'document-template-create-01');
  assert.equal(calls[1].options.headers['if-match'], '"1"');
  assert.deepEqual(JSON.parse(calls[0].options.body).fieldMappings, draft.fieldMappings);
  assert.deepEqual(JSON.parse(calls[1].options.body).fieldMappings, []);
  await assert.rejects(workspace.create({ ...draft, content: '<script>bad</script>' }, 'document-template-create-invalid'), TypeError);
  await assert.rejects(workspace.create({ name: 'Letter', documentType: draft.documentType, content: draft.content, fieldMappings: [{ pdfField: 'bank', sourceField: 'client.bankAccount' }] }, 'document-template-create-invalid-map'), /mapeo/);
  await assert.rejects(workspace.update(draftId, 2, { fieldMappings: [{ pdfField: 'name', sourceField: 'client.name' }, { pdfField: 'NAME', sourceField: 'claim.number' }] }, 'document-template-update-invalid-map'), /duplicados/);
  assert.equal(calls.length, 2, 'invalid mappings are rejected before the API request');
});

test('document template preview requires inert output and never accepts real effects', async () => {
  const safe = { draftId, version: 1, documentType: draft.documentType, content: 'Hello Jordan Rivera · DEMO', missingValues: [], fieldMappings: [{ pdfField: 'insured_name', sourceField: 'client.name', value: 'Jordan Rivera · DEMO' }], previewOnly: true, generated: false, externalEffects: [] };
  let payload = safe;
  const workspace = createDocumentTemplateWorkspace({ agencyId, fetchImpl: async (_url, options) => { assert.equal(options.method, 'POST'); assert.equal(options.headers['if-match'], '"1"'); return json(200, payload); } });
  assert.equal((await workspace.preview(draftId, 1)).generated, false);
  payload = { ...safe, externalEffects: ['email'] };
  await assert.rejects(workspace.preview(draftId, 1), /validación segura/);
});

test('synthetic PDF generation requires a version and validates the artifact contract', async () => {
  const bytes = new Blob(['%PDF-1.4\nOCS-DEMO\n%%EOF\n'], { type: 'application/pdf' }); const calls = [];
  const workspace = createDocumentTemplateWorkspace({ agencyId, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 200, headers: { get: (key) => ({ 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="ocs-demo-letter_of_representation.pdf"', 'x-ocs-artifact-mode': 'synthetic-demo','x-ocs-template-id':draftId,'x-ocs-template-version':'3','x-ocs-artifact-sha256':createHash('sha256').update('%PDF-1.4\nOCS-DEMO\n%%EOF\n').digest('hex'),'x-ocs-artifact-bytes':String(bytes.size),'x-content-type-options':'nosniff','cache-control':'private, no-store' }[key] ?? null) }, blob: async () => bytes };
  } });
  const artifact = await workspace.generateDemoPdf(draftId, 3);
  assert.equal(artifact.filename, 'ocs-demo-letter_of_representation.pdf');
  assert.equal(await artifact.blob.text(), '%PDF-1.4\nOCS-DEMO\n%%EOF\n');
  assert.equal(calls[0].options.headers['if-match'], '"3"');
  assert.equal(calls[0].options.headers.accept, 'application/pdf');
  assert.match(calls[0].url, /generate-demo-pdf$/);
  await assert.rejects(workspace.generateDemoPdf('invalid', 3), TypeError);
  const unsafe = createDocumentTemplateWorkspace({ agencyId, fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => 'application/pdf' }, blob: async () => bytes }) });
  await assert.rejects(unsafe.generateDemoPdf(draftId, 1), /validación segura/);
});

test('claim template generation requires private quarantine metadata and idempotency', async () => {
  const claimId = '61111111-1111-4111-8111-111111111111'; const calls = [];
  const expected = { id: 'da222222-1111-4111-8111-111111111111', claimId, documentType: 'generated_template', status: 'quarantined', scanStatus: 'pending', classification: 'internal', visibility: 'internal', templateSource: { draftId, version: 3, name: 'Letter', claimVersion: 2 } };
  const workspace = createDocumentTemplateWorkspace({ agencyId, fetchImpl: async (url, options) => { calls.push({ url, options }); return { ...json(201, expected), headers: { get: key => key === 'x-ocs-artifact-mode' ? 'synthetic-private-quarantine' : null } }; } });
  const document = await workspace.generateClaimDocument({ claimId, draftId, version: 3, idempotencyKey: 'claim-template-artifact-01' });
  assert.equal(document.id, expected.id);
  assert.equal(calls[0].options.headers['if-match'], '"3"');
  assert.equal(calls[0].options.headers['idempotency-key'], 'claim-template-artifact-01');
  assert.match(calls[0].url, new RegExp(`/claims/${claimId}/document-template-artifacts/${draftId}$`));
  const stale = createDocumentTemplateWorkspace({ agencyId, fetchImpl: async () => json(412, { detail: 'private database detail' }) });
  await assert.rejects(stale.generateClaimDocument({ claimId, draftId, version: 3, idempotencyKey: 'claim-template-artifact-stale-01' }), error => error.status === 412 && !error.message.includes('private database detail'));
  const unsafe = createDocumentTemplateWorkspace({ agencyId, fetchImpl: async () => json(201, { ...expected, visibility: 'customer' }) });
  await assert.rejects(unsafe.generateClaimDocument({ claimId, draftId, version: 3, idempotencyKey: 'claim-template-artifact-02' }), /cuarentena privada/);
  await assert.rejects(workspace.generateClaimDocument({ claimId: 'bad', draftId, version: 3, idempotencyKey: 'claim-template-artifact-03' }), TypeError);
});

test('document template workspace maps authorization and stale-version errors safely', async () => {
  let status = 403;
  const workspace = createDocumentTemplateWorkspace({ agencyId, fetchImpl: async () => json(status, { detail: 'private record detail' }) });
  await assert.rejects(workspace.read(draftId), (error) => error.status === 403 && !error.message.includes('private record detail'));
  status = 412;
  await assert.rejects(workspace.update(draftId, 1, { content: 'x' }, 'document-template-update-02'), (error) => error.status === 412);
});

test('document template request results are discarded after role, permission, or request changes', () => {
  const current = { requestToken: 4, currentRequestToken: 4, actor: 'admin-a', currentActor: 'admin-a', context: 'agency-a|admin-a', currentContext: 'agency-a|admin-a', canManage: true };
  assert.equal(documentTemplateRequestIsCurrent(current), true);
  assert.equal(documentTemplateRequestIsCurrent({ ...current, currentRequestToken: 5 }), false);
  assert.equal(documentTemplateRequestIsCurrent({ ...current, currentActor: 'adjuster-a' }), false);
  assert.equal(documentTemplateRequestIsCurrent({ ...current, currentContext: 'agency-b|admin-a' }), false);
  assert.equal(documentTemplateRequestIsCurrent({ ...current, canManage: false }), false);
  assert.equal(documentTemplateRequestIsCurrent({ ...current, actor: '' }), false);
  assert.equal(documentTemplateRequestIsCurrent({ ...current, context: '' }), false);
});

test('template workspace invalidates cached tenant data and stale requests on agency-context changes', () => {
  assert.match(demoSource, /function localDocumentTemplateContext\(\).*selectedAgency\?\.agencyId/);
  assert.match(demoSource, /localDocumentTemplateWorkspace\.context&&localDocumentTemplateWorkspace\.context!==currentContext/);
  assert.match(demoSource, /localDocumentTemplateWorkspace\.requestToken\+\+;localDocumentTemplateWorkspace\.actor='';localDocumentTemplateWorkspace\.context='';localDocumentTemplateWorkspace\.items=\[\]/);
  assert.match(demoSource, /context,currentContext:localDocumentTemplateContext\(\),canManage:localApiHasCapability\('documents\.templates\.manage'\)/);
  assert.match(demoSource, /if\(actor!==localApiDemoActor\(\)\|\|context!==localDocumentTemplateContext\(\)\|\|!Array\.isArray\(body\.items\)\)return/);
});

test('manual template generation sends the reviewed Claim version and rejects mismatched provenance', async () => {
 const claimId='61111111-1111-4111-8111-111111111111',calls=[];
 let claimVersion=2;
 const workspace=createDocumentTemplateWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});return{...json(201,{id:'da222222-1111-4111-8111-111111111111',claimId,documentType:'generated_template',status:'quarantined',scanStatus:'pending',classification:'internal',visibility:'internal',templateSource:{draftId,version:3,name:'Synthetic',claimVersion}}),headers:{get:key=>key==='x-ocs-artifact-mode'?'synthetic-private-quarantine':null}}}});
 const input={claimId,draftId,version:3,claimVersion:2,idempotencyKey:'t2110-reviewed-version-01'};
 assert.equal((await workspace.generateClaimDocument(input)).templateSource.claimVersion,2);
 assert.deepEqual(JSON.parse(calls[0].options.body),{claimVersion:2});
 assert.equal(calls[0].options.headers['if-match'],'"3"');
 claimVersion=3;await assert.rejects(workspace.generateClaimDocument(input),/cuarentena privada/);
});
test('invalid reviewed Claim versions, template versions and overlong nonce fail before network', async () => {
 const calls=[],workspace=createDocumentTemplateWorkspace({agencyId,fetchImpl:async(...args)=>{calls.push(args);throw Error('Unexpected network')}}),input={claimId:'61111111-1111-4111-8111-111111111111',draftId,version:3,claimVersion:1,idempotencyKey:'t2110-reviewed-version-02'};
 for(const claimVersion of[0,-1,1.5,'1',null,2147483648,NaN])await assert.rejects(workspace.generateClaimDocument({...input,claimVersion}),TypeError);
 await assert.rejects(workspace.generateClaimDocument({...input,version:2147483648}),TypeError);
 await assert.rejects(workspace.generateClaimDocument({...input,idempotencyKey:'x'.repeat(129)}),TypeError);
 assert.equal(calls.length,0);
});
