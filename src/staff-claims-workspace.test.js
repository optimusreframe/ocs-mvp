import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStaffClaimsWorkspace } from './staff-claims-workspace.js';
import { CONFIGURABLE_ROLE_CAPABILITIES } from '../packages/ocs-domain/src/authorization.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const claimId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const clientId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const propertyId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const memberId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const claim = Object.freeze({ id: claimId, clientId, clientName: 'Synthetic Demo Person', claimNumber: `OCS-${claimId.slice(0, 8).toUpperCase()}`, propertyId, policyId: null,
  policyholderIds: [], lossType: 'water', lossDate: '2026-10-20', region: 'FL', stage: 'intake', status: 'open' });
const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('authenticated claims list sends same-origin credentials and binds the verified agency', async () => {
  const calls = [];
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return json(200, { items: [claim], nextCursor: 'synthetic-cursor' });
  } });
  const page = await client.list();
  assert.equal(calls[0].url, '/v1/claims?limit=25&sort=updated_desc');
  assert.equal(calls[0].options.credentials, 'same-origin');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.headers['x-ocs-agency-id'], agencyId);
  assert.deepEqual(page.items[0], claim);
  assert.equal(page.nextCursor, 'synthetic-cursor');
});

test('authenticated client dossier can page only claims linked to the selected client', async () => {
  const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});return json(200,{items:[claim],nextCursor:'client-claims-cursor'})}});
  const first=await client.list({clientId,sort:'updated_desc'});
  const next=await client.list({clientId,cursor:first.nextCursor,sort:'updated_desc'});
  assert.equal(calls[0].url,`/v1/claims?limit=25&clientId=${clientId}&sort=updated_desc`);
  assert.equal(calls[1].url,`/v1/claims?limit=25&clientId=${clientId}&sort=updated_desc&cursor=client-claims-cursor`);
  assert.equal(first.items[0].clientId,clientId);assert.equal(next.items[0].id,claimId);
  await assert.rejects(()=>client.list({clientId:'invalid'}),/client filter/);
});

test('client create reuses an in-memory idempotency key after an uncertain acknowledgement and clears it after success', async () => {
  const calls=[];let failOnce=true;let nextId=0;
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{
    calls.push({url,options});
    if(failOnce){failOnce=false;throw new TypeError('synthetic client create acknowledgement lost')}
    nextId+=1;
    return json(201,{id:`${String(nextId).padStart(8,'0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,displayName:'Synthetic Client',email:'demo@example.test',phone:null,status:'active',version:1,createdAt:'2026-11-06T12:00:00.000Z'});
  }});
  const fields={displayName:' Synthetic Client ',email:' demo@example.test ',phone:''};
  await assert.rejects(()=>client.createClient(fields),/synthetic client create acknowledgement lost/);
  const recovered=await client.createClient(fields);
  assert.equal(recovered.displayName,'Synthetic Client');
  assert.equal(calls[0].url,'/v1/clients');
  assert.equal(calls[0].options.headers['idempotency-key'],calls[1].options.headers['idempotency-key']);
  assert.equal(calls[0].options.headers['x-ocs-agency-id'],agencyId);
  await client.createClient(fields);
  assert.notEqual(calls[1].options.headers['idempotency-key'],calls[2].options.headers['idempotency-key'],'an acknowledged create clears its retry token so a later intentional create is a new operation');
});

test('client create payload changes receive distinct retry keys while returning to a prior ambiguous payload reuses its key',async()=>{
  const keys=[];const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(_url,options)=>{keys.push(options.headers['idempotency-key']);throw new TypeError('offline')} });
  const first={displayName:'Synthetic Client A',email:null,phone:null};const changed={...first,displayName:'Synthetic Client B'};
  await assert.rejects(()=>client.createClient(first),/offline/);await assert.rejects(()=>client.createClient(changed),/offline/);await assert.rejects(()=>client.createClient(first),/offline/);
  assert.notEqual(keys[0],keys[1]);assert.equal(keys[0],keys[2]);
});

test('proposal client scopes reads by agency and applies versioned draft, submit, and decision mutations', async () => {
  const approvalId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const approval = { id: approvalId, claimId, appliedTaskId: null, actionType: 'email_draft', title: 'Welcome · OCS-123', summary: 'Borrador de bienvenida demo',
    preview: { recipientLabel: 'Synthetic Demo Person', subject: 'Welcome demo', content: 'Synthetic message', ctaLabel: 'VER CLAIMS', ctaPath: '/#portal', details: 'Nada se enviará.' },
    status: 'draft', version: 1, createdBy: memberId, decidedBy: null, decisionNote: '', createdAt: '2026-11-01T12:00:00.000Z', updatedAt: '2026-11-01T12:00:00.000Z', decidedAt: null };
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url === '/v1/agency/my-capabilities') return json(200, { capabilities: ['approvals.read', 'approvals.write', 'approvals.decide'] });
    if (url.startsWith('/v1/approvals?')) return json(200, url.includes('actionType=email_draft') ? { items: [approval], nextCursor: null } : { items: [approval, { ...approval, id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', actionType: 'workflow_change', title: 'Automation proposal' }], nextCursor: null });
    if (url.endsWith('/decision')) return json(200, { ...approval, status: 'approved', version: 2, decidedBy: memberId, decisionNote: 'Reviewed', decidedAt: '2026-11-01T12:03:00.000Z' });
    if (url.endsWith('/submit')) return json(200, { ...approval, status: 'pending', version: 2 });
    if (url.endsWith('/cancel')) return json(200, { ...approval, status: 'cancelled', version: 2 });
    if (options.method === 'PATCH') return json(200, { ...approval, ...JSON.parse(options.body), version: 2, updatedAt: '2026-11-01T12:02:00.000Z' });
    return json(200, approval);
  };
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl });
  assert.deepEqual([...(await client.capabilities())].sort(), ['approvals.decide', 'approvals.read', 'approvals.write']);
  assert.deepEqual((await client.listWelcomeApprovals({ status: 'draft' })).items.map(item => item.id), [approvalId]);
  assert.match(calls[1].url, /\/v1\/approvals\?limit=100&status=draft&actionType=email_draft&q=Welcome/);
  assert.equal(calls[1].options.headers['x-ocs-agency-id'], agencyId);
  assert.equal(calls[1].options.credentials, 'same-origin');
  const allApprovals = await client.listApprovals({ actionType: 'workflow_change', q: 'Automation', limit: 10 });
  assert.deepEqual(allApprovals.items.map(item => item.actionType), ['email_draft', 'workflow_change']);
  assert.match(calls[2].url, /actionType=workflow_change&q=Automation/);
  const edited = await client.updateWelcomeApproval(approvalId, 1, { title: approval.title, summary: approval.summary, preview: approval.preview }, 'welcome-edit-key-0001');
  assert.equal(edited.version, 2);
  assert.equal(calls[3].options.headers['if-match'], '"1"');
  assert.equal(calls[3].options.headers['idempotency-key'], 'welcome-edit-key-0001');
  assert.equal((await client.submitWelcomeApproval(approvalId, 1, 'welcome-submit-key-01')).status, 'pending');
  assert.equal(calls[4].options.headers['if-match'], '"1"');
  assert.deepEqual(JSON.parse(calls[4].options.body), {});
  assert.equal((await client.decideWelcomeApproval(approvalId, 1, 'approve', 'Reviewed', 'welcome-decide-key-01')).status, 'approved');
  assert.deepEqual(JSON.parse(calls[5].options.body), { decision: 'approve', decisionNote: 'Reviewed' });
  assert.equal(calls[5].options.headers['x-ocs-agency-id'], agencyId);
  assert.equal((await client.cancelApproval(approvalId, 1, 'welcome-cancel-key-01')).status, 'cancelled');
  assert.equal(calls[6].url, `/v1/approvals/${approvalId}/cancel`);
  assert.equal(calls[6].options.headers['if-match'], '"1"');
  assert.equal(calls[6].options.headers['idempotency-key'], 'welcome-cancel-key-01');
  assert.deepEqual(JSON.parse(calls[6].options.body), {});
});

test('Welcome approval client rejects malformed drafts and invalid filters before requests', async () => {
  const bad = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200, { items: [{ id: 'bad', actionType: 'email_draft', title: 'Welcome · bad' }], nextCursor: null }) });
  await assert.rejects(() => bad.listWelcomeApprovals(), /validación/);
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200, { items: [], nextCursor: null }) });
  await assert.rejects(() => client.listWelcomeApprovals({ status: 'unknown' }), TypeError);
  await assert.rejects(() => client.listApprovals({ actionType: 'external_send' }), TypeError);
  await assert.rejects(() => client.readApproval('bad-id'), TypeError);
  await assert.rejects(() => client.decideWelcomeApproval(claimId, 1, 'send'), TypeError);
  await assert.rejects(() => client.cancelApproval(claimId, 1, 'short'), TypeError);
});

test('approval client rejects impossible structured loss and mortgage dates', async () => {
  const intake = { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', claimId: null, appliedTaskId: null, actionType: 'client_claim_intake',
    title: 'Nuevo intake de cliente · demo', summary: 'Candidatos estructurados para revisión humana; sin cuerpo ni adjuntos.',
    preview: { candidateLossDate: '2026-02-31', mortgageLastVerifiedOn: '2026-02-28' }, status: 'draft', version: 1,
    createdBy: memberId, decidedBy: null, decisionNote: '', createdAt: '2026-11-01T12:00:00.000Z', updatedAt: '2026-11-01T12:00:00.000Z', decidedAt: null };
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200, { items: [intake], nextCursor: null }) });
  await assert.rejects(() => client.listApprovals({ actionType: 'client_claim_intake' }), /campos estructurados/);
  intake.preview.candidateLossDate = '2026-02-28'; intake.preview.mortgageLastVerifiedOn = '2026-02-31';
  await assert.rejects(() => client.listApprovals({ actionType: 'client_claim_intake' }), /campos estructurados/);
});

test('client search and policyholder selection validate tenant-scoped pages', async () => {
  const holderId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const calls = [];
  const clientRow = { id: clientId, displayName: 'Synthetic Demo Person', email: null, phone: null,
    status: 'active', version: 2, createdAt: '2026-10-20T10:00:00.000Z' };
  const holder = { id: holderId, clientId, displayName: 'Synthetic Policyholder', status: 'active', version: 1,
    updatedAt: '2026-10-20T10:00:00.000Z' };
  const workspace = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return url.startsWith('/v1/clients?')
      ? json(200, { items: [clientRow], nextCursor: null })
      : json(200, { items: [{...holder,status:new URL(url,'http://synthetic.test').searchParams.get('status')==='deleted'?'deleted':holder.status}], nextCursor: 'next-holder' });
  } });
  assert.deepEqual(await workspace.readClients({ q: '  Synthetic  ', status: 'archived', sort: 'newest', limit: 10 }),
    { items: [clientRow], nextCursor: null });
  assert.equal(calls[0].url, '/v1/clients?limit=10&status=archived&sort=newest&q=Synthetic');
  assert.deepEqual(await workspace.readPolicyholders(clientId, { cursor: 'prior', limit: 20 }),
    { items: [holder], nextCursor: 'next-holder' });
  assert.equal(calls[1].url, `/v1/clients/${clientId}/policyholders?status=active&limit=20&cursor=prior`);
  assert.ok(calls.every(({ options }) => options.credentials === 'same-origin'
    && options.headers['x-ocs-agency-id'] === agencyId));
  await assert.rejects(() => workspace.readClients({ limit: 101 }), TypeError);
  await assert.rejects(() => workspace.readClients({ status: 'deleted' }), TypeError);
  await assert.rejects(() => workspace.readClients({ sort: 'email' }), TypeError);
  assert.equal((await workspace.readPolicyholders(clientId, { status: 'deleted' })).items[0].status,'deleted');
  await assert.rejects(() => workspace.readPolicyholders(clientId, { status: 'unknown' }), TypeError);
  const malformed = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200,
    { items: [{ ...holder, clientId: '99999999-9999-4999-8999-999999999999' }], nextCursor: null }) });
  await assert.rejects(() => malformed.readPolicyholders(clientId), /titulares de póliza/);
});

test('client deletion and restoration use verified agency, version checks, and idempotency keys', async () => {
  const calls = [];
  const workspace = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options = {}) => {
    calls.push({ url, options });
    if (options.method === 'DELETE') return json(200, { id: clientId, status: 'deleted', version: 3 });
    return json(200, { id: clientId, status: 'active', version: 4, updatedAt: '2026-10-29T14:00:00.000Z' });
  } });
  assert.deepEqual(await workspace.deleteClient(clientId, 2, 'client-delete-idempotency-key-0001'), { id: clientId, status: 'deleted', version: 3 });
  assert.equal(calls[0].url, `/v1/clients/${clientId}`);
  assert.equal(calls[0].options.method, 'DELETE');
  assert.equal(calls[0].options.headers['if-match'], '"2"');
  assert.equal(calls[0].options.headers['idempotency-key'], 'client-delete-idempotency-key-0001');
  assert.equal(calls[0].options.headers['x-ocs-agency-id'], agencyId);
  assert.deepEqual(await workspace.restoreClient(clientId, 3, 'client-restore-idempotency-key-0001'), {
    id: clientId, status: 'active', version: 4, updatedAt: '2026-10-29T14:00:00.000Z',
  });
  assert.equal(calls[1].url, `/v1/clients/${clientId}/restore`);
  assert.equal(calls[1].options.method, 'POST');
  assert.equal(calls[1].options.headers['if-match'], '"3"');
  assert.equal(calls[1].options.headers['idempotency-key'], 'client-restore-idempotency-key-0001');
  await assert.rejects(() => workspace.deleteClient(clientId, 0), TypeError);
  await assert.rejects(() => workspace.deleteClient(clientId, 1, 'short'), TypeError);
  await assert.rejects(() => workspace.restoreClient(clientId, 1, 'short'), TypeError);
});

test('policy file upload validates the exact client, policy association, size, and quarantine response', async () => {
  const policyId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const documentId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const bytes = new TextEncoder().encode('%PDF-1.4 synthetic fixture');
  const file = { name: 'synthetic-policy.pdf', type: 'application/pdf', size: bytes.length, arrayBuffer: async () => bytes.buffer };
  const result = { id: documentId, clientId, propertyId, policyId, claimId: null, documentType: 'policy_source',
    fileName: file.name, mediaType: file.type, byteSize: file.size, classification: 'internal', scanStatus: 'pending',
    status: 'quarantined', visibility: 'internal', version: 1 };
  const calls = [];
  const workspace = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options) => {
    calls.push({ url, options }); return json(201, result);
  } });
  assert.deepEqual(await workspace.uploadPolicyDocument(clientId, file, { policyId, idempotencyKey: 'policy-upload-key-0001' }), result);
  assert.equal(calls[0].url, `/v1/clients/${clientId}/policy-documents/upload`);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers['x-ocs-file-name'], file.name);
  assert.equal(calls[0].options.headers['x-ocs-file-media-type'], file.type);
  assert.equal(calls[0].options.headers['x-ocs-policy-id'], policyId);
  assert.equal(calls[0].options.headers['idempotency-key'], 'policy-upload-key-0001');
  assert.equal(calls[0].options.headers['x-ocs-agency-id'], agencyId);
  assert.deepEqual(new Uint8Array(calls[0].options.body), bytes);
  for (const invalid of [{ ...result, policyId: null }, { ...result, byteSize: result.byteSize + 1 }, { ...result, claimId }, { ...result, status: 'available_internal' }]) {
    const malformed = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(201, invalid) });
    await assert.rejects(() => malformed.uploadPolicyDocument(clientId, file, { policyId, idempotencyKey: 'policy-upload-key-0002' }), /validación segura/);
  }
  await assert.rejects(() => workspace.uploadPolicyDocument(clientId, { ...file, name: '../policy.pdf' }), TypeError);
});

test('claim creation is allowlisted, idempotent, and validates the server response', async () => {
  const holderId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const fields = { clientId, propertyId, policyId: null, policyholderIds: [holderId], lossType: 'water',
    lossDate: '2026-10-20', region: 'FL', assigneeMembershipId: memberId, customValues: { intake_source: 'demo' } };
  const created = { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', ...fields, stage: 'intake', status: 'open',
    version: 1, createdAt: '2026-10-20T10:00:00.000Z' };
  const serverResponse = { ...created }; delete serverResponse.customValues;
  const calls = [];
  const workspace = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options) => {
    calls.push({ url, options }); return json(201, serverResponse);
  } });
  assert.deepEqual(await workspace.createClaim(fields, 'claim-create-key-0001'), serverResponse);
  assert.equal(calls[0].url, '/v1/claims');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.credentials, 'same-origin');
  assert.equal(calls[0].options.headers['x-ocs-agency-id'], agencyId);
  assert.equal(calls[0].options.headers['idempotency-key'], 'claim-create-key-0001');
  assert.deepEqual(JSON.parse(calls[0].options.body), fields);
  await assert.rejects(() => workspace.createClaim({ ...fields, lossDate: '2026-02-30' }, 'claim-create-key-0002'), TypeError);
  await assert.rejects(() => workspace.createClaim({ ...fields, policyholderIds: [holderId, holderId] }, 'claim-create-key-0003'), TypeError);
  await assert.rejects(() => workspace.createClaim({ ...fields, status: 'closed' }, 'claim-create-key-0004'), TypeError);
  const wrongResponse = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(201,
    { ...serverResponse, clientId: '99999999-9999-4999-8999-999999999999' }) });
  await assert.rejects(() => wrongResponse.createClaim(fields, 'claim-create-key-0005'), /creación del claim/);
  const conflict = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(409, { detail: 'private workflow detail' }) });
  await assert.rejects(() => conflict.createClaim(fields, 'claim-create-key-0006'),
    (error) => error.status === 409 && /HTTP 409/.test(error.message) && !error.message.includes('private'));
  const unconfirmedAssignment = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(201,
    { ...serverResponse, assigneeMembershipId: null }) });
  await assert.rejects(() => unconfirmedAssignment.createClaim(fields, 'claim-create-key-0007'), /creación del claim/);
});

test('eligible claim assignees are requested by region and strictly validated', async () => {
  const item = { membershipId: memberId, role: 'adjuster', displayLabel: null };
  const calls = [];
  const workspace = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options) => {
    calls.push({ url, options }); return json(200, { region: 'FL', items: [item], nextCursor: 'next-page' });
  } });
  assert.deepEqual(await workspace.readEligibleClaimAssignees('FL', { limit: 20 }),
    { region: 'FL', items: [item], nextCursor: 'next-page' });
  assert.equal(calls[0].url, '/v1/agency/claim-assignees?region=FL&limit=20');
  assert.equal(calls[0].options.headers['x-ocs-agency-id'], agencyId);
  await assert.rejects(() => workspace.readEligibleClaimAssignees('fl'), TypeError);
  const malformed = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200,
    { region: 'TX', items: [item], nextCursor: null }) });
  await assert.rejects(() => malformed.readEligibleClaimAssignees('FL'), /responsables elegibles/);
});

test('claim custom fields are loaded as bounded, role-aware definitions', async () => {
  const definition = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', entityType: 'claim', fieldKey: 'loss_cause',
    label: 'Causa de pérdida', fieldType: 'select', options: ['Tormenta', 'Fuga'], required: true,
    canEdit: true, sortOrder: 10, status: 'active', version: 2 };
  const calls = [];
  const workspace = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options) => {
    calls.push({ url, options }); return json(200, { items: [definition], nextCursor: null });
  } });
  assert.deepEqual(await workspace.readCustomFields('claim'), [definition]);
  assert.equal(calls[0].url, '/v1/agency/custom-fields?entityType=claim&status=active&limit=100');
  assert.equal(calls[0].options.headers['x-ocs-agency-id'], agencyId);
  await assert.rejects(() => workspace.readCustomFields('workflow'), TypeError);
  const malformed = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200,
    { items: [{ ...definition, options: 'not-an-array' }], nextCursor: null }) });
  await assert.rejects(() => malformed.readCustomFields(), /campos configurables/);
});

test('authenticated custom field administration lists complete definitions and uses idempotent versioned CRUD', async () => {
  const id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const definition = { id, entityType: 'client', fieldKey: 'contact_source', label: 'Contact source', fieldType: 'select', options: ['Referral', 'Website'],
    required: false, classification: 'internal', readRoles: ['adjuster', 'assistant'], writeRoles: ['adjuster'], canEdit: true,
    sortOrder: 20, status: 'active', version: 2, createdAt: '2026-10-20T10:00:00.000Z', updatedAt: '2026-10-21T11:00:00.000Z' };
  const calls = [];
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options = {}) => {
    calls.push({ url, options });
    if (url.startsWith(`/v1/agency/custom-fields/${id}?`)) return json(200, definition);
    if (options.method === 'POST') return json(201, { ...definition, version: 1 });
    if (options.method === 'PATCH') return json(200, { ...definition, label: 'Updated source', version: 3, updatedAt: '2026-10-22T11:00:00.000Z' });
    return json(200, { items: [definition], nextCursor: 'next-fields' });
  } });
  const page = await client.listCustomFields('client', { status: 'active', q: ' Contact ', limit: 10 });
  assert.equal(page.items[0].classification, 'internal');
  assert.deepEqual(page.items[0].readRoles, ['adjuster', 'assistant']);
  assert.equal(page.nextCursor, 'next-fields');
  assert.equal(calls[0].url, '/v1/agency/custom-fields?entityType=client&status=active&limit=10&q=Contact');
  const detail = await client.getCustomField(id, 'client');
  assert.equal(detail.id, id);
  assert.deepEqual(detail.readRoles, ['adjuster', 'assistant']);
  assert.equal(calls[1].url, `/v1/agency/custom-fields/${id}?entityType=client&status=active`);
  await assert.rejects(() => client.getCustomField(id, 'client', 'archived'), /validación del cliente/);
  assert.equal(calls[2].url, `/v1/agency/custom-fields/${id}?entityType=client&status=archived`);
  const created = await client.createCustomField({ entityType: 'client', fieldKey: 'contact_source', label: 'Contact source', fieldType: 'select',
    options: ['Referral', 'Website'], required: false, classification: 'internal', readRoles: ['adjuster', 'assistant'], writeRoles: ['adjuster'], sortOrder: 20 }, 'custom-create-idempotency-001');
  assert.equal(created.id, id);
  assert.equal(calls[3].url, '/v1/agency/custom-fields');
  assert.equal(calls[3].options.method, 'POST');
  assert.equal(calls[3].options.headers['idempotency-key'], 'custom-create-idempotency-001');
  assert.deepEqual(JSON.parse(calls[3].options.body).readRoles, ['adjuster', 'assistant']);
  const updated = await client.updateCustomField(id, 'client', 2, { label: 'Updated source', status: 'archived' }, 'custom-update-idempotency-001');
  assert.equal(updated.version, 3);
  assert.equal(calls[4].options.method, 'PATCH');
  assert.equal(calls[4].options.headers['if-match'], '"2"');
  assert.equal(calls[4].options.headers['content-type'], 'application/merge-patch+json');
  assert.equal(calls[4].options.headers['idempotency-key'], 'custom-update-idempotency-001');
  assert.ok(calls.every(({ options }) => options.credentials === 'same-origin' && options.cache === 'no-store'
    && options.redirect === 'error' && options.headers['x-ocs-agency-id'] === agencyId));
  await assert.rejects(() => client.listCustomFields('client', { status: 'deleted' }), TypeError);
  await assert.rejects(() => client.createCustomField({ entityType: 'client', fieldKey: 'bad key', label: 'Bad', fieldType: 'text' }, 'custom-create-idempotency-002'), TypeError);
  await assert.rejects(() => client.createCustomField({ entityType: 'client', fieldKey: 'bad_scope', label: 'Bad scope', fieldType: 'text', options: [], readRoles: ['adjuster'], writeRoles: ['accounting'] }, 'custom-create-idempotency-003'), TypeError);
  await assert.rejects(() => client.createCustomField({ entityType: 'client', fieldKey: 'bad_select', label: 'Bad select', fieldType: 'select', options: [] }, 'custom-create-idempotency-004'), TypeError);
  await assert.rejects(() => client.updateCustomField(id, 'client', 0, { label: 'Invalid' }, 'custom-update-idempotency-002'), TypeError);
  const malformed = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200, { items: [{ ...definition, classification: 'public' }], nextCursor: null }) });
  await assert.rejects(() => malformed.listCustomFields('client'), /campos configurables/);
});

test('authenticated role permissions are tenant-scoped, versioned, and support audited history restore', async () => {
  const capabilities = ['clients.read', 'claims.read'];
  const item = (role, version = 2, values = capabilities) => ({ role, capabilities: values, version, updatedAt: '2026-10-28T10:00:00.000Z' });
  const calls = [];
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options = {}) => {
    calls.push({ url, options });
    if (options.method === 'PATCH') return json(200, item('assistant', 3, ['clients.read', 'claims.read', 'tasks.read']));
    if (options.method === 'POST') return json(200, { restoredFromVersion: 1, policy: item('assistant', 4, ['clients.read']) });
    if (url.includes('/history?')) return json(200, { role: 'assistant', items: [item('assistant', 1, ['clients.read'])], nextCursor: 'prior-history' });
    return json(200, { items: [item('accounting'), item('adjuster'), item('assistant')] });
  } });
  const page = await client.readRoleCapabilities();
  assert.deepEqual(page.items.map(({ role }) => role), ['accounting', 'adjuster', 'assistant']);
  assert.equal(calls[0].url, '/v1/agency/role-capabilities');
  const updated = await client.updateRoleCapabilities('assistant', 2, ['tasks.read', 'claims.read'], 'role-update-idempotency-001');
  assert.equal(updated.version, 3);
  assert.equal(calls[1].url, '/v1/agency/role-capabilities/assistant');
  assert.equal(calls[1].options.method, 'PATCH');
  assert.equal(calls[1].options.headers['if-match'], '"2"');
  assert.equal(calls[1].options.headers['idempotency-key'], 'role-update-idempotency-001');
  assert.deepEqual(JSON.parse(calls[1].options.body), { capabilities: ['tasks.read', 'claims.read'] });
  const history = await client.readRoleCapabilityHistory('assistant', { limit: 10 });
  assert.equal(calls[2].url, '/v1/agency/role-capabilities/assistant/history?limit=10');
  assert.equal(history.items[0].version, 1);
  assert.equal(history.nextCursor, 'prior-history');
  const restored = await client.restoreRoleCapabilityHistory('assistant', 1, 3, 'role-restore-idempotency-001');
  assert.equal(restored.restoredFromVersion, 1);
  assert.equal(restored.policy.version, 4);
  assert.equal(calls[3].options.method, 'POST');
  assert.equal(calls[3].options.headers['if-match'], '"3"');
  assert.deepEqual(JSON.parse(calls[3].options.body), { confirmed: true });
  assert.ok(calls.every(({ options }) => options.credentials === 'same-origin' && options.cache === 'no-store'
    && options.redirect === 'error' && options.headers['x-ocs-agency-id'] === agencyId));
  await assert.rejects(() => client.updateRoleCapabilities('agency_admin', 1, capabilities), TypeError);
  await assert.rejects(() => client.updateRoleCapabilities('assistant', 1, ['not.configurable']), TypeError);
  await assert.rejects(() => client.updateRoleCapabilities('assistant', 1, ['claims.read', 'claims.read']), TypeError);
  await assert.rejects(() => client.readRoleCapabilityHistory('invalid'), TypeError);
  await assert.rejects(() => client.restoreRoleCapabilityHistory('assistant', 0, 3), TypeError);
  assert.ok(CONFIGURABLE_ROLE_CAPABILITIES.includes('tasks.read'));
  const malformed = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200, { items: [item('assistant'), item('assistant'), item('accounting')] }) });
  await assert.rejects(() => malformed.readRoleCapabilities(), /políticas de roles/);
});

test('authenticated access policies are tenant-scoped, validated, versioned and support audited history restore', async () => {
  const policy = (role, version = 2, overrides = {}) => ({ role, clientScope: 'assigned_or_created', claimScope: 'assigned_or_created',
    taskScope: 'assigned_or_created', clientContactVisibility: 'visible', mortgageVisibility: 'visible', documentAccess: 'standard_only',
    noteAccess: 'standard_only', version, updatedAt: '2026-10-28T10:00:00.000Z', ...overrides });
  const calls = [];
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options = {}) => {
    calls.push({ url, options });
    if (options.method === 'PATCH') return json(200, policy('assistant', 3, { claimScope: 'agency_wide' }));
    if (options.method === 'POST') return json(200, { restoredFromVersion: 1, policy: policy('assistant', 4, { mortgageVisibility: 'hidden' }) });
    if (url.includes('/history?')) return json(200, { role: 'assistant', items: [policy('assistant', 1)], nextCursor: 'previous-access-policy' });
    return json(200, { items: [policy('assistant'), policy('adjuster')] });
  } });
  const page = await client.readAccessPolicies();
  assert.deepEqual(page.items.map(({ role }) => role), ['assistant', 'adjuster']);
  assert.equal(calls[0].url, '/v1/agency/access-policies');
  const updated = await client.updateAccessPolicy('assistant', 2, { claimScope: 'agency_wide' }, 'access-policy-update-key-0001');
  assert.equal(updated.version, 3);
  assert.equal(calls[1].url, '/v1/agency/access-policies/assistant');
  assert.equal(calls[1].options.headers['if-match'], '"2"');
  assert.equal(calls[1].options.headers['idempotency-key'], 'access-policy-update-key-0001');
  assert.deepEqual(JSON.parse(calls[1].options.body), { claimScope: 'agency_wide' });
  const history = await client.readAccessPolicyHistory('assistant', { limit: 10 });
  assert.equal(calls[2].url, '/v1/agency/access-policies/assistant/history?limit=10');
  assert.equal(history.items[0].version, 1); assert.equal(history.nextCursor, 'previous-access-policy');
  const restored = await client.restoreAccessPolicyHistory('assistant', 1, 3, 'access-policy-restore-key-0001');
  assert.equal(restored.policy.version, 4); assert.equal(restored.restoredFromVersion, 1);
  assert.equal(calls[3].options.method, 'POST'); assert.deepEqual(JSON.parse(calls[3].options.body), { confirmed: true });
  assert.ok(calls.every(({ options }) => options.credentials === 'same-origin' && options.cache === 'no-store'
    && options.redirect === 'error' && options.headers['x-ocs-agency-id'] === agencyId));
  await assert.rejects(() => client.updateAccessPolicy('agency_admin', 1, { clientScope: 'agency_wide' }), TypeError);
  await assert.rejects(() => client.updateAccessPolicy('assistant', 1, { mortgageVisibility: 'all' }), TypeError);
  await assert.rejects(() => client.updateAccessPolicy('assistant', 1, { unsupported: true }), TypeError);
  await assert.rejects(() => client.readAccessPolicyHistory('accounting'), TypeError);
  await assert.rejects(() => client.restoreAccessPolicyHistory('assistant', 0, 3), TypeError);
  const malformed = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200, { items: [policy('assistant'), policy('assistant')] }) });
  await assert.rejects(() => malformed.readAccessPolicies(), /políticas de alcance/);
});

test('authenticated agency branding reads and updates the verified tenant with versioned minimal-profile writes', async () => {
  const profile = { legalName: 'Synthetic Agency LLC', contactEmail: 'office@synthetic.example.invalid', contactPhone: '+1 407 555 0110',
    city: 'Orlando', website: 'https://synthetic.example.invalid/', licensedStates: ['FL', 'GA'], brandColor: '#2857C5' };
  const agency = (version = 3, values = profile) => ({ id: agencyId, displayName: 'Synthetic Agency', status: 'active', timeZone: 'America/New_York', settingsVersion: version, companyProfile: values });
  const calls = [];
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options = {}) => {
    calls.push({ url, options });
    if (options.method === 'PATCH') return json(200, agency(4, { ...profile, brandColor: '#3867D6' }));
    return json(200, agency());
  } });
  assert.deepEqual(await client.readAgencyProfile(), agency());
  assert.equal(calls[0].url, '/v1/agency');
  const updated = await client.updateAgencyProfile(3, { brandColor: '#3867D6' }, 'agency-profile-update-key-001');
  assert.equal(updated.settingsVersion, 4); assert.equal(updated.companyProfile.brandColor, '#3867D6');
  assert.equal(calls[1].url, '/v1/agency/company-profile'); assert.equal(calls[1].options.method, 'PATCH');
  assert.equal(calls[1].options.headers['if-match'], '"3"'); assert.equal(calls[1].options.headers['idempotency-key'], 'agency-profile-update-key-001');
  assert.deepEqual(JSON.parse(calls[1].options.body), { brandColor: '#3867D6' });
  assert.ok(calls.every(({ options }) => options.credentials === 'same-origin' && options.cache === 'no-store'
    && options.redirect === 'error' && options.headers['x-ocs-agency-id'] === agencyId));
  await assert.rejects(() => client.updateAgencyProfile(3, { brandColor: 'red' }, 'agency-profile-update-key-002'), TypeError);
  await assert.rejects(() => client.updateAgencyProfile(3, { website: 'javascript:alert(1)' }, 'agency-profile-update-key-003'), TypeError);
  await assert.rejects(() => client.updateAgencyProfile(3, { licensedStates: ['FL', 'FL'] }, 'agency-profile-update-key-004'), TypeError);
  const malformed = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200, { ...agency(), companyProfile: { ...profile, contactPhone: 'not a phone' } }) });
  await assert.rejects(() => malformed.readAgencyProfile(), /perfil de agencia/);
  const otherTenant = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200, { ...agency(), id: '99999999-9999-4999-8999-999999999999' }) });
  await assert.rejects(() => otherTenant.readAgencyProfile(), /perfil de agencia/);
});

test('agency closure assessment is validated as tenant-bound count-only read data',async()=>{
  const fields=['activeMemberships','suspendedMemberships','activeClients','openClaims','activeTasks','documents','pendingApprovals','activeRetentionHolds','activePolicyJobs','activeExportJobs','openPortalRequests','openMitigationRequests','pendingImports','openFinanceAnnotations','openSupportAccessGrants','auditEvents','membershipHistory','relationshipHistory','configurationHistory'];
  const assessment={agencyId,assessedAt:'2026-11-02T12:00:00.000Z',closureAllowed:false,transitionAvailable:false,externalServices:false,counts:Object.fromEntries(fields.map((field,index)=>[field,index])),manualReviewRequired:['identity_bindings','encrypted_delivery_outbox','external_service_accounts']};
  let request;
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{request={url,options};return json(200,assessment)}});
  const result=await client.readAgencyClosureAssessment();assert.equal(result.closureAllowed,false);assert.equal(result.counts.openClaims,3);assert.equal(request.url,'/v1/agency/closure-assessment');
  assert.equal(request.options.credentials,'same-origin');assert.equal(request.options.cache,'no-store');assert.equal(request.options.headers['x-ocs-agency-id'],agencyId);
  const malformed=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{...assessment,closureAllowed:true})});await assert.rejects(()=>malformed.readAgencyClosureAssessment(),/evaluación de cierre/);
  const foreign=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{...assessment,agencyId:'99999999-9999-4999-8999-999999999999'})});await assert.rejects(()=>foreign.readAgencyClosureAssessment(),/evaluación de cierre/);
});

test('cursor pagination is encoded and detail reads validate the requested claim identity', async () => {
  const urls = [];
  const detail = { id: claimId, clientId, clientName: 'Synthetic Demo Person', propertyLinked: true, lossType: 'water',
    lossDate: '2026-10-20', region: 'FL', stage: 'intake', status: 'open', version: 1 };
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url) => {
    urls.push(url);
    return url.includes('?') ? json(200, { items: [], nextCursor: null }) : json(200, detail);
  } });
  await client.list({ cursor: 'cursor + value' });
  assert.equal(urls[0], '/v1/claims?limit=25&sort=updated_desc&cursor=cursor+%2B+value');
  assert.deepEqual(await client.read(claimId), detail);
  assert.deepEqual(await client.read(claimId, clientId), detail);
  assert.equal(urls[1], `/v1/claims/${claimId}/summary`);
  assert.equal(urls[2], `/v1/claims/${claimId}/summary`);
  await assert.rejects(() => client.read(claimId, '99999999-9999-4999-8999-999999999999'), /resumen del claim/);
  await assert.rejects(() => client.read('not-a-uuid'), TypeError);
});

test('search and status filters are sent to the server with cursor pagination', async () => {
  const urls = [];
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url) => {
    urls.push(url);
    return json(200, { items: [], nextCursor: null });
  } });
  await client.list({ q: ' Synthetic Person ', status: 'open', sort:'loss_date_asc', cursor: 'cursor/2' });
  assert.equal(urls[0], '/v1/claims?limit=25&status=open&q=Synthetic+Person&sort=loss_date_asc&cursor=cursor%2F2');
  await assert.rejects(() => client.list({ status: 'deleted' }), TypeError);
  await assert.rejects(() => client.list({ q: 'x'.repeat(101) }), TypeError);
  await assert.rejects(() => client.list({ sort: 'untrusted SQL' }), TypeError);
});

test('claim workflow, activity, eligible assignees and versioned mutations use scoped API requests',async()=>{
  const calls=[];const workflow={id:claimId,workflowId:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',workflowVersion:1,stage:'intake',status:'open',version:3,transitions:[{key:'review',from:'intake',to:'review',ready:true,missingDocumentTypes:[]}]};
  const activity={claimId,items:[{id:'ffffffff-ffff-4fff-8fff-ffffffffffff',eventType:'claim.transitioned',objectType:'claim',objectId:claimId,result:'success',occurredAt:'2026-10-23T12:00:00.000Z'}],nextCursor:null};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{calls.push({url,options});if(url.endsWith('/workflow'))return json(200,workflow);if(url.includes('/activity?'))return json(200,activity);if(url.includes('/assignees?'))return json(200,{claimId,assigneeMembershipId:memberId,items:[{membershipId:memberId,role:'adjuster',displayLabel:null}],nextCursor:null});if(url.endsWith('/assignments'))return json(200,{id:claimId,assigneeMembershipId:memberId,stage:'intake',status:'open',version:4});return json(200,{id:claimId,stage:'review',status:'open',version:5})}});
  assert.deepEqual(await client.readWorkflow(claimId),workflow);assert.deepEqual(await client.readActivity(claimId),activity);assert.deepEqual(await client.readAssignees(claimId),{assigneeMembershipId:memberId,items:[{membershipId:memberId,role:'adjuster',displayLabel:null}],nextCursor:null});
  const wrongClaimActivity=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{...activity,claimId:'99999999-9999-4999-8999-999999999999'})});await assert.rejects(()=>wrongClaimActivity.readActivity(claimId),/no pertenece al claim solicitado/);
  await client.assign(claimId,3,memberId,'assignment-idempotency-0001');await client.transition(claimId,4,'review','transition-idempotency-0001');
  assert.equal(calls[3].options.headers['if-match'],'"3"');assert.equal(calls[3].options.headers['idempotency-key'],'assignment-idempotency-0001');assert.equal(calls[4].options.headers['if-match'],'"4"');assert.equal(calls[4].options.headers['idempotency-key'],'transition-idempotency-0001');assert.equal(calls.every(call=>call.options.headers?.['x-ocs-agency-id']===agencyId),true);
  await assert.rejects(()=>client.readWorkflow('invalid'),TypeError);await assert.rejects(()=>client.assign(claimId,0,memberId,'invalid-key'),TypeError);
});

test('document activity is filtered by one validated claim document and cursor scope',async()=>{
  const documentId='abababab-abab-4bab-8bab-abababababab';const urls=[];const page={claimId,items:[{id:'ffffffff-ffff-4fff-8fff-ffffffffffff',eventType:'document.metadata_registered',objectType:'document',objectId:documentId,result:'success',occurredAt:'2026-10-23T12:00:00.000Z',documentVersion:2}],nextCursor:null};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async url=>{urls.push(url);return json(200,page)}});
  assert.deepEqual(await client.readActivity(claimId,'cursor/one',{documentId}),page);
  assert.equal(urls[0],`/v1/claims/${claimId}/activity?limit=25&cursor=cursor%2Fone&documentId=${documentId}`);
  await assert.rejects(()=>client.readActivity(claimId,null,{documentId:'invalid'}),TypeError);
  const malformed=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{...page,items:[{...page.items[0],documentVersion:0}]})});
  await assert.rejects(()=>malformed.readActivity(claimId,null,{documentId}),/validación/);
});

test('relationship history is claim-scoped, paginated and strictly validated without message content',async()=>{
  const calls=[];const item={id:'42',relationType:'email_claim_match',sourceKey:'email-demo-synthetic-01',previousPolicyId:null,nextPolicyId:null,changeKind:'associated',changedAt:'2026-10-26T12:00:00.000Z'};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{calls.push({url,options});return json(200,{claimId,items:[item],nextCursor:'next-page'})}});
  assert.deepEqual(await client.readRelationshipHistory(claimId),{claimId,items:[item],nextCursor:'next-page'});
  assert.equal(calls[0].url,`/v1/claims/${claimId}/relationship-history?limit=25`);assert.equal(calls[0].options.headers['x-ocs-agency-id'],agencyId);
  await client.readRelationshipHistory(claimId,'cursor + one');assert.match(calls[1].url,/cursor=cursor\+%2B\+one/);
  for(const invalid of [{...item,sourceKey:'email@example.invalid'},{...item,changeKind:'sent'},{...item,extra:'message body'},{...item,id:'-1'}]){
    const malformed=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{claimId,items:[invalid],nextCursor:null})});await assert.rejects(()=>malformed.readRelationshipHistory(claimId),/validación/);
  }
  const crossClaim=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{claimId:'99999999-9999-4999-8999-999999999999',items:[],nextCursor:null})});await assert.rejects(()=>crossClaim.readRelationshipHistory(claimId),/no pertenece al claim solicitado/);
  await assert.rejects(()=>client.readRelationshipHistory('invalid'),TypeError);await assert.rejects(()=>client.readRelationshipHistory(claimId,'x'.repeat(501)),TypeError);
});

test('policy relationship history validates both policy IDs and only accepts distinct linked states',async()=>{
  const priorPolicy='41111111-1111-4111-8111-111111111111';const nextPolicy='42222222-2222-4222-8222-222222222222';
  const item={id:'43',relationType:'claim_policy',sourceKey:nextPolicy,previousPolicyId:priorPolicy,nextPolicyId:nextPolicy,changeKind:'reassigned',changedAt:'2026-10-26T12:00:00.000Z'};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{claimId,items:[item],nextCursor:null})});
  assert.deepEqual(await client.readRelationshipHistory(claimId),{claimId,items:[item],nextCursor:null});
  for(const invalid of [{...item,nextPolicyId:'invalid'},{...item,previousPolicyId:nextPolicy},{...item,sourceKey:priorPolicy},{...item,nextPolicyId:null,changeKind:'reassigned'}]){
    const malformed=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{claimId,items:[invalid],nextCursor:null})});await assert.rejects(()=>malformed.readRelationshipHistory(claimId),/validación/);
  }
});

test('relationship restoration requires the current claim version and accepts only a local re-projection',async()=>{
  const calls=[];const historyId='42',idempotencyKey='relationship-restore-idempotency-01';const response={historyId,claimId,relationType:'claim_policyholder',sourceKey:clientId,previousPolicyId:null,nextPolicyId:null,restored:true,claimVersion:13,externalServices:false};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});return json(200,response)}});
  assert.deepEqual(await client.restoreRelationship(claimId,historyId,12,idempotencyKey),response);assert.equal(calls[0].url,`/v1/claims/${claimId}/relationship-history/${historyId}/restore`);assert.equal(calls[0].options.method,'POST');assert.equal(calls[0].options.headers['if-match'],'"12"');assert.equal(calls[0].options.headers['idempotency-key'],idempotencyKey);assert.deepEqual(JSON.parse(calls[0].options.body),{confirmed:true});assert.equal(calls[0].options.headers['x-ocs-agency-id'],agencyId);
  await assert.rejects(()=>client.restoreRelationship('invalid',historyId,12),TypeError);await assert.rejects(()=>client.restoreRelationship(claimId,'0',12),TypeError);await assert.rejects(()=>client.restoreRelationship(claimId,historyId,0),TypeError);await assert.rejects(()=>client.restoreRelationship(claimId,historyId,12,'short'),TypeError);
  const malformed=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{...response,externalServices:true})});await assert.rejects(()=>malformed.restoreRelationship(claimId,historyId,12),/validación/);
});

test('policy relationship restoration response keeps its before and after IDs',async()=>{
  const previousPolicyId='41111111-1111-4111-8111-111111111111';const nextPolicyId='42222222-2222-4222-8222-222222222222';const response={historyId:'44',claimId,relationType:'claim_policy',sourceKey:nextPolicyId,previousPolicyId,nextPolicyId,restored:true,claimVersion:14,externalServices:false};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,response)});assert.deepEqual(await client.restoreRelationship(claimId,'44',13),response);
  const malformed=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{...response,previousPolicyId:nextPolicyId})});await assert.rejects(()=>malformed.restoreRelationship(claimId,'44',13),/validación/);
});

test('claim mutation responses reject stale or mismatched versions and identities',async()=>{
  for(const response of [{id:claimId,assigneeMembershipId:memberId,stage:'intake',status:'open',version:3},{id:clientId,stage:'review',status:'open',version:4}]){
    const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,response)});
    await assert.rejects(()=>client.assign(claimId,3,memberId,'assignment-idempotency-0002'),/no pasó la validación/);
  }
});

test('claim task list, assignee choices, create and status update stay claim-scoped and versioned',async()=>{
  const task={id:'abababab-abab-4bab-8bab-abababababab',claimId,clientId:null,title:'Synthetic follow up',assigneeMembershipId:memberId,dueAt:null,priority:'high',status:'open',checklistRequired:false,version:1};const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{calls.push({url,options});if(url.includes('/assignees'))return json(200,{claimId,clientId:null,region:'FL',items:[{membershipId:memberId,role:'adjuster',displayLabel:null}],nextCursor:null});if(url==='/v1/tasks'&&options.method==='POST')return json(201,task);if(url.endsWith(`/${task.id}`))return json(200,{...task,status:'in_progress',version:2});return json(200,{items:[task],nextCursor:null})}});
  assert.deepEqual(await client.readTasks(claimId,{status:'open',q:' follow up '}),{items:[task],nextCursor:null});assert.deepEqual(await client.readTaskAssignees(claimId),{items:[{membershipId:memberId,role:'adjuster',displayLabel:null}],nextCursor:null});
  assert.deepEqual(await client.createTask(claimId,{title:'Synthetic follow up',assigneeMembershipId:memberId,dueAt:null,priority:'high',checklistRequired:false},'task-create-idempotency-001'),task);
  assert.deepEqual(await client.updateTask(claimId,task.id,1,{status:'in_progress'},'task-update-idempotency-001'),{...task,status:'in_progress',version:2});
  assert.match(calls[0].url,/claimId=.*status=open&q=follow\+up/);assert.equal(calls[2].options.headers['x-ocs-agency-id'],agencyId);assert.equal(calls[2].options.headers['idempotency-key'],'task-create-idempotency-001');assert.equal(calls[3].options.headers['if-match'],'"1"');assert.equal(calls[3].options.headers['idempotency-key'],'task-update-idempotency-001');
  await assert.rejects(()=>client.readTasks(claimId,{status:'invalid'}),TypeError);await assert.rejects(()=>client.createTask(claimId,{title:'missing assignee',dueAt:null,priority:'normal',checklistRequired:false}),TypeError);
});

test('authenticated task inbox lists agency-visible tasks with filters and supports scoped task detail and editable fields',async()=>{
  const taskId='abababab-abab-4bab-8bab-abababababab';const task={id:taskId,claimId,clientId:null,title:'Synthetic follow up',assigneeMembershipId:memberId,dueAt:null,priority:'high',status:'open',checklistRequired:false,version:1};const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{calls.push({url,options});if(options.method==='PATCH')return json(200,{...task,...JSON.parse(options.body),version:2});if(url===`/v1/tasks/${taskId}`)return json(200,task);return json(200,{items:[task],nextCursor:'task-next-page'})}});
  assert.deepEqual(await client.readTasks(null,{q:'follow up',status:'open',sort:'title_asc',limit:15}),{items:[task],nextCursor:'task-next-page'});
  assert.match(calls[0].url,/\/v1\/tasks\?limit=15&status=open&q=follow\+up&sort=title_asc/);
  assert.deepEqual(await client.readTask(taskId),task);
  const updated=await client.updateTask(claimId,taskId,1,{title:'Updated synthetic task',priority:'urgent',dueAt:'2026-10-30T15:00:00.000Z',checklistRequired:true},'task-edit-idempotency-0001');
  assert.deepEqual(updated,{...task,title:'Updated synthetic task',priority:'urgent',dueAt:'2026-10-30T15:00:00.000Z',checklistRequired:true,version:2});
  assert.equal(calls[2].options.headers['if-match'],'"1"');
  assert.equal(calls[2].options.headers['idempotency-key'],'task-edit-idempotency-0001');
  assert.equal(calls.every((call)=>call.options.headers['x-ocs-agency-id']===agencyId),true);
  await assert.rejects(()=>client.readTasks(null,{sort:'raw_sql'}),TypeError);
  await assert.rejects(()=>client.updateTask(claimId,taskId,1,{title:22},'task-edit-idempotency-0002'),TypeError);
});

test('authenticated agency document list is filtered, cursor paginated, and validates metadata projections',async()=>{
  const documentId='abababab-abab-4bab-8bab-abababababab';const item={id:documentId,claimId,claimReference:'OCS-DEMO-001',clientId,clientReference:'CLIENT-DEMO-01',documentType:'policy_declaration',fileName:'synthetic-policy.pdf',mediaType:'application/pdf',byteSize:1200,classification:'internal',scanStatus:'clean',status:'available_internal',visibility:'internal',templateSource:null,version:2,visibilityRevision:1,createdAt:'2026-10-29T12:00:00.000Z',updatedAt:'2026-10-29T12:30:00.000Z'};const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{calls.push({url,options});return json(200,{items:[item],nextCursor:'documents-next-page'})}});
  const page=await client.readDocuments({clientId,q:'synthetic policy',status:'available_internal',classification:'internal',limit:15});
  assert.deepEqual(page,{items:[item],nextCursor:'documents-next-page'});
  assert.match(calls[0].url,/\/v1\/documents\?limit=15&clientId=.*&status=available_internal&classification=internal&q=synthetic\+policy/);
  assert.equal(calls[0].options.credentials,'same-origin');assert.equal(calls[0].options.headers['x-ocs-agency-id'],agencyId);
  await assert.rejects(()=>client.readDocuments({status:'invalid'}),TypeError);
  const malformed=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{items:[{...item,visibility:'external'}],nextCursor:null})});
  await assert.rejects(()=>malformed.readDocuments(),/validación del cliente/);
});

test('claim documents upload only supported content into quarantine and edits bind both content and visibility revisions',async()=>{
  const documentId='abababab-abab-4bab-8bab-abababababab';const base={id:documentId,claimId,documentType:'estimate',fileName:'synthetic-estimate.pdf',mediaType:'application/pdf',byteSize:5,classification:'internal',scanStatus:'not_uploaded',status:'metadata_only',visibility:'internal',version:1,visibilityRevision:1};const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{calls.push({url,options});if(options.method==='PATCH')return json(200,{...base,...JSON.parse(options.body),version:3});if(options.method==='POST'&&url.endsWith('/content'))return json(201,{...base,scanStatus:'pending',status:'quarantined',version:2});return json(201,base)}});
  const created=await client.createClaimDocument(claimId,{fileName:base.fileName,mediaType:base.mediaType,documentType:base.documentType,byteSize:5},'claim-document-create-001');
  const file={name:base.fileName,type:base.mediaType,size:5,arrayBuffer:async()=>new Uint8Array([37,80,68,70,45]).buffer};
  const uploaded=await client.uploadClaimDocumentContent(claimId,created.id,file,'claim-document-content-001');
  assert.equal(uploaded.status,'quarantined');assert.equal(uploaded.scanStatus,'pending');
  const edited=await client.updateClaimDocument(claimId,uploaded,{fileName:'synthetic-estimate-renamed.pdf'},'claim-document-update-001');
  assert.equal(edited.version,3);assert.equal(calls[1].options.headers['x-ocs-file-media-type'],'application/pdf');
  assert.equal(calls[1].options.headers['idempotency-key'],'claim-document-content-001');assert.equal(calls[2].options.headers['if-match'],'"2-1"');
  await assert.rejects(()=>client.uploadClaimDocumentContent(claimId,documentId,{...file,type:'text/plain'},'claim-document-invalid-001'),TypeError);
  await assert.rejects(()=>client.updateClaimDocument(claimId,uploaded,{status:'quarantined'},'claim-document-invalid-002'),TypeError);
});

test('claim document content upload forwards AbortSignal to the request',async()=>{
  const documentId='abababab-abab-4bab-8bab-abababababab';const base={id:documentId,claimId,documentType:'estimate',fileName:'synthetic-estimate.pdf',mediaType:'application/pdf',byteSize:5,classification:'internal',scanStatus:'pending',status:'quarantined',visibility:'internal',version:2,visibilityRevision:1};const controller=new AbortController();let requestOptions;
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(_url,options={})=>{requestOptions=options;return json(201,base)}});
  const file={name:base.fileName,type:base.mediaType,size:5,arrayBuffer:async()=>new Uint8Array([37,80,68,70,45]).buffer};
  await client.uploadClaimDocumentContent(claimId,documentId,file,'claim-document-content-signal-001',controller.signal);
  assert.equal(requestOptions.signal,controller.signal);
  await assert.rejects(()=>client.uploadClaimDocumentContent(claimId,documentId,file,'claim-document-content-signal-002',{}),TypeError);
});

test('claim document content request rejects when its active AbortSignal is cancelled',async()=>{
  const documentId='abababab-abab-4bab-8bab-abababababab';const controller=new AbortController();let markStarted;const started=new Promise(resolve=>{markStarted=resolve});
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:(_url,options={})=>new Promise((_resolve,reject)=>{const abort=()=>{const error=new Error('Request aborted');error.name='AbortError';reject(error)};if(options.signal?.aborted)abort();else options.signal?.addEventListener('abort',abort,{once:true});markStarted()})});
  const file={name:'synthetic-estimate.pdf',type:'application/pdf',size:5,arrayBuffer:async()=>new Uint8Array([37,80,68,70,45]).buffer};
  const request=client.uploadClaimDocumentContent(claimId,documentId,file,'claim-document-content-abort-001',controller.signal);
  await started;controller.abort();await assert.rejects(request,{name:'AbortError'});
});

test('claim document download is fail-closed until internal clean state and verifies response type and size',async()=>{
  const document={id:'abababab-abab-4bab-8bab-abababababab',claimId,documentType:'estimate',fileName:'synthetic-estimate.pdf',mediaType:'application/pdf',byteSize:5,classification:'internal',scanStatus:'clean',status:'available_internal',visibility:'internal',version:2,visibilityRevision:1};const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{calls.push({url,options});return{ok:true,status:200,headers:{get:name=>name==='content-type'?'application/pdf':null},blob:async()=>new Blob([new Uint8Array([37,80,68,70,45])],{type:'application/pdf'})}}});
  const controller=new AbortController();const blob=await client.downloadClaimDocument(claimId,document,{signal:controller.signal});assert.equal(blob.size,5);assert.equal(calls[0].options.credentials,'same-origin');assert.equal(calls[0].options.headers['x-ocs-agency-id'],agencyId);assert.equal(calls[0].options.signal,controller.signal);
  await assert.rejects(()=>client.downloadClaimDocument(claimId,{...document,scanStatus:'pending',status:'quarantined'}),TypeError);
});

test('claim document download forwards cancellation to the pending content request',async()=>{
  const document={id:'abababab-abab-4bab-8bab-abababababab',claimId,documentType:'estimate',fileName:'synthetic-estimate.pdf',mediaType:'application/pdf',byteSize:5,classification:'internal',scanStatus:'clean',status:'available_internal',visibility:'internal',version:2,visibilityRevision:1};
  const controller=new AbortController();let markStarted;const started=new Promise(resolve=>{markStarted=resolve});
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:(_url,options={})=>new Promise((_resolve,reject)=>{const abort=()=>{const error=new Error('Request aborted');error.name='AbortError';reject(error)};if(options.signal?.aborted)abort();else options.signal?.addEventListener('abort',abort,{once:true});markStarted()})});
  const pending=client.downloadClaimDocument(claimId,document,{signal:controller.signal});await started;controller.abort();await assert.rejects(pending,{name:'AbortError'});
});

test('claim document publication requires explicit confirmation and the visibility revision',async()=>{
  const policyholderId='cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';const document={id:'abababab-abab-4bab-8bab-abababababab',claimId,documentType:'estimate',fileName:'synthetic-estimate.pdf',mediaType:'application/pdf',byteSize:5,classification:'customer_shareable',scanStatus:'clean',status:'available_internal',visibility:'internal',policyholderId:null,templateSource:null,version:2,visibilityRevision:4,createdAt:'2026-10-20T12:00:00.000Z',updatedAt:'2026-10-21T12:00:00.000Z'};const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{calls.push({url,options});return json(200,{documentId:document.id,visibility:'customer',policyholderId,visibilityRevision:5,updatedAt:'2026-10-29T13:00:00.000Z'})}});
  const result=await client.setClaimDocumentPublication(claimId,document,{visibility:'customer',policyholderId,confirmed:true},'claim-document-publish-001');
  assert.equal(result.visibilityRevision,5);assert.equal(calls[0].options.method,'PUT');assert.equal(calls[0].options.headers['if-match'],'"4"');
  assert.equal(calls[0].options.headers['idempotency-key'],'claim-document-publish-001');assert.equal(calls[0].options.headers['x-ocs-agency-id'],agencyId);
  await assert.rejects(()=>client.setClaimDocumentPublication(claimId,document,{visibility:'customer',policyholderId,confirmed:false},'claim-document-publish-002'),TypeError);
});

test('claim task checklist reads and mutations validate task scope, version and idempotency',async()=>{
  const taskId='abababab-abab-4bab-8bab-abababababab';const item={id:'bcbcbcbc-bcbc-4cbc-8cbc-bcbcbcbcbcbc',taskId,title:'Synthetic checklist step',isRequired:true,isCompleted:false,completedAt:null,sortOrder:0,status:'active',version:1,createdAt:'2026-10-24T10:00:00Z',updatedAt:'2026-10-24T10:00:00Z'};const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{calls.push({url,options});if(options.method==='POST')return json(201,item);if(options.method==='PATCH')return json(200,{...item,isCompleted:true,version:2,updatedAt:'2026-10-24T11:00:00Z'});return json(200,{taskId,status:'active',taskVersion:1,items:[item],nextCursor:null})}});
  assert.deepEqual(await client.readTaskChecklist(taskId),[item]);
  assert.deepEqual(await client.createTaskChecklistItem(taskId,{title:item.title,isRequired:true},'checklist-create-key-0001'),item);
  assert.deepEqual(await client.updateTaskChecklistItem(taskId,item.id,1,{isCompleted:true},'checklist-update-key-0001'),{...item,isCompleted:true,version:2,updatedAt:'2026-10-24T11:00:00Z'});
  assert.match(calls[0].url,/checklist\?status=active$/);assert.equal(calls[1].options.headers['idempotency-key'],'checklist-create-key-0001');assert.equal(calls[2].options.headers['if-match'],'"1"');assert.equal(calls[2].options.headers['idempotency-key'],'checklist-update-key-0001');assert.ok(calls.every(call=>call.options.headers['x-ocs-agency-id']===agencyId));
  await assert.rejects(()=>client.readTaskChecklist('invalid'),TypeError);await assert.rejects(()=>client.updateTaskChecklistItem(taskId,item.id,0,{isCompleted:true}),TypeError);
});

test('claim calendar filters by claim, validates scheduled task/event projections, and uses scoped writes',async()=>{
  const taskId='abababab-abab-4bab-8bab-abababababab';const eventId='bcbcbcbc-bcbc-4cbc-8cbc-bcbcbcbcbcbc';const task={id:taskId,claimId,clientId:null,title:'Synthetic scheduled task',assigneeMembershipId:memberId,dueAt:'2026-10-25T16:15:00Z',priority:'normal',status:'open',checklistRequired:false,version:1,createdAt:'2026-10-20T10:00:00Z',updatedAt:'2026-10-20T10:00:00Z'};const event={id:eventId,claimId,title:'Synthetic inspection',description:'Demo only',eventType:'inspection',startsAt:'2026-10-26T14:00:00Z',endsAt:'2026-10-26T15:00:00Z',location:'Synthetic location',assigneeMembershipId:null,status:'scheduled',version:1};const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{calls.push({url,options});if(url.includes('/calendar/tasks'))return json(200,{items:[task],nextCursor:null});if(url==='/v1/calendar/events'&&options.method==='POST')return json(201,event);if(url.endsWith(`/${eventId}`)&&options.method==='PATCH')return json(200,{...event,...JSON.parse(options.body),startsAt:'2026-10-27T14:00:00Z',endsAt:'2026-10-27T15:00:00Z',version:2});if(url.endsWith(`/${eventId}`)&&options.method==='DELETE')return json(200,{...event,status:'cancelled',version:3});return json(200,{items:[event],nextCursor:null})}});
  const {createdAt,updatedAt,...taskProjection}=task;
  assert.deepEqual(await client.readClaimCalendar(claimId,{from:'2026-10-01',to:'2026-11-01'}),{tasks:[taskProjection],taskCursor:null,events:[event],eventCursor:null});
  await client.createCalendarEvent(claimId,{title:event.title,eventType:event.eventType,startsAt:event.startsAt,endsAt:event.endsAt,description:event.description,location:event.location},'calendar-create-key-0001');
  const updated=await client.updateCalendarEvent(claimId,eventId,1,{title:'Synthetic inspection rescheduled',startsAt:'2026-10-27T14:00:00Z',endsAt:'2026-10-27T15:00:00Z'},'calendar-update-key-0001');
  assert.equal(updated.version,2);assert.equal(updated.title,'Synthetic inspection rescheduled');
  await client.cancelCalendarEvent(claimId,eventId,2,'calendar-cancel-key-0001');
  assert.ok(calls[0].url.includes(`claimId=${claimId}`));assert.ok(calls[1].url.includes(`claimId=${claimId}`));assert.equal(calls[2].options.headers['idempotency-key'],'calendar-create-key-0001');assert.equal(calls[3].options.headers['if-match'],'"1"');assert.equal(calls[3].options.headers['idempotency-key'],'calendar-update-key-0001');assert.equal(calls[4].options.headers['if-match'],'"2"');assert.equal(calls[4].options.headers['idempotency-key'],'calendar-cancel-key-0001');assert.ok(calls.every(call=>call.options.headers['x-ocs-agency-id']===agencyId));
  await assert.rejects(()=>client.readClaimCalendar(claimId,{from:'2026-11-01',to:'2026-10-01'}),TypeError);await assert.rejects(()=>client.createCalendarEvent(claimId,{...event,endsAt:event.startsAt}),TypeError);await assert.rejects(()=>client.updateCalendarEvent(claimId,eventId,1,{startsAt:event.endsAt}),TypeError);
});

test('forbidden, expired and out-of-scope responses fail closed with safe messages', async () => {
  for (const [status, message] of [[401, /sesión expiró/i], [403, /no tiene permiso/i], [404, /fuera del alcance/i], [500, /HTTP 500/i]]) {
    const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(status, { detail: 'sensitive backend internals' }) });
    await assert.rejects(() => client.list(), (error) => error.status === status && message.test(error.message) && !error.message.includes('sensitive'));
  }
});

test('write capability is read from the active agency and claim edits use versioned idempotent PATCH', async () => {
  const calls = [];
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async (url, options = {}) => {
    calls.push({ url, options });
    if (url === '/v1/agency/my-capabilities') return json(200, { capabilities: ['claims.read', 'claims.write'] });
    return json(200, { id: claimId, lossType: 'fire', lossDate: '2026-10-21', region: 'FL', version: 2 });
  } });
  assert.deepEqual(await client.capabilities(), ['claims.read', 'claims.write']);
  const updated = await client.update(claimId, 1, { lossType: 'fire', lossDate: '2026-10-21', region: 'FL' }, 'claim-update-key-0001');
  assert.deepEqual(updated, { id: claimId, lossType: 'fire', lossDate: '2026-10-21', region: 'FL', version: 2 });
  assert.equal(calls[0].options.headers['x-ocs-agency-id'], agencyId);
  assert.equal(calls[1].url, `/v1/claims/${claimId}`);
  assert.equal(calls[1].options.method, 'PATCH');
  assert.equal(calls[1].options.credentials, 'same-origin');
  assert.equal(calls[1].options.headers['if-match'], '"1"');
  assert.equal(calls[1].options.headers['idempotency-key'], 'claim-update-key-0001');
  assert.deepEqual(JSON.parse(calls[1].options.body), { lossType: 'fire', lossDate: '2026-10-21', region: 'FL' });
});

test('client profile reads bind the verified agency and preserve contact fields hidden by policy', async()=>{
  const calls=[];const profile={id:clientId,displayName:'Synthetic Demo Person',email:null,phone:null,status:'active',version:4};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});return json(200,profile)}});
  assert.deepEqual(await client.readClient(clientId),profile);
  assert.equal(calls[0].url,`/v1/clients/${clientId}`);
  assert.equal(calls[0].options.credentials,'same-origin');
  assert.equal(calls[0].options.headers['x-ocs-agency-id'],agencyId);
  assert.equal(calls[0].options.headers.accept,'application/json');
  await assert.rejects(()=>client.readClient('invalid-id'),TypeError);
  const malformed=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{...profile,email:'not-an-email'})});
  await assert.rejects(()=>malformed.readClient(clientId),/perfil del cliente/);
});

test('local contact verification uses the selected tenant, retry-safe challenge creation, and simulated-only outcomes',async()=>{
  const calls=[];const challengeId='b1111111-1111-4111-8111-111111111111';
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{
    calls.push({url,options});
    if(url.endsWith('/verify'))return json(200,{challengeId,outcome:'simulated',channel:'email',verified:false,externalServices:false});
    return json(201,{id:challengeId,channel:'email',status:'pending',mode:'simulated',externalServices:false,expiresAt:'2026-10-29T18:05:00.000Z',demoCode:'123456'});
  }});
  assert.deepEqual(await client.createLocalContactVerificationChallenge(clientId,'email','contact-challenge-key-0001'),{
    id:challengeId,channel:'email',status:'pending',mode:'simulated',externalServices:false,expiresAt:'2026-10-29T18:05:00.000Z',demoCode:'123456',
  });
  assert.deepEqual(await client.verifyLocalContactChallenge(clientId,challengeId,'123456'),{challengeId,outcome:'simulated',channel:'email',verified:false,externalServices:false});
  assert.equal(calls[0].options.headers['x-ocs-agency-id'],agencyId);
  assert.equal(calls[0].options.headers['idempotency-key'],'contact-challenge-key-0001');
  assert.equal(calls[0].options.credentials,'same-origin');
  assert.equal(calls[1].options.headers['x-ocs-agency-id'],agencyId);
  assert.deepEqual(JSON.parse(calls[1].options.body),{code:'123456'});
  await assert.rejects(()=>client.verifyLocalContactChallenge(clientId,challengeId,'bad'),TypeError);
});

test('client name edits use If-Match, Idempotency-Key, allowlisted fields, and safe conflict messages',async()=>{
  const calls=[];const profile={id:clientId,displayName:'Updated Synthetic Name',email:null,phone:null,status:'active',version:5};const key='client-profile-update-key-0001';
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});return json(200,profile)}});
  assert.deepEqual(await client.updateClient(clientId,4,{displayName:'Updated Synthetic Name'},key),profile);
  assert.equal(calls[0].url,`/v1/clients/${clientId}`);
  assert.equal(calls[0].options.method,'PATCH');
  assert.equal(calls[0].options.credentials,'same-origin');
  assert.equal(calls[0].options.headers['x-ocs-agency-id'],agencyId);
  assert.equal(calls[0].options.headers['if-match'],'"4"');
  assert.equal(calls[0].options.headers['idempotency-key'],key);
  assert.deepEqual(JSON.parse(calls[0].options.body),{displayName:'Updated Synthetic Name'});
  assert.deepEqual(await client.updateClient(clientId,4,{displayName:'Updated Synthetic Name'},key),profile);
  assert.equal(calls[1].options.headers['idempotency-key'],calls[0].options.headers['idempotency-key'],'the caller can retry an ambiguous response with the same scoped key');
  await assert.rejects(()=>client.updateClient(clientId,4,{displayName:'Updated Synthetic Name'},'short'),TypeError);
  await assert.rejects(()=>client.updateClient(clientId,4,{displayName:'   '}),TypeError);
  await assert.rejects(()=>client.updateClient(clientId,4,{displayName:'Valid',phone:'x'.repeat(41)}),TypeError);
  await assert.rejects(()=>client.updateClient(clientId,4,{displayName:'Valid',status:'deleted'}),TypeError);
  const stale=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(412,{detail:'private backend detail'})});
  await assert.rejects(()=>stale.updateClient(clientId,4,{displayName:'Updated Synthetic Name'},key),(error)=>error.status===412&&/cliente cambió/.test(error.message)&&!error.message.includes('private'));
});

test('customer dossier reads properties, policy summaries, mortgages, and document metadata with allowlisted projections',async()=>{
  const policyId='dddddddd-dddd-4ddd-8ddd-dddddddddddd';const mortgageId='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const property={id:propertyId,clientId,addressLine1:'100 Synthetic Oak Ave',city:'Orlando',region:'FL',postalCode:'32801',status:'active',version:2};
  const policy={id:policyId,clientId,propertyId,carrierName:'Synthetic Mutual',effectiveDate:'2026-01-01',expirationDate:'2027-01-01',status:'active',version:3,policyNumber:'MUST-NOT-RENDER'};
  const mortgage={id:mortgageId,propertyId,lenderName:'Synthetic Servicer',loanStatus:'active',escrowStatus:'escrowed',lastVerifiedOn:'2026-10-01',status:'active',version:1};
  const policyDocument={id:'f1111111-1111-4111-8111-111111111111',clientId,propertyId,policyId,claimId:null,documentType:'policy_source',fileName:'synthetic-policy.pdf',mediaType:'application/pdf',byteSize:null,classification:'internal',scanStatus:'pending',status:'quarantined',visibility:'internal',version:1};
  const claimDocument={id:'f2222222-2222-4222-8222-222222222222',claimId,documentType:'estimate',fileName:'synthetic-estimate.pdf',mediaType:'application/pdf',byteSize:120,classification:'internal',scanStatus:'clean',status:'available_internal',visibility:'internal',policyholderId:null,templateSource:null,version:2,visibilityRevision:1,createdAt:'2026-10-20T12:00:00.000Z',updatedAt:'2026-10-21T12:00:00.000Z'};
  const accessPolicy={clientScope:'agency_wide',claimScope:'agency_wide',taskScope:'agency_wide',clientContactVisibility:'hidden',mortgageVisibility:'visible',documentAccess:'standard_only',noteAccess:'standard_only'};
  const calls=[];const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});if(url==='/v1/agency/my-capabilities')return json(200,{capabilities:['clients.read','documents.read'],accessPolicy});if(url.startsWith('/v1/properties?'))return json(200,{items:[property],nextCursor:null});if(url.startsWith('/v1/policies?'))return json(200,{items:[policy],nextCursor:null});if(url.startsWith(`/v1/properties/${propertyId}/mortgages?`))return json(200,{items:[mortgage],nextCursor:null});if(url.startsWith(`/v1/clients/${clientId}/policy-documents?`))return json(200,{items:[policyDocument],nextCursor:null});if(url.startsWith(`/v1/claims/${claimId}/documents?`))return json(200,{items:[claimDocument],nextCursor:null});return json(404,{})}});
  assert.deepEqual(await client.accessPolicy(),accessPolicy);
  assert.deepEqual(await client.readProperties(clientId),{items:[{id:propertyId,clientId,addressLine1:property.addressLine1,city:'Orlando',region:'FL',postalCode:'32801',status:'active',version:2}],nextCursor:null});
  assert.deepEqual(await client.readPolicies(clientId),{items:[{id:policyId,clientId,propertyId,carrierName:'Synthetic Mutual',effectiveDate:'2026-01-01',expirationDate:'2027-01-01',status:'active',version:3}],nextCursor:null});
  assert.equal((await client.readPolicies(clientId)).items[0].policyNumber,undefined);
  assert.deepEqual(await client.readMortgages(propertyId),{items:[mortgage],nextCursor:null});
  assert.equal((await client.readPolicyDocuments(clientId)).items[0].byteSize,null);
  assert.deepEqual(await client.readClaimDocuments(claimId),{items:[claimDocument],nextCursor:null});
  assert.ok(calls.every(({options})=>options.credentials==='same-origin'&&options.headers['x-ocs-agency-id']===agencyId));
  assert.equal(calls.some(({url})=>url.includes('MUST-NOT-RENDER')),false);
  const malformed=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{items:[{...property,clientId:'99999999-9999-4999-8999-999999999999'}],nextCursor:null})});
  await assert.rejects(()=>malformed.readProperties(clientId),/propiedades/);
  await assert.rejects(()=>client.readMortgages('invalid-id'),TypeError);
});

test('mortgage create and update are versioned, idempotent, and agency scoped',async()=>{
  const mortgageId='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';const calls=[];
  const created={id:mortgageId,propertyId,lenderName:'Synthetic Lender',loanStatus:'active',escrowStatus:'escrowed',lastVerifiedOn:'2026-10-01',status:'active',version:1};
  const updated={...created,status:'archived',version:2};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});return json(options.method==='POST'?201:200,options.method==='POST'?created:updated)}});
  assert.deepEqual(await client.createMortgage(propertyId,{lenderName:'Synthetic Lender',loanStatus:'active',escrowStatus:'escrowed',lastVerifiedOn:'2026-10-01'},'mortgage-create-key-0001'),created);
  assert.deepEqual(await client.updateMortgage(propertyId,mortgageId,1,{status:'archived'},'mortgage-update-key-0001'),updated);
  assert.equal(calls[0].options.credentials,'same-origin');assert.equal(calls[0].options.headers['x-ocs-agency-id'],agencyId);
  assert.equal(calls[0].options.headers['idempotency-key'],'mortgage-create-key-0001');
  assert.equal(calls[1].options.headers['if-match'],'"1"');assert.equal(calls[1].options.headers['idempotency-key'],'mortgage-update-key-0001');
  await assert.rejects(()=>client.createMortgage(propertyId,{lenderName:'   '}),TypeError);
  await assert.rejects(()=>client.updateMortgage(propertyId,mortgageId,1,{loanStatus:'invalid'}),TypeError);
});

test('claim notes are filtered, tenant-bound, validated, and versioned for edit and archive',async()=>{
  const noteId='f3333333-3333-4333-8333-333333333333';const note={id:noteId,claimId,title:'Synthetic internal review',body:'Synthetic note body.',classification:'internal',visibility:'internal',status:'active',version:1,createdAt:'2026-10-24T12:00:00.000Z',updatedAt:'2026-10-24T12:00:00.000Z'};const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{calls.push({url,options});if(options.method==='POST')return json(201,note);if(options.method==='PATCH')return json(200,{...note,...JSON.parse(options.body),version:2,updatedAt:'2026-10-24T12:01:00.000Z'});return json(200,{items:[note],nextCursor:null})}});
  assert.deepEqual(await client.readNotes(claimId,{q:' Synthetic ',status:'active'}),{items:[note],nextCursor:null});
  assert.equal(calls[0].url,`/v1/claims/${claimId}/notes?limit=25&status=active&q=Synthetic`);
  assert.equal(calls[0].options.headers['x-ocs-agency-id'],agencyId);assert.equal(calls[0].options.credentials,'same-origin');
  assert.deepEqual(await client.createNote(claimId,{title:note.title,body:note.body,classification:'internal'},'note-create-key-0001'),note);
  assert.equal(calls[1].options.method,'POST');assert.equal(calls[1].options.headers['idempotency-key'],'note-create-key-0001');
  assert.deepEqual(await client.updateNote(claimId,noteId,1,{title:'Updated synthetic note'},'note-update-key-0001'),{...note,title:'Updated synthetic note',version:2,updatedAt:'2026-10-24T12:01:00.000Z'});
  assert.equal(calls[2].options.headers['if-match'],'"1"');assert.equal(calls[2].options.headers['idempotency-key'],'note-update-key-0001');
  await client.updateNote(claimId,noteId,2,{status:'archived'},'note-archive-key-0001');
  const restored=await client.updateNote(claimId,noteId,2,{status:'active'},'note-restore-key-0001');assert.equal(restored.status,'active');
  await assert.rejects(()=>client.readNotes(claimId,{status:'deleted'}),TypeError);
  await assert.rejects(()=>client.createNote(claimId,{title:'',body:'text'},'note-create-key-0002'),TypeError);
  await assert.rejects(()=>client.updateNote(claimId,noteId,1,{visibility:'customer'},'note-update-key-0002'),TypeError);
  const malformed=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{items:[{...note,visibility:'customer'}],nextCursor:null})});
  await assert.rejects(()=>malformed.readNotes(claimId),/notas/);
  const stale=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(412,{detail:'internal note payload'})});
  await assert.rejects(()=>stale.updateNote(claimId,noteId,1,{title:'Updated'},'note-update-key-0003'),(error)=>error.status===412&&/nota cambió/i.test(error.message)&&!error.message.includes('internal note payload'));
});

test('claim document extraction lifecycle is tenant-bound, idempotent, versioned, and validates review selections', async () => {
  const documentId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'; const draftId = 'ffffffff-ffff-4fff-8fff-ffffffffffff'; const reviewerId = '99999999-9999-4999-8999-999999999999';
  const document = { id: documentId, claimId, documentType: 'estimate', fileName: 'synthetic-estimate.pdf', mediaType: 'application/pdf', byteSize: 900,
    classification: 'internal', scanStatus: 'clean', status: 'available_internal', visibility: 'internal', version: 2, visibilityRevision: 1,
    createdAt: '2026-10-26T12:00:00.000Z', updatedAt: '2026-10-26T12:00:00.000Z' };
  const candidates = { claim: { lossType: { value: 'water', confidence: 0.9, sourcePage: 1 }, lossDate: { value: '2026-10-20', confidence: 0.85, sourcePage: 1 } } };
  const base = { id: draftId, agencyId, claimId, documentId, documentType: 'estimate', candidates, acceptedFields: [], appliedFields: [], appliedBy: null, appliedAt: null, reviewNote: '', status: 'draft', version: 1,
    createdBy: memberId, reviewedBy: null, reviewedAt: null, createdAt: '2026-10-26T12:00:00.000Z', updatedAt: '2026-10-26T12:00:00.000Z' };
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.includes('/document-extraction-drafts?')) return json(200, { items: [base], nextCursor: null });
    if (options.method === 'POST' && url.endsWith('/extraction-drafts')) return json(201, base);
    if (options.method === 'PATCH') return json(200, { ...base, version: 2 });
    if (url.endsWith('/submit')) return json(200, { ...base, status: 'pending_review', version: 3 });
    if (url.endsWith('/apply')) return json(200, { draft: { ...base, status: 'approved', acceptedFields: ['claim.lossType'], appliedFields: ['claim.lossType'], appliedBy: reviewerId, appliedAt: '2026-10-26T12:03:00.000Z', reviewedBy: reviewerId, reviewedAt: '2026-10-26T12:02:00.000Z', version: 5 }, claim: { id: claimId, version: 8, lossType: 'water', lossDate: null }, appliedFields: ['claim.lossType'] });
    return json(200, { ...base, status: 'approved', acceptedFields: ['claim.lossType'], reviewedBy: reviewerId, reviewedAt: '2026-10-26T12:02:00.000Z', version: 4 });
  };
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl });
  const page = await client.readClaimDocumentExtractionDrafts(claimId);
  assert.equal(page.items[0].id, draftId);
  assert.deepEqual(await client.createClaimDocumentExtractionDraft(claimId, document, candidates, 'claim-extraction-create-001'), base);
  const edited = await client.updateClaimDocumentExtractionDraft(claimId, base, candidates, 'claim-extraction-edit-0001'); assert.equal(edited.version, 2);
  const submitted = await client.submitClaimDocumentExtractionDraft(claimId, edited, 'claim-extraction-submit-01'); assert.equal(submitted.status, 'pending_review');
  const reviewed = await client.reviewClaimDocumentExtractionDraft(claimId, submitted, { decision: 'approve', acceptedFields: ['claim.lossType'], reviewNote: 'Synthetic review.' }, 'claim-extraction-review-01');
  assert.equal(reviewed.status, 'approved'); assert.deepEqual(reviewed.acceptedFields, ['claim.lossType']);
  const applied = await client.applyClaimDocumentExtractionDraft(claimId, reviewed, { claimVersion: 7, appliedFields: ['claim.lossType'] }, 'claim-extraction-apply-01');
  assert.equal(applied.claim.version, 8); assert.deepEqual(applied.appliedFields, ['claim.lossType']); assert.deepEqual(applied.draft.appliedFields, ['claim.lossType']);
  assert.equal(calls[1].options.headers['idempotency-key'], 'claim-extraction-create-001');
  assert.equal(calls[2].options.headers['if-match'], '"1"'); assert.equal(calls[3].options.headers['if-match'], '"2"'); assert.equal(calls[4].options.headers['if-match'], '"3"');
  assert.ok(calls.every(({ options }) => options.credentials === 'same-origin' && options.headers['x-ocs-agency-id'] === agencyId));
  await assert.rejects(() => client.createClaimDocumentExtractionDraft(claimId, { ...document, scanStatus: 'pending' }, candidates, 'claim-extraction-invalid-001'), TypeError);
  await assert.rejects(() => client.reviewClaimDocumentExtractionDraft(claimId, submitted, { decision: 'approve', acceptedFields: ['claim.bankAccount'] }, 'claim-extraction-review-02'), TypeError);
  await assert.rejects(() => client.applyClaimDocumentExtractionDraft(claimId, reviewed, { claimVersion: 7, appliedFields: ['claim.checkNumber'] }, 'claim-extraction-apply-02'), TypeError);
  const malformed = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200, { items: [{ ...base, candidates: { policy: { policyNumber: { value: 'not allowed', confidence: 1, sourcePage: 1 } } } }], nextCursor: null }) });
  await assert.rejects(() => malformed.readClaimDocumentExtractionDrafts(claimId), /borradores de extracción/);
});

test('claim update validates fields and reports stale versions without hiding safe errors', async () => {
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(412, { detail: 'internal details' }) });
  await assert.rejects(() => client.update(claimId, 1, { lossType: 'fire', lossDate: '2026-10-21', region: 'FL' }, 'claim-update-key-0002'),
    (error) => error.status === 412 && /cambió/.test(error.message) && !error.message.includes('internal'));
  await assert.rejects(() => client.update(claimId, 1, { lossType: 'invalid', lossDate: '2026-10-21', region: 'FL' }, 'claim-update-key-0003'), TypeError);
  await assert.rejects(() => client.update(claimId, 1, { lossType: 'fire', lossDate: '2026-10-21', region: 'FL', status: 'closed' }, 'claim-update-key-0004'), TypeError);
  await assert.rejects(() => client.update(claimId, 0, { lossType: 'fire', lossDate: '2026-10-21', region: 'FL' }, 'claim-update-key-0005'), TypeError);
});

test('policy extraction provenance accepts manual drafts or automated drafts with exact engine metadata',async()=>{
  const documentId='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const base={id:'ffffffff-ffff-4fff-8fff-ffffffffffff',clientId,documentId,sourceMethod:'automated',engine:{provider:'anthropic',model:'demo-model',version:'demo-v1'},candidates:{client:{displayName:{value:'Synthetic Client',confidence:0.9,sourcePage:1}}},acceptedFields:[],reviewNote:null,status:'draft',version:1,createdBy:memberId,reviewedBy:null,reviewedAt:null,appliedBy:null,appliedAt:null,createdAt:'2026-10-25T12:00:00.000Z',updatedAt:'2026-10-25T12:00:00.000Z'};
  const workspace=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{items:[base],nextCursor:null})});
  const automated=await workspace.readPolicyExtractionDrafts(clientId,documentId);
  assert.equal(automated.items[0].sourceMethod,'automated');assert.deepEqual(automated.items[0].engine,base.engine);
  const manual={...base,sourceMethod:'manual_entry',engine:null};
  const manualWorkspace=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{items:[manual],nextCursor:null})});
  assert.equal((await manualWorkspace.readPolicyExtractionDrafts(clientId,documentId)).items[0].engine,null);
  const simulation={...base,sourceMethod:'demo_simulation',engine:null};
  const simulationWorkspace=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{items:[simulation],nextCursor:null})});
  assert.equal((await simulationWorkspace.readPolicyExtractionDrafts(clientId,documentId)).items[0].sourceMethod,'demo_simulation');
  const forged=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{items:[{...base,engine:{...base.engine,unexpected:'value'}}],nextCursor:null})});
  await assert.rejects(()=>forged.readPolicyExtractionDrafts(clientId,documentId),/borradores de extracción/);
  const missing=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{items:[{...base,engine:null}],nextCursor:null})});
  await assert.rejects(()=>missing.readPolicyExtractionDrafts(clientId,documentId),/borradores de extracción/);
});

test('policy extraction draft detail reads one scoped, validated draft by ID',async()=>{
  const documentId='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';const draftId='ffffffff-ffff-4fff-8fff-ffffffffffff';
  const draft={id:draftId,clientId,documentId,sourceMethod:'automated',engine:{provider:'openai',model:'demo-model',version:'demo-v1'},candidates:{client:{displayName:{value:'Synthetic Client',confidence:0.9,sourcePage:1}}},acceptedFields:[],reviewNote:null,status:'pending_review',version:2,createdBy:memberId,reviewedBy:null,reviewedAt:null,appliedBy:null,appliedAt:null,createdAt:'2026-10-25T12:00:00.000Z',updatedAt:'2026-10-25T12:01:00.000Z'};
  const calls=[];const workspace=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});return json(200,draft)}});
  const result=await workspace.readPolicyExtractionDraft(clientId,documentId,draftId);assert.equal(result.id,draftId);assert.equal(result.status,'pending_review');assert.match(calls[0].url,new RegExp(`/extraction-drafts/${draftId}$`));
  const malformed=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{...draft,id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'})});await assert.rejects(()=>malformed.readPolicyExtractionDraft(clientId,documentId,draftId),/validación/);
  await assert.rejects(()=>workspace.readPolicyExtractionDraft(clientId,documentId,'not-a-uuid'),TypeError);
});

test('malformed responses and invalid agency IDs are rejected before rendering', async () => {
  assert.throws(() => createStaffClaimsWorkspace({ agencyId: 'not-a-uuid', fetchImpl: async () => json(200, {}) }), TypeError);
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl: async () => json(200, { items: [{ ...claim, region: '<script>' }], nextCursor: null }) });
  await assert.rejects(() => client.list(), /no pasó la validación/);
});

test('agency task client accepts null claims and rejects mismatched mutation associations',async()=>{
  const task={id:propertyId,claimId:null,clientId:null,title:'Synthetic administrative task',assigneeMembershipId:memberId,dueAt:null,priority:'normal',status:'open',checklistRequired:false,version:1};const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});if(url.startsWith('/v1/tasks/assignees?'))return json(200,{claimId:null,clientId:null,region:null,items:[{membershipId:memberId,role:'adjuster',displayLabel:null}],nextCursor:null});if(options.method==='POST')return json(201,task);if(options.method==='PATCH')return json(200,{...task,status:'in_progress',version:2});return json(200,{items:[task],nextCursor:null});}});
  assert.deepEqual((await client.readTasks()).items,[task]);
  assert.equal((await client.readTaskAssignees(null)).items[0].membershipId,memberId);assert.doesNotMatch(calls.at(-1).url,/claimId=/);
  assert.deepEqual(await client.createTask(null,{title:task.title,assigneeMembershipId:memberId,dueAt:null,priority:'normal',checklistRequired:false},'agency-task-create-synthetic'),task);assert.equal(JSON.parse(calls.at(-1).options.body).claimId,null);
  assert.equal((await client.updateTask(null,task.id,1,{status:'in_progress'},'agency-task-update-synthetic')).claimId,null);
  const mismatched=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(201,{...task,claimId})});
  await assert.rejects(()=>mismatched.createTask(null,{title:task.title,assigneeMembershipId:memberId,dueAt:null,priority:'normal',checklistRequired:false},'agency-task-mismatch-synthetic'),/validación/);
});

test('direct client task workspace preserves exclusive associations across reads and mutations',async()=>{
  const task={id:propertyId,claimId:null,clientId,title:'Synthetic direct client task',assigneeMembershipId:memberId,dueAt:null,priority:'normal',status:'open',checklistRequired:false,version:1};const calls=[];
  const scope={claimId:null,clientId};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options={})=>{
    calls.push({url,options});if(url.startsWith('/v1/tasks/assignees?'))return json(200,{...scope,region:null,items:[{membershipId:memberId,role:'adjuster',displayLabel:null}],nextCursor:null});
    if(options.method==='POST')return json(201,task);if(options.method==='PATCH')return json(200,{...task,status:'in_progress',version:2});
    return json(200,url.startsWith('/v1/tasks?')?{items:[task],nextCursor:null}:task);
  }});
  assert.deepEqual((await client.readTasks(scope)).items,[task]);assert.equal(new URL(calls.at(-1).url,'http://localhost').searchParams.get('clientId'),clientId);assert.doesNotMatch(calls.at(-1).url,/claimId=/);
  assert.deepEqual(await client.readTask(task.id),task);
  assert.equal((await client.readTaskAssignees(scope)).items[0].membershipId,memberId);assert.match(calls.at(-1).url,/clientId=/);
  assert.deepEqual(await client.createTask(scope,{title:task.title,assigneeMembershipId:memberId,dueAt:null,priority:'normal',checklistRequired:false},'direct-task-create-synthetic'),task);assert.deepEqual(JSON.parse(calls.at(-1).options.body),{...scope,title:task.title,assigneeMembershipId:memberId,dueAt:null,priority:'normal',checklistRequired:false});
  assert.equal((await client.updateTask(scope,task.id,1,{status:'in_progress'},'direct-task-update-synthetic')).clientId,clientId);assert.deepEqual(JSON.parse(calls.at(-1).options.body),{status:'in_progress'});
  const before=calls.length;
  for(const invalid of [{claimId,clientId},{clientId:'invalid'},{clientId,extra:'unexpected'},[],false]){
    await assert.rejects(()=>client.readTasks(invalid),TypeError);await assert.rejects(()=>client.readTaskAssignees(invalid),TypeError);
  }
  assert.equal(calls.length,before,'invalid parents are rejected before network requests');
});

test('task workspace rejects malformed or mismatched direct parents and task identities',async()=>{
  const task={id:propertyId,claimId:null,clientId,title:'Synthetic direct task',assigneeMembershipId:memberId,dueAt:null,priority:'normal',status:'open',checklistRequired:false,version:2};
  const scope={claimId:null,clientId};
  for(const response of [{...task,clientId:claimId},{...task,clientId:null},{...task,claimId},{...task,clientId:'invalid'}]){
    const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,response)});
    await assert.rejects(()=>client.createTask(scope,{title:task.title,assigneeMembershipId:memberId,dueAt:null,priority:'normal',checklistRequired:false},'direct-task-create-mismatch'),/validación/);
    await assert.rejects(()=>client.updateTask(scope,task.id,1,{status:'in_progress'},'direct-task-update-mismatch'),/validación/);
  }
  for(const response of [{...task,id:claimId},{...task,claimId},{...task,clientId:undefined}]){
    const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,response)});await assert.rejects(()=>client.readTask(task.id),/validación/);
  }
  const wrongPage=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{items:[{...task,clientId:claimId}],nextCursor:null})});await assert.rejects(()=>wrongPage.readTasks(scope),/validación/);
  const wrongAssignees=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{claimId:null,clientId:claimId,items:[],nextCursor:null})});await assert.rejects(()=>wrongAssignees.readTaskAssignees(scope),/validación/);
});

test('task reopen transport sends only reason and exact version key and parent identities',async()=>{
  for(const scope of [null,claimId,{claimId:null,clientId}]){
    const parent=scope===null?{claimId:null,clientId:null}:typeof scope==='string'?{claimId:scope,clientId:null}:scope;
    const task={id:propertyId,...parent,title:'Synthetic reopened task',assigneeMembershipId:memberId,dueAt:null,priority:'normal',status:'open',checklistRequired:true,version:3},calls=[];
    const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});return json(200,task)}});
    assert.deepEqual(await client.reopenTask(scope,propertyId,2,'  Synthetic reason  ','synthetic-reopen-key-0001'),task);
    assert.equal(calls[0].url,`/v1/tasks/${propertyId}/reopen`);assert.equal(calls[0].options.method,'POST');assert.equal(calls[0].options.credentials,'same-origin');assert.equal(calls[0].options.headers['if-match'],'"2"');assert.equal(calls[0].options.headers['idempotency-key'],'synthetic-reopen-key-0001');assert.deepEqual(JSON.parse(calls[0].options.body),{reason:'  Synthetic reason  '});
    const replayClient=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{...task,status:'done',version:5})});assert.equal((await replayClient.reopenTask(scope,propertyId,2,'Synthetic','synthetic-reopen-key-0002')).status,'done');
  }
});

test('task reopen transport rejects invalid input before network and mismatched or stale responses',async()=>{
  let calls=0;const task={id:propertyId,claimId:null,clientId,title:'Synthetic task',assigneeMembershipId:memberId,dueAt:null,priority:'normal',status:'open',checklistRequired:false,version:3};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>{calls++;return json(200,task)}}),scope={claimId:null,clientId};
  for(const reason of [null,3,'','  ','x'.repeat(501)])await assert.rejects(()=>client.reopenTask(scope,propertyId,2,reason,'synthetic-reopen-key-0001'),TypeError);
  for(const args of [[scope,'invalid',2,'Synthetic','synthetic-reopen-key-0001'],[scope,propertyId,0,'Synthetic','synthetic-reopen-key-0001'],[{claimId,clientId},propertyId,2,'Synthetic','synthetic-reopen-key-0001'],[scope,propertyId,2,'Synthetic','short'],[scope,propertyId,2,'Synthetic','x'.repeat(129)]])await assert.rejects(()=>client.reopenTask(...args),TypeError);
  assert.equal(calls,0);
  for(const response of [{...task,id:claimId},{...task,claimId},{...task,clientId:null},{...task,clientId:undefined},{...task,version:2},{...task,status:'unexpected'}]){
    const invalid=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,response)});await assert.rejects(()=>invalid.reopenTask(scope,propertyId,2,'Synthetic','synthetic-reopen-key-0001'),/validación/);
  }
});

test('Task assignee SDK preserves only valid public label metadata and rejects a missing or malformed label',async()=>{
  const agency='11111111-1111-4111-8111-111111111111',member='71111111-1111-4111-8111-111111111111';let label='Synthetic public colleague';let omit=false;
  const client=createStaffClaimsWorkspace({agencyId:agency,fetchImpl:async()=>json(200,{claimId:null,clientId:null,region:null,items:[{membershipId:member,role:'agency_admin',...(omit?{}:{displayLabel:label}),email:'do-not-copy@example.invalid',userId:'do-not-copy'}],nextCursor:null})});
  assert.deepEqual((await client.readTaskAssignees()).items,[{membershipId:member,role:'agency_admin',displayLabel:label}]);label=null;assert.equal((await client.readTaskAssignees()).items[0].displayLabel,null);
  for(const bad of ['',42,' padded','two\nlines','x'.repeat(121)]){label=bad;await assert.rejects(client.readTaskAssignees())}omit=true;await assert.rejects(client.readTaskAssignees());
});

test('Claim Task intent SDK keeps nonce out of URLs and validates a minimal frozen resolution',async()=>{
  const calls=[],key='synthetic-task-intent-key-1937';let next={claimId,state:'unknown',taskId:null};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});return json(200,next);}});
  const unknown=await client.readTaskCreationIntent(claimId,key);assert.deepEqual(unknown,next);assert.ok(Object.isFrozen(unknown));
  assert.equal(calls[0].url,`/v1/tasks/creation-intent?claimId=${claimId}`);assert.equal(calls[0].options.headers['idempotency-key'],key);assert.equal(calls[0].options.credentials,'same-origin');assert.equal(calls[0].options.cache,'no-store');assert.equal(calls[0].options.redirect,'error');
  next={claimId,state:'cancelled',taskId:null};assert.deepEqual(await client.cancelTaskCreationIntent(claimId,key),next);assert.equal(calls[1].url,'/v1/tasks/creation-intent/cancel');assert.equal(calls[1].options.method,'POST');assert.deepEqual(JSON.parse(calls[1].options.body),{claimId});assert.equal(calls[1].options.headers['idempotency-key'],key);assert.ok(!calls.some(c=>c.url.includes(key)));
  next={claimId,state:'created',taskId:propertyId};assert.deepEqual(await client.readTaskCreationIntent(claimId,key),next);
});

test('Claim Task intent SDK rejects malformed scope keys and ambiguous or private envelopes',async()=>{
  const key='synthetic-task-intent-key-1937';let body={claimId,state:'unknown',taskId:null},calls=0;
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>{calls++;return json(200,body);}});
  for(const [id,k]of [[undefined,key],[clientId,'short'],[claimId,'x'.repeat(129)]])for(const method of ['readTaskCreationIntent','cancelTaskCreationIntent'])await assert.rejects(()=>client[method](id,k),TypeError);assert.equal(calls,0);
  for(const invalid of [{claimId:clientId,state:'created',taskId:propertyId},{claimId,state:'created',taskId:null},{claimId,state:'unknown',taskId:propertyId},{claimId,state:'cancelled',taskId:propertyId},{claimId,state:'unknown',taskId:null,title:'Synthetic private field'},{claimId,state:'unconfirmed',taskId:null},{claimId,state:'created',taskId:'not-a-uuid'},null]){body=invalid;for(const method of ['readTaskCreationIntent','cancelTaskCreationIntent'])await assert.rejects(()=>client[method](claimId,key),/validación/);}
});

test('Claim Task intent SDK preserves authentication and ambiguous transport failures',async()=>{
  for(const status of [401,403,404,409,429,503]){
    const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(status,{})});
    for(const method of ['readTaskCreationIntent','cancelTaskCreationIntent'])await assert.rejects(()=>client[method](claimId,'synthetic-intent-status-key'),e=>e.status===status);
  }
});

test('Checklist intent SDK keeps nonce in headers and returns an exact frozen Task envelope',async()=>{
  const taskId=claimId,key='synthetic-checklist-intent-key-1942',calls=[];let next={taskId,state:'unknown',itemId:null};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});return json(200,next);}});
  const value=await client.readTaskChecklistCreationIntent(taskId,key);assert.deepEqual(value,next);assert.ok(Object.isFrozen(value));
  assert.equal(calls[0].url,`/v1/tasks/${taskId}/checklist-creation-intent`);assert.equal(calls[0].options.headers['idempotency-key'],key);assert.equal(calls[0].options.credentials,'same-origin');assert.equal(calls[0].options.cache,'no-store');assert.equal(calls[0].options.redirect,'error');
  next={taskId,state:'created',itemId:propertyId};assert.deepEqual(await client.cancelTaskChecklistCreationIntent(taskId,key),next);assert.equal(calls[1].url,`/v1/tasks/${taskId}/checklist-creation-intent/cancel`);assert.equal(calls[1].options.method,'POST');assert.deepEqual(JSON.parse(calls[1].options.body),{});assert.equal(calls[1].options.headers['idempotency-key'],key);
  next={taskId,state:'cancelled',itemId:null};assert.deepEqual(await client.readTaskChecklistCreationIntent(taskId,key),next);assert.ok(!calls.some(c=>c.url.includes(key)));
});

test('Checklist intent SDK rejects invalid keys scopes private fields and impossible states',async()=>{
  const taskId=claimId,key='synthetic-checklist-intent-key-1942';let body={taskId,state:'unknown',itemId:null},calls=0;
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>{calls++;return json(200,body);}}),methods=['readTaskChecklistCreationIntent','cancelTaskChecklistCreationIntent'];
  for(const [id,k]of [[null,key],['not-a-uuid',key],[taskId,'short'],[taskId,'x'.repeat(129)]])for(const method of methods)await assert.rejects(()=>client[method](id,k),TypeError);assert.equal(calls,0);
  for(const invalid of [{taskId:clientId,state:'created',itemId:propertyId},{taskId,state:'created',itemId:null},{taskId,state:'unknown',itemId:propertyId},{taskId,state:'cancelled',itemId:propertyId},{taskId,state:'unknown',itemId:null,title:'Synthetic private title'},{taskId,state:'unconfirmed',itemId:null},{taskId,state:'created',itemId:'not-a-uuid'},null]){body=invalid;for(const method of methods)await assert.rejects(()=>client[method](taskId,key),/validación/);}
});

test('Checklist intent SDK preserves authorization and ambiguous transport failures without retries',async()=>{
  for(const status of [401,403,404,409,429,503]){
    let calls=0;const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>{calls++;return json(status,{});}});
    for(const method of ['readTaskChecklistCreationIntent','cancelTaskChecklistCreationIntent'])await assert.rejects(()=>client[method](claimId,'synthetic-checklist-status-key'),e=>e.status===status);assert.equal(calls,2);
  }
});

for(const route of ['existing','initial']){
 test(`Claim ${route} assignee SDK projects only immutable public metadata`,async()=>{
  const item={membershipId:memberId,role:'adjuster',displayLabel:'Assistant <Synthetic>',email:'private@example.invalid',userId:claimId};
  const calls=[],body={claimId,region:'FL',assigneeMembershipId:memberId,items:[item],nextCursor:'synthetic-next'};
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url)=>{calls.push(url);return json(200,body)}});
  const page=await(route==='existing'?client.readAssignees(claimId):client.readEligibleClaimAssignees('FL'));
  assert.deepEqual(page.items,[{membershipId:memberId,role:'adjuster',displayLabel:item.displayLabel}]);assert.ok(Object.isFrozen(page)&&Object.isFrozen(page.items)&&Object.isFrozen(page.items[0]));assert.equal(calls.length,1);assert.ok(!calls[0].includes('/tasks'));
 });
 for(const displayLabel of [undefined,'',' padded','padded ','bad\nlabel','x'.repeat(121),42])test(`Claim ${route} rejects malformed public label ${String(displayLabel).slice(0,12)}`,async()=>{
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{claimId,region:'FL',assigneeMembershipId:null,items:[{membershipId:memberId,role:'adjuster',displayLabel}],nextCursor:null})});
  await assert.rejects(()=>route==='existing'?client.readAssignees(claimId):client.readEligibleClaimAssignees('FL'),/responsables/);
 });
 test(`Claim ${route} accepts explicit unlabeled membership and rejects unknown role`,async()=>{
  let role='assistant';const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(200,{claimId,region:'FL',assigneeMembershipId:null,items:[{membershipId:memberId,role,displayLabel:null}],nextCursor:null})});
  const read=()=>route==='existing'?client.readAssignees(claimId):client.readEligibleClaimAssignees('FL');assert.equal((await read()).items[0].displayLabel,null);role='external';await assert.rejects(read,/responsables/);
 });
}

test('bodyless Calendar cancellation reaches the HTTP handler while JSON reminder completion retains its media type',async t=>{
 const {default:Fastify}=await import('fastify');const server=Fastify();t.after(()=>server.close());const id='bcbcbcbc-bcbc-4cbc-8cbc-bcbcbcbcbcbc',event={id,claimId,title:'Synthetic HTTP boundary',description:'',eventType:'reminder',startsAt:'2026-11-12T12:00:00.654321Z',endsAt:'2026-11-12T13:00:00.654321Z',location:'',assigneeMembershipId:null,status:'scheduled',version:1},seen=[];
 server.delete('/v1/calendar/events/:id',async req=>{seen.push({method:req.method,type:req.headers['content-type'],key:req.headers['idempotency-key'],version:req.headers['if-match']});assert.equal(req.headers['content-type'],undefined);return{...event,status:'cancelled',version:2}});
 server.patch('/v1/calendar/events/:id',async req=>{seen.push({method:req.method,type:req.headers['content-type'],body:req.body});assert.equal(req.headers['content-type'],'application/json');assert.deepEqual(req.body,{status:'completed'});return{...event,status:'completed',version:2}});
 const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{const r=await server.inject({url,method:options.method,headers:options.headers,payload:options.body});return{ok:r.statusCode<300,status:r.statusCode,json:async()=>r.json()}}});
 assert.equal((await client.cancelCalendarEvent(claimId,id,1,'synthetic-http-cancel-key')).status,'cancelled');assert.equal((await client.completeCalendarReminder(claimId,id,1,'synthetic-http-complete-key')).status,'completed');assert.equal(seen.length,2);assert.equal(seen[0].key,'synthetic-http-cancel-key');assert.equal(seen[0].version,'"1"');
});

test('first upload receipt binds the original key, claim and document on read and reviewed cancellation', async () => {
  const documentId = 'abababab-abab-4bab-8bab-abababababab';
  const artifactId = 'efefefef-efef-4fef-8fef-efefefefefef';
  const key = 'claim-document-content-existing-key';
  const signal = new AbortController().signal;
  const calls = [];
  let outcome = {claimId, documentId, state:'unknown', artifactId:null};
  const client = createStaffClaimsWorkspace({agencyId, fetchImpl: async (url,options) => {
    calls.push({url,options});
    return json(200,outcome);
  }});
  assert.deepEqual(await client.readClaimDocumentContentUploadIntent(claimId,documentId,key,signal),outcome);
  outcome={...outcome,state:'cancelled'};
  assert.deepEqual(await client.cancelClaimDocumentContentUploadIntent(claimId,documentId,key,signal),outcome);
  outcome={...outcome,state:'created',artifactId};
  assert.deepEqual(await client.cancelClaimDocumentContentUploadIntent(claimId,documentId,key,signal),outcome);
  const path='/v1/claims/'+claimId+'/documents/'+documentId+'/content-upload-intent';
  for(const [i,{url,options}] of calls.entries()) {
    assert.equal(url,i?path+'/cancel':path);
    assert.equal(options.method??'GET',i?'POST':'GET');assert.equal(options.body,i?'{}':undefined);
    assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');
    assert.equal(options.signal,signal);assert.equal(options.headers['idempotency-key'],key);
    assert.equal(options.headers['x-ocs-agency-id'],agencyId);
  }
  for(const args of [[claimId,documentId,null],[claimId,documentId,'x'.repeat(129)],['bad',documentId,key],[claimId,'bad',key]]) {
    await assert.rejects(()=>client.readClaimDocumentContentUploadIntent(...args), TypeError);
    await assert.rejects(()=>client.cancelClaimDocumentContentUploadIntent(...args), TypeError);
  }
  assert.equal(calls.length,3);
  for(const patch of [{claimId:documentId},{documentId:claimId},{state:'accepted'},{privateKey:'sensitive'},
    {state:'unknown',artifactId},{state:'cancelled',artifactId},{state:'created',artifactId:null}]) {
    outcome={claimId,documentId,state:'created',artifactId,...patch};
    await assert.rejects(()=>client.readClaimDocumentContentUploadIntent(claimId,documentId,key),/Invalid document upload receipt/);
  }
});

test('property and policy pages send the explicit status on every request and preserve unfiltered catalog reads',async()=>{
  const calls=[];
  const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async path=>{
    calls.push(new URL(path,'https://example.invalid'));return json(200,{items:[],nextCursor:null});
  }});
  for(const [method,resource] of [['readProperties','properties'],['readPolicies','policies']]){
    await client[method](clientId);
    assert.equal(calls.at(-1).searchParams.has('status'),false);
    await client[method](clientId,'catalog-page-2',{limit:25});
    assert.equal(calls.at(-1).searchParams.has('status'),false);
    for(const status of ['active','archived']){
      for(const cursor of [null,'filtered-page-2']){
        await client[method](clientId,cursor,{status,limit:25});
        const url=calls.at(-1);assert.equal(url.pathname,'/v1/'+resource);
        assert.equal(url.searchParams.get('status'),status);assert.equal(url.searchParams.get('cursor'),cursor);
        assert.equal(url.searchParams.get('clientId'),clientId);assert.equal(url.searchParams.get('limit'),'25');
      }
    }
  }
});
