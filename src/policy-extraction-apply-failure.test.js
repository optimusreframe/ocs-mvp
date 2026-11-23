const sharedPolicyApplyForm=readFileSync(new URL('./staff-policy-apply-form.js',import.meta.url),'utf8');
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { policyExtractionAffectedPropertyId, policyExtractionApplyFailure } from './policy-extraction-apply-failure.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const staffAuthGateView = readFileSync(resolve(root, 'src/staff-auth-gate-view.js'), 'utf8');
const staleMessage = 'Faltan relaciones activas o permisos para aplicar todos los campos aprobados. Crea o vincula los registros requeridos y vuelve a cargar el borrador.';

test('stale or unavailable extraction apply targets require a refresh and cannot be retried from cached targets', () => {
  for (const status of [404, 409, 412]) {
    assert.deepEqual(policyExtractionApplyFailure({ status, message: 'server detail' }), {
      invalidateTargets: true,
      message: staleMessage,
    });
  }
});

test('ordinary extraction apply failures preserve targets and surface their actionable server error', () => {
  assert.deepEqual(policyExtractionApplyFailure({ status: 422, message: 'Select a property.' }), {
    invalidateTargets: false,
    message: 'No se aplicaron cambios: Select a property.',
  });
});

test('policy extraction invalidation resolves mortgage property scope from selected targets', () => {
  const propertyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const mortgageId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  assert.equal(policyExtractionAffectedPropertyId({
    targets: { mortgageId },
    availableTargets: { mortgages: [{ id: mortgageId, propertyId }] },
  }), propertyId);
  assert.equal(policyExtractionAffectedPropertyId({
    applied: { mortgage: { propertyId } },
    targets: { propertyId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
  }), propertyId, 'the persisted API response takes precedence');
  assert.equal(policyExtractionAffectedPropertyId({ targets: { propertyId } }), propertyId);
  assert.equal(policyExtractionAffectedPropertyId({}), '');
});

test('Customer 360 and staff claim extraction invalidate apply targets after a relationship conflict', () => {
  assert.match(demo, /catch\(error\)\{if\(isCurrent\(\)\)\{const failure=policyExtractionApplyFailure\(error\);if\(failure\.invalidateTargets\)\{const affectedPropertyId=policyExtractionAffectedPropertyId\(\{targets,availableTargets:editor\.targets\}\);invalidateLocalCustomerRelationReadModels\(\{actor,clientId,isWorkspaceCurrent:isSameWorkspace\},\{affectsClaims:true,affectsMortgages:true,propertyId:affectedPropertyId\}\);invalidateLocalDocumentReadModels\(clientId,targets\.claimId\|\|''\);localCustomerWorkspace\.policyApplyEditor=null/);
  const targetRead=demo.match(/async function loadStaffPolicyApplyTargets\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(targetRead,/applyDraft:null,targets:null,carrierOptions:null,carrierError:'',applySelection:null,sourceRelationships:null/,'fresh target preparation retires all previous private choices');
  assert.match(targetRead,/failure\.invalidateTargets\?failure\.message/);
  const command=demo.match(/async function executeStaffPolicyDraftCommand\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(command,/editing:null,applyDraft:null,targets:null/,'legacy durable dispatch retires cached target selection before command and recovery');
  assert.match(command,/writer\.execute\(kind,original,captured,\{current:scope\.current\}\)/,'shared durable flow retains exact attempt; no cached target re-POST');
  assert.ok(demo.includes(staleMessage));
});

test('empty or inactive relationship targets have an accessible explanation and disable apply in both workspaces', () => {
  assert.match(demo, /if\(missing\)\{const empty=document\.createElement\('p'\);empty\.className='module-note';empty\.setAttribute\('role','status'\)/);
  assert.match(demo, /apply\.disabled=missing/);
  assert.match(sharedPolicyApplyForm, /if\(!rows\.length&&!createChecks\[group\]\)\{const empty=document\.createElement\('small'\);empty\.setAttribute\('role','status'\)/);
  assert.match(sharedPolicyApplyForm, /submit\.disabled=operationBusy\|\|requiredMissing\|\|!context\.staffClientCanWrite\|\|!context\.staffDocumentsReviewExtraction/);
  assert.match(demo, /if\(draft\)openLocalPolicyApplyEditor\(documentId,draft\)/);
  assert.match(demo, /readPolicyExtractionApplyTargets\(scope\.clientId,documentId,draft\.id\)/);
});

test('a refreshed hidden Mortgage policy clears cached Customer 360 extraction snapshots before rendering', () => {
  assert.match(demo, /clearCustomerDataOutsideAccessPolicy\(localCustomerWorkspace,localActiveAccessPolicy,state\.roleDemo==='Admin'\)/);
  assert.match(demo, /if\(state\.roleDemo!=='Admin'&&localActiveAccessPolicy\?\.mortgageVisibility!=='visible'\)\{localMortgageItems=\[\]/);
  assert.match(demo, /window\.addEventListener\('ocs:capabilities-updated',[\s\S]*?clearCustomerDataOutsideAccessPolicy\(localCustomerWorkspace,localActiveAccessPolicy,state\.roleDemo==='Admin'\)/);
});
