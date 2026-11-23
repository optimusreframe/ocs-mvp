import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMAIL_INTAKE_DRAFTS_KEY, deleteEmailIntakeDraft, emailIntakeRequestContextIsCurrent, emailIntakeReviewStatusLabel, findEmailIntakeDraft, linkEmailIntakeApproval, listEmailIntakeDrafts, saveEmailIntakeDraft, syncEmailIntakeApproval } from './email-intake-drafts.js';

const sourceMessageId = 'email-demo-new-lead-form';
const fields = {
  displayName: 'Jordan Sample', email: 'jordan.sample@example.invalid', phone: '(407) 555-0164',
  addressLine1: '418 Demo Lakeview Road', city: 'Winter Park', region: 'FL', postalCode: '32789',
  lossType: 'water', lossDate: '2026-10-17',
};
const demoSource = await readFile(new URL('./email-intake-drafts.js', import.meta.url), 'utf8');
function makeStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), values };
}

test('unmatched synthetic email drafts are structured, local, editable, and deduplicated by source', () => {
  const storage = makeStorage(); let sequence = 0; let clock = 0;
  const options = { sourceMessageId, sourceTitle: 'New lead form', fields, storage, now: () => `2026-10-29T00:00:0${clock++}.000Z`, makeId: () => `intake-${++sequence}` };
  const created = saveEmailIntakeDraft(options);
  assert.equal(created.status, 'pending_classification');
  assert.equal(created.version, 1);
  assert.equal(created.fields.email, 'jordan.sample@example.invalid');
  assert.equal(created.sourceMessageId, sourceMessageId);
  assert.equal(listEmailIntakeDrafts(storage).length, 1);
  assert.equal(storage.values.has(EMAIL_INTAKE_DRAFTS_KEY), true);
  assert.throws(() => saveEmailIntakeDraft(options), /ya tiene un borrador/);

  const edited = saveEmailIntakeDraft({ ...options, id: created.id, fields: { ...fields, city: 'Demo City' } });
  assert.equal(edited.id, created.id);
  assert.equal(edited.version, 2);
  assert.equal(findEmailIntakeDraft(sourceMessageId, storage).fields.city, 'Demo City');
  const linked=linkEmailIntakeApproval(created.id,'approval-demo-1',storage);
  assert.equal(linked.reviewStatus,'pending_review');
  assert.equal(findEmailIntakeDraft(sourceMessageId, storage).approvalId,'approval-demo-1');
  assert.throws(() => saveEmailIntakeDraft({ ...options, id: created.id, fields: { ...fields, city: 'Unauthorized edit' } }), /revisión o ya fue aplicado y no se puede editar/);
  assert.throws(() => deleteEmailIntakeDraft(created.id, storage), /revisión o ya fue aplicado y no se puede eliminar/);
  assert.equal(findEmailIntakeDraft(sourceMessageId, storage).fields.city, 'Demo City');
  assert.throws(()=>linkEmailIntakeApproval('missing','approval-demo-2',storage),/ya no existe/);
  const removable = saveEmailIntakeDraft({ ...options, sourceMessageId: 'email-demo-cleanup', makeId: () => 'cleanup-1' });
  assert.equal(deleteEmailIntakeDraft(removable.id, storage), true);
  assert.equal(findEmailIntakeDraft('email-demo-cleanup', storage), null);
  assert.equal(deleteEmailIntakeDraft(removable.id, storage), false);
});

test('email intake drafts are partitioned by agency and legacy rows migrate only into the declared demo tenant',()=>{
  const storage=makeStorage();
  const agencyA=saveEmailIntakeDraft({sourceMessageId,sourceTitle:'Agency A synthetic intake',fields,storage,scopeKey:'agency-a',legacyScopeKey:'agency-a',makeId:()=> 'intake-agency-a'});
  const agencyB=saveEmailIntakeDraft({sourceMessageId,sourceTitle:'Agency B synthetic intake',fields:{...fields,displayName:'Casey Sample'},storage,scopeKey:'agency-b',legacyScopeKey:'agency-a',makeId:()=> 'intake-agency-b'});
  assert.equal(listEmailIntakeDrafts(storage,'agency-a','agency-a')[0].id,agencyA.id);
  assert.equal(listEmailIntakeDrafts(storage,'agency-b','agency-a')[0].id,agencyB.id);
  assert.equal(findEmailIntakeDraft(sourceMessageId,storage,'agency-b','agency-a').fields.displayName,'Casey Sample');
  const agencyC=saveEmailIntakeDraft({sourceMessageId:'email-demo-agency-c',sourceTitle:'Agency C synthetic intake',fields,storage,scopeKey:'agency-c',legacyScopeKey:'agency-a',makeId:()=> 'intake-agency-c'});
  assert.equal(deleteEmailIntakeDraft(agencyC.id,storage,'agency-c','agency-a'),true);
  assert.equal(findEmailIntakeDraft(sourceMessageId,storage,'agency-a','agency-a').id,agencyA.id,'deleting another agency does not change agency A');
  assert.equal(findEmailIntakeDraft(sourceMessageId,storage,'agency-b','agency-a').id,agencyB.id,'deleting another agency preserves agency B');
  linkEmailIntakeApproval(agencyA.id,'approval-agency-a',storage,'agency-a','agency-a');
  assert.equal(syncEmailIntakeApproval(agencyA.id,{id:'approval-agency-a',actionType:'client_claim_intake',status:'rejected',preview:{sourceMessageId}},{storage,scopeKey:'agency-b',legacyScopeKey:'agency-a'}),null,'another agency cannot synchronize an approval into this local draft');
  assert.equal(findEmailIntakeDraft(sourceMessageId,storage,'agency-b','agency-a').fields.displayName,'Casey Sample');

  const legacy={id:'legacy-intake',sourceMessageId:'email-demo-legacy',fields:{displayName:'Legacy Demo'},reviewStatus:'local_draft'};
  storage.setItem(EMAIL_INTAKE_DRAFTS_KEY,JSON.stringify([legacy,JSON.parse(storage.getItem(EMAIL_INTAKE_DRAFTS_KEY)).find(item=>item.id===agencyB.id)]));
  assert.equal(findEmailIntakeDraft('email-demo-legacy',storage,'agency-a','agency-a')?.id,'legacy-intake');
  assert.equal(findEmailIntakeDraft('email-demo-legacy',storage,'agency-b','agency-a'),null,'an unscoped legacy draft is not exposed to a different tenant');
});

test('email intake refuses to overwrite an unreadable or ambiguous store and keeps its original bytes',()=>{
  for(const raw of ['{','{}',JSON.stringify([{id:'broken',sourceMessageId:'not-a-fixture'}]),JSON.stringify([{id:'duplicate',sourceMessageId,scopeKey:'agency-a'},{id:'duplicate',sourceMessageId:'email-demo-other',scopeKey:'agency-b'}])]){
    const storage=makeStorage();storage.setItem(EMAIL_INTAKE_DRAFTS_KEY,raw);
    assert.throws(()=>saveEmailIntakeDraft({sourceMessageId:'email-demo-new-draft',fields,storage,scopeKey:'agency-a',legacyScopeKey:'agency-a'}),/almacén local de Email Intake|registros inválidos/);
    assert.equal(storage.getItem(EMAIL_INTAKE_DRAFTS_KEY),raw,'a failed write must preserve the original local data');
  }
});

test('email intake approval refresh context changes invalidate a pending response',()=>{
  assert.equal(emailIntakeRequestContextIsCurrent('agency-a|Admin|actor-a','agency-a|Admin|actor-a'),true);
  assert.equal(emailIntakeRequestContextIsCurrent('agency-a|Admin|actor-a','agency-a|Assistant|actor-b'),false);
  assert.equal(emailIntakeRequestContextIsCurrent('agency-a|Admin|actor-a',''),false);
});

test('email intake draft mirrors approval outcomes, resumes rejected drafts, and links applied claims', () => {
  const storage = makeStorage();
  const created = saveEmailIntakeDraft({ sourceMessageId, fields, storage, makeId: () => 'intake-review-1', now: () => '2026-10-29T00:00:00.000Z' });
  linkEmailIntakeApproval(created.id, 'approval-review-1', storage);
  const pending = { id: 'approval-review-1', actionType: 'client_claim_intake', status: 'pending', claimId: null, preview: { sourceMessageId } };
  assert.equal(syncEmailIntakeApproval(created.id, pending, { storage }).reviewStatus, 'pending_review');
  assert.equal(findEmailIntakeDraft(sourceMessageId, storage).version, 2, 'an unchanged status does not churn the local version');
  const rejected = syncEmailIntakeApproval(created.id, { ...pending, status: 'rejected' }, { storage, now: () => '2026-10-29T01:00:00.000Z' });
  assert.equal(rejected.reviewStatus, 'rejected');
  assert.equal(rejected.approvalStatus, 'rejected');
  assert.equal(saveEmailIntakeDraft({ sourceMessageId, fields: { ...fields, city: 'Corrected Demo City' }, id: created.id, storage }).fields.city, 'Corrected Demo City');
  assert.equal(findEmailIntakeDraft(sourceMessageId, storage).approvalId, undefined, 'editing a rejected intake detaches the terminal approval');

  const appliedDraft = saveEmailIntakeDraft({ sourceMessageId: 'email-demo-applied', fields, storage, makeId: () => 'intake-review-2' });
  linkEmailIntakeApproval(appliedDraft.id, 'approval-review-2', storage);
  const applied = syncEmailIntakeApproval(appliedDraft.id, { id: 'approval-review-2', actionType: 'client_claim_intake', status: 'approved', claimId: 'claim-synthetic-2', preview: { sourceMessageId: 'email-demo-applied' } }, { storage });
  assert.equal(applied.reviewStatus, 'applied');
  assert.equal(applied.appliedClaimId, 'claim-synthetic-2');
  assert.throws(() => saveEmailIntakeDraft({ sourceMessageId: 'email-demo-applied', fields: { ...fields, city: 'Unauthorized' }, id: appliedDraft.id, storage }), /revisión o ya fue aplicado/);
  assert.throws(() => deleteEmailIntakeDraft(appliedDraft.id, storage), /revisión o ya fue aplicado/);
});

test('email intake approval sync rejects mismatched approval identity, source, and action type', () => {
  const storage = makeStorage();
  const created = saveEmailIntakeDraft({ sourceMessageId, fields, storage, makeId: () => 'intake-review-guard' });
  linkEmailIntakeApproval(created.id, 'approval-review-guard', storage);
  for (const approval of [
    { id: 'other', actionType: 'client_claim_intake', status: 'rejected', preview: { sourceMessageId } },
    { id: 'approval-review-guard', actionType: 'client_claim_intake', status: 'rejected', preview: { sourceMessageId: 'email-demo-other' } },
    { id: 'approval-review-guard', actionType: 'email_classification', status: 'rejected', preview: { sourceMessageId } },
  ]) assert.equal(syncEmailIntakeApproval(created.id, approval, { storage }), null);
  assert.equal(findEmailIntakeDraft(sourceMessageId, storage).reviewStatus, 'pending_review');
});

test('email intake approval linking is idempotent and does not replace an active review', () => {
  const storage = makeStorage();
  const created = saveEmailIntakeDraft({ sourceMessageId, fields, storage, makeId: () => 'intake-link-guard' });
  const linked = linkEmailIntakeApproval(created.id, 'approval-link-first', storage);
  assert.equal(linkEmailIntakeApproval(created.id, 'approval-link-first', storage).version, linked.version, 'retrying the same link does not churn the draft');
  assert.throws(() => linkEmailIntakeApproval(created.id, 'approval-link-second', storage), /ya está vinculado a una revisión activa/);
  assert.equal(findEmailIntakeDraft(sourceMessageId, storage).approvalId, 'approval-link-first');
  assert.equal(findEmailIntakeDraft(sourceMessageId, storage).version, linked.version);

  syncEmailIntakeApproval(created.id, { id: 'approval-link-first', actionType: 'client_claim_intake', status: 'rejected', preview: { sourceMessageId } }, { storage });
  const resent = linkEmailIntakeApproval(created.id, 'approval-link-retry', storage);
  assert.equal(resent.approvalId, 'approval-link-retry', 'a rejected intake can be submitted for a new human review');
  assert.equal(resent.reviewStatus, 'pending_review');
});

test('full-demo refreshes approval state on entry and mirrors human decisions and application', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(demoSource,/requestedContext = activeContext\(\)/);
  assert.match(demoSource,/if\s*\(!isCurrent\(\)\)\s*return false;[\s\S]*?await loadApproval\(draft\.approvalId\)[\s\S]*?if\s*\(!isCurrent\(\)\)\s*return false/);
  assert.match(source,/contextKey:localEmailIntakeContextKey/);
  assert.match(source, /loadApproval:\s*async approvalId => import\.meta\.env\.DEV\s*\?\s*\(await localCustomerRequest\(`\/v1\/approvals\/\$\{encodeURIComponent\(approvalId\)\}`\)\)\.body\s*:\s*null/);
  assert.match(source, /openAppliedClaim:\s*claimId => openLocalImportedClaim\(claimId, 'activity'\)/);
  assert.match(source, /if\(result\.body\.actionType==='client_claim_intake'\)syncLocalEmailIntakeApproval\(result\.body\)/);
  assert.match(source, /syncLocalEmailIntakeApproval\(\{\.\.\.item,status:'approved',claimId:result\.body\.claimId\},\{applied:true\}\)/);
  assert.match(source, /drafts\.syncApproval\(localDraft\.id,approval,\{applied\}\)/);
  assert.match(source, /drafts\?\.refreshReviewStatuses\(\)/);
});

test('unmatched synthetic SMS activity can use the same local client-and-claim draft lifecycle', () => {
  const storage = makeStorage();
  const created = saveEmailIntakeDraft({ sourceMessageId: 'phone-demo-sms-unmatched', sourceTitle: 'Inbound SMS · synthetic fixture', fields, storage, makeId: () => 'sms-intake-1' });
  assert.equal(created.status, 'pending_classification');
  assert.equal(created.sourceMessageId, 'phone-demo-sms-unmatched');
  assert.equal(findEmailIntakeDraft('phone-demo-sms-unmatched', storage).fields.displayName, 'Jordan Sample');
  assert.throws(() => saveEmailIntakeDraft({ sourceMessageId: 'phone-real-contact-12', fields, storage }), /fixture local/);
});

test('intake drafts reject real-source identifiers and incomplete or malformed synthetic fields', () => {
  const storage = makeStorage();
  assert.match(EMAIL_INTAKE_DRAFTS_KEY, /^ocs-demo-/);
  assert.throws(() => saveEmailIntakeDraft({ sourceMessageId: 'gmail-message-123', fields, storage }), /no pertenece a un fixture local/);
  assert.throws(() => saveEmailIntakeDraft({ sourceMessageId, fields: { ...fields, region: 'Florida' }, storage }), /dos letras/);
  assert.throws(() => saveEmailIntakeDraft({ sourceMessageId, fields: { ...fields, email: 'not-an-email' }, storage }), /formato del email/);
  assert.throws(() => saveEmailIntakeDraft({ sourceMessageId, fields: { ...fields, lossDate: '2026-02-31' }, storage }), /fecha válida/);
  assert.throws(() => saveEmailIntakeDraft({ sourceMessageId, fields: { ...fields, lossDate: '2026-13-01' }, storage }), /fecha válida/);
  assert.throws(() => saveEmailIntakeDraft({ sourceMessageId, fields: { ...fields, mortgageLoanStatus: 'overdue' }, storage }), /estado de hipoteca/);
  assert.equal(listEmailIntakeDrafts(storage).length, 0);
  assert.equal(saveEmailIntakeDraft({ sourceMessageId, fields: { ...fields, lossDate: '2024-02-29' }, storage, makeId: () => 'valid-leap-day' }).fields.lossDate, '2024-02-29');
});

test('optional mortgage intake fields stay synthetic and never require account numbers',()=>{
  const storage=makeStorage();const created=saveEmailIntakeDraft({sourceMessageId,fields:{...fields,mortgageLenderName:'Demo Harbor Lender',mortgageLoanStatus:'active',mortgageEscrowStatus:'escrowed',mortgageLastVerifiedOn:'2026-10-20'},storage,makeId:()=> 'mortgage-demo'});
  assert.deepEqual({lender:created.fields.mortgageLenderName,loanStatus:created.fields.mortgageLoanStatus,escrow:created.fields.mortgageEscrowStatus,lastVerified:created.fields.mortgageLastVerifiedOn},{lender:'Demo Harbor Lender',loanStatus:'active',escrow:'escrowed',lastVerified:'2026-10-20'});
  assert.equal(Object.keys(created.fields).some(key=>/account|loanNumber|routing/i.test(key)),false);
});

test('email list status badge follows the linked approval outcome instead of a permanent pending label',()=>{
  assert.equal(emailIntakeReviewStatusLabel('local_draft'),'pendiente de clasificación humana');
  assert.equal(emailIntakeReviewStatusLabel('pending_review'),'en revisión humana');
  assert.equal(emailIntakeReviewStatusLabel('rejected'),'rechazado · editable para corregir');
  assert.equal(emailIntakeReviewStatusLabel('cancelled'),'cancelado · editable para reenviar');
  assert.equal(emailIntakeReviewStatusLabel('approved'),'aprobado · pendiente de aplicar');
  assert.equal(emailIntakeReviewStatusLabel('applied'),'aplicado · cliente y claim creados');
  assert.match(demoSource,/badge\.textContent\s*=\s*translateText\(`Estado de intake · \$\{emailIntakeReviewStatusLabel\(item\.reviewStatus\)\} · DEMO`\)/);
  assert.doesNotMatch(demoSource,/badge\.textContent\s*=\s*'Borrador cliente \+ claim · pendiente de clasificar · demo'/);
  assert.match(demoSource,/registro\(s\) · DEMO local/);
});
