import {randomUUID} from 'node:crypto';
import {manualDraftIntentFixture} from './manual-draft-intent-api-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {createStaffClientAssetController} from '../../src/staff-client-asset-controller.js';
export async function policyApplyExistingFixture(t,{bound=true,mixed=false}={}){
 const f=await manualDraftIntentFixture(t),origin=await f.h.app.listen({host:'127.0.0.1',port:0}),wire=[],sdk=createStaffClaimsWorkspace({agencyId:f.h.agency,fetchImpl:async(path,options={})=>{const r=await fetch(new URL(path,origin),options);wire.push({path,method:options.method??'GET',status:r.status,body:options.body});return r}});
 f.h.setActor(f.h.actors['admin-a']);
 const property=await sdk.clientAssets().write(f.clientId,'property','create',null,null,{addressLine1:'2049 Existing <em>synthetic</em> Way',city:'Orlando',region:'FL',postalCode:'32801'},randomUUID());
 const policy=await sdk.clientAssets().write(f.clientId,'policy','create',null,null,{propertyId:property.id,carrierName:'T2049 Existing carrier',policyNumber:'SYNTH-2049',effectiveDate:'2026-01-01'},randomUUID());
 // Explicit synthetic historical Claim fixture, before the observation baseline; no Claim-creation or scanner claim.
 const workflowId=randomUUID(),claimId=randomUUID();
 await admin.query(`INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions) VALUES($1,$2,1,'published','intake','[{"key":"intake"}]','[]')`,[workflowId,f.h.agency]);
 await admin.query(`INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by) VALUES($1,$2,$3,$4,$5,'fire','2026-09-01','FL','intake','open',$6,1,$7)`,[claimId,f.h.agency,f.clientId,property.id,policy.id,workflowId,f.actor.id]);
 if(bound)await admin.query('UPDATE documents SET property_id=$2,policy_id=$3,claim_id=$4 WHERE id=$1',[f.documentId,property.id,policy.id,claimId]);
 const cell=value=>({value,confidence:0,sourcePage:2}),candidates={claim:{lossType:cell('water'),lossDate:cell('2026-10-01')},...(mixed?{mortgage:{lenderName:cell('T2049 New synthetic lender')}}:{})};
 f.h.setActor(f.actor);let draft=await sdk.createPolicyExtractionDraft(f.clientId,f.documentId,candidates);draft=await sdk.submitPolicyExtractionDraft(f.clientId,f.documentId,draft);f.h.setActor(f.h.actors['admin-a']);draft=await sdk.reviewPolicyExtractionDraft(f.clientId,f.documentId,draft,{decision:'approve',acceptedFields:Object.entries(candidates).flatMap(([g,fs])=>Object.keys(fs).map(k=>g+'.'+k)),reviewNote:'T2049 PRIVATE synthetic independent review'});
 const auth={mode:'workspace-unavailable',selectedAgency:{agencyId:f.h.agency,membershipId:f.h.actors['admin-a'].membershipId,role:'agency_admin'}},map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},writer=createStaffClientAssetController({client:sdk,clientId:f.clientId,getContext:()=>auth,storage:()=>storage});
 return {...f,sdk,wire,draft,property,policy,claimId,workflowId,writer,map};
}
