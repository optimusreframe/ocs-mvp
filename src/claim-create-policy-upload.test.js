import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { claimCreatePolicyUploadAllowed, claimCreatePolicyUploadIsCurrent, policyApplyCreatedClaimNavigation } from './claim-create-policy-upload.js';
import { uploadStaffClaimPolicyDocument } from './staff-claim-policy-upload.js';

const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const uploadModule = readFileSync(new URL('./staff-claim-policy-upload.js', import.meta.url), 'utf8');
const view = readFileSync(new URL('./staff-claim-create-view.js', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('./staff-claim-create-fields.js', import.meta.url), 'utf8');
const workspace = readFileSync(new URL('./staff-claims-workspace.js', import.meta.url), 'utf8');

test('claim-create policy upload requires a selected client, documents.write, and Mortgage visibility', () => {
  assert.equal(claimCreatePolicyUploadAllowed({ clientId: 'synthetic-client', documentsWrite: true, mortgageVisible: true }), true);
  assert.equal(claimCreatePolicyUploadAllowed({ clientId: '', documentsWrite: true, mortgageVisible: true }), false);
  assert.equal(claimCreatePolicyUploadAllowed({ clientId: 'synthetic-client', documentsWrite: false, mortgageVisible: true }), false);
  assert.equal(claimCreatePolicyUploadAllowed({ clientId: 'synthetic-client', documentsWrite: true, mortgageVisible: false }), false);
});

test('policy intake clears selected bytes and stops before upload if write or mortgage visibility is revoked while preparing the client', async () => {
  for (const revoke of [state => { state.documentsWrite = false; }, state => { state.mortgageVisible = false; }, (_state, session) => { session.snapshot = { ...session.snapshot }; }]) {
    let resolveClient; let uploadCalls = 0; let renders = 0;
    const clientPending = new Promise(resolve => { resolveClient = resolve; });
    const snapshot = { selectedAgency: { agencyId: 'agency-a' } };
    const state = { generation: 4, clientId: 'client-a', documentsWrite: true, mortgageVisible: true, open: true, policyUpload: { busy: false, file: { name: 'synthetic-policy.pdf' }, idempotencyKey: 'attempt-a' }, values: {} };
    const session = { snapshot };
    const expected = { upload: state.policyUpload, generation: 4, clientId: 'client-a', agencyId: 'agency-a', snapshot };
    const pending = uploadStaffClaimPolicyDocument({
      staffClaimCreate: state, staffAuthSession: session, staffClaimsView: () => 'list', expected,
      staffClaimsClientForSession: () => clientPending, renderStaffAuthGate: () => { renders++; },
      localApiErrorMessage: () => 'synthetic error', clearStaffClaimsWorkspace() {},
    });
    assert.equal(state.policyUpload.busy, true);
    revoke(state, session);
    resolveClient({ async uploadPolicyDocument() { uploadCalls++; return {}; } });
    await pending;
    assert.equal(uploadCalls, 0);
    assert.equal(state.policyUpload.busy, false);
    assert.equal(state.policyUpload.file, null);
    assert.equal(state.policyUpload.idempotencyKey, '');
    assert.match(state.policyUpload.error, /cambi/);
    assert.ok(renders > 0);
  }
});

test('claim-create policy upload rejects stale agency, client, generation, or closed form responses', () => {
  const current = { generation: 4, currentGeneration: 4, clientId: 'client-a', currentClientId: 'client-a', agencyId: 'agency-a', currentAgencyId: 'agency-a', viewOpen: true };
  assert.equal(claimCreatePolicyUploadIsCurrent(current), true);
  for (const change of [
    { currentGeneration: 5 },
    { currentClientId: 'client-b' },
    { currentAgencyId: 'agency-b' },
    { viewOpen: false },
  ]) assert.equal(claimCreatePolicyUploadIsCurrent({ ...current, ...change }), false);
});

test('applying an approved extraction that creates a claim returns to the claims list with its ID', () => {
  assert.deepEqual(policyApplyCreatedClaimNavigation({ createClaim: true, applied: { claim: { id: 'claim-synthetic-42' } } }), { tab: 'claims', claimId: 'claim-synthetic-42' });
  assert.equal(policyApplyCreatedClaimNavigation({ createClaim: false, applied: { claim: { id: 'claim-existing-17' } } }), null);
  assert.equal(policyApplyCreatedClaimNavigation({ createClaim: true, applied: { policy: { id: 'policy-synthetic-4' } } }), null);
  assert.equal(policyApplyCreatedClaimNavigation({ createClaim: true, applied: { claim: { id: ' ' } } }), null);
  const applyFlow = source.match(/async function applyLocalPolicyDraft\(form\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const mutation = applyFlow.indexOf("method:'POST'");
  const navigation = applyFlow.indexOf('policyApplyCreatedClaimNavigation');
  assert.ok(mutation >= 0 && navigation > mutation, 'navigation is computed only after the API confirms the application');
  assert.match(applyFlow, /if\(createdClaimNavigation\)\{localCustomerWorkspace\.tab=createdClaimNavigation\.tab;localCustomerWorkspace\.claimFilters=\{q:'',status:'',sort:'updated_desc'\};if\(localCustomerWorkspace\.editing\?\.kind==='claims'&&localCustomerWorkspace\.editing\.id==='new'\)localCustomerWorkspace\.editing=false/);
  assert.match(applyFlow, /Claim creado desde la póliza/);
});

test('claim-create upload is same-origin client policy intake with quarantined status and no AI invocation', () => {
  const upload = uploadModule;
  const loader = source.match(/async function uploadStaffClaimCreatePolicyDocument\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(upload, /claimCreatePolicyUploadAllowed/);
  assert.match(upload, /claimCreatePolicyUploadIsCurrent/);
  assert.match(upload, /const isRequestCurrent\s*=\s*\(requireKey=true\)\s*=>\s*generation\s*===\s*staffClaimCreate\.generation/);
  assert.match(upload, /flow\.uploadPolicy\(file,policyId\)/);
  assert.match(upload, /staffClaimCreate\.values\.policyId\s*\|\|\s*null/);
  assert.match(source, /client\.capabilities\(\)/);
  assert.match(source, /documentsWrite=capabilities\.includes\('documents\.write'\)/);
  assert.match(workspace, /body\.status !== 'quarantined' \|\| body\.scanStatus !== 'pending'/);
  assert.doesNotMatch(upload, /fetch\(['"]https?:|openai|anthropic|ocr/i);
  assert.match(loader,/import\('\.\/staff-claim-policy-upload\.js'\)/);
  assert.match(upload,/el archivo pertenece al expediente del cliente y todavía no está asociado al claim/);
  assert.match(view, /renderStaffPolicyUploadPanel/);
  assert.match(readFileSync(new URL('./staff-policy-upload-view.js',import.meta.url),'utf8'),/no se contacta IA ni servicios externos/);
  assert.match(view, /selection:staffClaimCreate\.policyUpload/);
  assert.match(view,/captureStaffClaimCreateValues\(form\)/);assert.match(view,/policyUploadWriter\.uploadPolicy/);
  assert.match(upload, /if\s*\(error\.status\s*===\s*403\)\s*\{[\s\S]*?staffClaimCreate\.documentsWrite\s*=\s*false;\s*staffClaimCreate\.mortgageVisible\s*=\s*false/);
  assert.match(upload, /if\s*\(error\.status\s*===\s*401\)\s*\{[\s\S]*?await staffAuthSession\.inspect\(\);\s*if\s*\(isRequestCurrent\(\)\)\s*\{/);
  assert.match(source, /staffClaimCreate\.policyUpload=\{busy:false,error:'',message:'',file:null,idempotencyKey:'',document:null\}/);
  assert.match(view, /if\(policyUpload\.busy\)form\.inert=true/);
});
