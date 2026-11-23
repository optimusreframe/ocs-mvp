/** Synthetic fixture setup only. Persisted API approval, never a RAM flag, is authoritative. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export async function ensureFamilyFixturePolicy({h,reviewer,dataClass,retentionDays,legalBasis}){
 const listed=await h.request('GET','/v1/agency/retention-policy-drafts',{who:'admin-a'});assert.equal(listed.r.statusCode,200,listed.r.body);
 let draft=listed.body.items.find(item=>item.dataClass===dataClass),approval;
 if(draft){
  const found=await h.request('GET','/v1/agency/retention-policy-drafts/'+draft.id+'/approval',{who:'admin-a'});assert.equal(found.r.statusCode,200,found.r.body);approval=found.body.approval;
 }else{
  const created=await h.request('POST','/v1/agency/retention-policy-drafts',{who:'admin-a',headers:{'idempotency-key':randomUUID()},payload:{dataClass,retentionDays,legalBasis}});assert.equal(created.r.statusCode,201,created.r.body);draft=created.body;
  h.setActor(reviewer);const approved=await h.app.inject({method:'POST',url:'/v1/agency/retention-policy-drafts/'+draft.id+'/approve',headers:{'idempotency-key':randomUUID(),'if-match':'"'+draft.version+'"'},payload:{}});assert.equal(approved.statusCode,201,approved.body);approval=approved.json();
 }
 assert.ok(approval?.isCurrent===true,'Synthetic fixture requires an already current approved policy; existing drafts are never repaired');
 assert.equal(approval.dataClass,dataClass);assert.equal(approval.draftId,draft.id);assert.equal(approval.policyVersion,draft.version);assert.equal(approval.retentionDays,draft.retentionDays);assert.equal(approval.legalBasis,draft.legalBasis);
 return approval;
}
