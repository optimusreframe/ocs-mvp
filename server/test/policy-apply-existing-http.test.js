import test from 'node:test';import assert from 'node:assert/strict';
import {policyApplyExistingFixture} from './policy-apply-existing-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {buildStaffPolicyApplyTargets} from '../../src/staff-policy-apply-targets.js';
for(const variant of ['bound','unbound','mixed'])test('TCP SDK Client360 '+variant+' existing Claim update keeps identity and creates no extra Claim or Welcome',async t=>{
 const f=await policyApplyExistingFixture(t,{bound:variant!=='unbound',mixed:variant==='mixed'});
 const before=await f.count('approval_requests'),links=(await admin.query('SELECT property_id,policy_id,claim_id FROM documents WHERE id=$1',[f.documentId])).rows[0];
 assert.equal(await f.writer.beginManualDraftWrite(f.documentId,'apply',f.draft.id),true);const e=f.writer.state.form;
 assert.deepEqual(e.sourceRelationships,variant==='unbound'?{propertyId:null,policyId:null,claimId:null}:{propertyId:f.property.id,policyId:f.policy.id,claimId:f.claimId});
 const selection={claimId:f.claimId,...(variant==='mixed'?{createMortgage:true}:{})},body=buildStaffPolicyApplyTargets(e.draft,e.targets,selection);
 assert.equal(body.createClaim,undefined);assert.equal(body.workflowId,undefined);assert.equal(body.claimPolicyholderIds,undefined);
 f.writer.editManualDraftWriteSelection(selection);f.writer.editManualDraftWrite(body);assert.equal(f.writer.reviewManualDraftWrite(),true);assert.equal(f.map.size,0);assert.equal(f.wire.filter(r=>r.path.endsWith('/apply')).length,0);assert.equal(await f.count('claims'),1);
 assert.equal(await f.writer.confirmManualDraftWrite(),true,JSON.stringify(f.writer.state));
 const claim=(await admin.query('SELECT id,property_id,policy_id,loss_type,loss_date::text,version FROM claims WHERE id=$1',[f.claimId])).rows[0];assert.deepEqual(claim,{id:f.claimId,property_id:f.property.id,policy_id:f.policy.id,loss_type:'water',loss_date:'2026-10-01',version:2});
 assert.equal(await f.count('claims'),1);assert.equal(await f.count('approval_requests'),before);assert.equal(await f.count('portal_delivery_outbox'),0);assert.equal(await f.count('policyholder_portal_identities'),0);assert.equal(await f.count('property_mortgages'),variant==='mixed'?1:0);assert.equal(f.map.size,0);
 assert.deepEqual((await admin.query('SELECT property_id,policy_id,claim_id FROM documents WHERE id=$1',[f.documentId])).rows[0],links);assert.equal(f.wire.filter(r=>r.path.endsWith('/apply')&&r.method==='POST').length,1);assert.equal((await admin.query("SELECT applied_refs->'claim' AS claim FROM policy_extraction_write_intents WHERE agency_id=$1 AND kind='apply'",[f.h.agency])).rows[0].claim.created,false);
});
test('TCP SDK existing Claim changed after review is rejected before dispatch with no durable marker',async t=>{const f=await policyApplyExistingFixture(t);assert.equal(await f.writer.beginManualDraftWrite(f.documentId,'apply',f.draft.id),true);const e=f.writer.state.form;f.writer.editManualDraftWrite(buildStaffPolicyApplyTargets(e.draft,e.targets,{claimId:f.claimId}));f.writer.reviewManualDraftWrite();await admin.query('UPDATE claims SET version=version+1 WHERE id=$1',[f.claimId]);assert.equal(await f.writer.confirmManualDraftWrite(),false);assert.equal(f.wire.filter(r=>r.path.endsWith('/apply')).length,0);assert.equal(f.writer.state.marker,null);assert.equal(await f.count('approval_requests'),0)});
