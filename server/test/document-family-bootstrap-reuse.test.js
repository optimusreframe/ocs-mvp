import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {admin} from './staff-shared-view-api-fixture.js';
import {claimCommandFixture} from './claim-command-write-fixture.js';
import {consentFixture} from './document-family-consent-fixture.js';
import {ensureFamilyFixturePolicy} from './document-family-policy-bootstrap-fixture.js';
async function policies(agency){return(await admin.query('SELECT data_class,version,retention_days,legal_basis FROM agency_retention_policy_drafts WHERE agency_id=$1 ORDER BY data_class',[agency])).rows;}
test('Independent family fixture bases reuse persisted current policies in the same agency without duplicate approval',async t=>{
 const one=await claimCommandFixture(t);
 const first=await consentFixture(t,{baseFixture:one});const before=await policies(first.agency),approvalCount=(await admin.query('SELECT count(*)::int n FROM agency_retention_policy_approvals WHERE agency_id=$1',[first.agency])).rows[0].n;
 const two=await claimCommandFixture(t,'transition',{existingAgencyId:first.agency});assert.notEqual(one,two);
 const second=await consentFixture(t,{baseFixture:two});assert.equal(first.metadata.id,second.metadata.id);assert.equal(first.input.inventory.inventory.policy.approvalId,second.input.inventory.inventory.policy.approvalId);
 assert.deepEqual(await policies(first.agency),before);assert.equal((await admin.query('SELECT count(*)::int n FROM agency_retention_policy_approvals WHERE agency_id=$1',[first.agency])).rows[0].n,approvalCount);
 const duplicate=await two.h.request('POST','/v1/agency/retention-policy-drafts',{who:'admin-a',headers:{'idempotency-key':randomUUID()},payload:{dataClass:'document_blob',retentionDays:365,legalBasis:'Synthetic duplicate still denied'}});assert.equal(duplicate.r.statusCode,409);
});

async function policyActors(t){
 const base=await claimCommandFixture(t),reviewer={...base.h.actors['admin-a'],id:randomUUID(),membershipId:randomUUID()};
 await admin.query('INSERT INTO auth_principals(id)VALUES($1)',[reviewer.id]);await admin.query("INSERT INTO memberships(id,agency_id,user_id,role,status)VALUES($1,$2,$3,'agency_admin','active')",[reviewer.membershipId,base.h.agency,reviewer.id]);return{base,reviewer};
}
test('An existing current approval keeps its observed days and basis instead of fixture defaults',async t=>{
 const {base,reviewer}=await policyActors(t);const original=await ensureFamilyFixturePolicy({h:base.h,reviewer,dataClass:'document_blob',retentionDays:366,legalBasis:'Synthetic pre-existing policy with different wording'});
 const f=await consentFixture(t,{baseFixture:base});assert.equal(f.input.inventory.inventory.policy.approvalId,original.id);assert.equal(f.input.inventory.inventory.policy.retentionDays,366);assert.equal((await policies(f.agency)).find(p=>p.data_class==='document_blob').legal_basis,original.legalBasis);
});
test('An existing unapproved draft is not silently approved or edited',async t=>{
 const {base,reviewer}=await policyActors(t);const created=await base.h.request('POST','/v1/agency/retention-policy-drafts',{who:'admin-a',headers:{'idempotency-key':randomUUID()},payload:{dataClass:'document_blob',retentionDays:365,legalBasis:'Synthetic pending policy'}});assert.equal(created.r.statusCode,201);const before=await policies(base.h.agency);
 await assert.rejects(ensureFamilyFixturePolicy({h:base.h,reviewer,dataClass:'document_blob',retentionDays:365,legalBasis:'Synthetic must not replace pending policy'}),/already current approved policy/);
 assert.deepEqual(await policies(base.h.agency),before);assert.equal((await admin.query('SELECT count(*)::int n FROM agency_retention_policy_approvals WHERE agency_id=$1',[base.h.agency])).rows[0].n,0);
});
test('Stale approval is rejected even when a base carries old RAM flags',async t=>{
 const {base}=await policyActors(t),f=await consentFixture(t,{baseFixture:base}),draft=(await base.h.request('GET','/v1/agency/retention-policy-drafts',{who:'admin-a'})).body.items.find(p=>p.dataClass==='document_blob');
 const changed=await base.h.request('PATCH','/v1/agency/retention-policy-drafts/'+draft.id,{who:'admin-a',headers:{'idempotency-key':randomUUID(),'if-match':'"'+draft.version+'"'},payload:{legalBasis:'Synthetic unapproved next version'}});assert.equal(changed.r.statusCode,200);
 base.fixtureBlobPolicyReady=true;base.fixtureMetadataPolicy=f.metadata;const before=await policies(f.agency),docs=(await admin.query('SELECT count(*)::int n FROM documents WHERE agency_id=$1',[f.agency])).rows[0].n;
 await assert.rejects(consentFixture(t,{baseFixture:base}),/already current approved policy/);assert.deepEqual(await policies(f.agency),before);assert.equal((await admin.query('SELECT count(*)::int n FROM documents WHERE agency_id=$1',[f.agency])).rows[0].n,docs);
});
test('Policy reuse never reactivates a revoked worker identity',async t=>{
 const {base}=await policyActors(t),f=await consentFixture(t,{baseFixture:base}),role=(await f.workers.query('SELECT session_user AS role')).rows[0].role;
 const prior=(await admin.query('SELECT status FROM document_blob_retention_worker_identities WHERE agency_id=$1 AND db_role=$2',[f.agency,role])).rows[0];
 await admin.query("UPDATE document_blob_retention_worker_identities SET status='revoked'WHERE agency_id=$1 AND db_role=$2",[f.agency,role]);t.after(()=>admin.query('UPDATE document_blob_retention_worker_identities SET status=$3 WHERE agency_id=$1 AND db_role=$2',[f.agency,role,prior.status]));
 const approval=await ensureFamilyFixturePolicy({h:base.h,reviewer:f.reviewer,dataClass:'document_blob',retentionDays:365,legalBasis:'Synthetic defaults are irrelevant to reuse'});assert.equal(approval.id,f.input.inventory.inventory.policy.approvalId);
 assert.equal((await admin.query('SELECT status FROM document_blob_retention_worker_identities WHERE agency_id=$1 AND db_role=$2',[f.agency,role])).rows[0].status,'revoked');
});
