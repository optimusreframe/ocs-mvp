/** Private Admin repository. Durable human facts are not permission to execute a physical effect. */
import {withPooledTransaction} from '../db/pooled-transaction.js';
import {copyDocumentFamilyDispositionInput as copy} from './document-family-disposition-plan.js';
import {createDocumentFamilyInventorySnapshot as snapshot} from './document-family-retention-inventory.js';
import {verifyDocumentFamilyAuthorizationTerms,verifyDocumentFamilyConsentModel} from './document-family-authorization-model.js';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i,hash=/^[a-f0-9]{64}$/;
const failure=code=>Object.assign(new Error('Document family consent is unavailable.'),{code:'DOCUMENT_FAMILY_CONSENT_'+code});
const bad=()=>{throw failure('INVALID')};
const exact=(v,keys)=>{if(!v||Array.isArray(v)||Object.keys(v).length!==keys.length||Object.keys(v).some(k=>!keys.includes(k)))bad()};
const flags={private:true,executionAllowed:false,effectAuthorization:false,durableAuthorization:false,retentionStartApproved:false,metadataErasureAllowed:false};
const identities=['documentId','planId','terminalFactId','blobPolicyApprovalId','metadataPolicyApprovalId'];
function capturedActor(raw){
 if(!raw||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))bad();
 const a={};for(const k of ['id','agencyId','membershipId','role']){const d=Object.getOwnPropertyDescriptor(raw,k);if(!d?.enumerable||!Object.hasOwn(d,'value'))bad();a[k]=d.value}
 if(a.role!=='agency_admin'||!['id','agencyId','membershipId'].every(k=>typeof a[k]==='string'&&uuid.test(a[k])))bad();
 for(const k of ['id','agencyId','membershipId'])a[k]=a[k].toLowerCase();return Object.freeze(a);
}
function capturedRequest(raw,keys){
 if(!raw||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))bad();
 const own=Reflect.ownKeys(raw);if(own.some(k=>typeof k!=='string'||!keys.includes(k)&&k!=='signal')||keys.some(k=>!own.includes(k)))bad();
 const out={};for(const k of own){const d=Object.getOwnPropertyDescriptor(raw,k);if(!d?.enumerable||!Object.hasOwn(d,'value'))bad();if(k==='signal'){if(d.value!==undefined&&!(d.value instanceof AbortSignal))bad();out.signal=d.value}else{try{out[k]=copy(d.value)}catch{bad()}}}
 for(const k of keys.filter(k=>k.endsWith('Id'))){if(typeof out[k]!=='string'||!uuid.test(out[k]))bad();out[k]=out[k].toLowerCase()}
 if(keys.includes('termsFingerprint')&&!hash.test(out.termsFingerprint??''))bad();
 if(keys.includes('result')&&!['approve','reject'].includes(out.result))bad();return out;
}
function verify(raw,actor,request,kind){
 if(raw===null){if(kind==='request')bad();return null}
 const r=copy(raw);exact(r,['kind',...Object.keys(flags),'retentionClock','id','agencyId','documentId','terms','requesterActorId','requesterMembershipId','requestedAt','decision','revocation','state','currentness','termsCurrent','participantsCurrent','authorizationCurrent']);
 if(r.kind!=='ocs-document-family-consent-record-v1'||r.private!==true||r.executionAllowed!==false||r.effectAuthorization!==false||r.metadataErasureAllowed!==false||r.retentionClock!=='unverified'||r.id!==request.requestId||r.documentId!==request.documentId||r.agencyId!==actor.agencyId||!['requested','approved','rejected','revoked'].includes(r.state)||!['termsCurrent','participantsCurrent','authorizationCurrent'].every(k=>typeof r[k]==='boolean'))bad();
 verifyDocumentFamilyAuthorizationTerms(r.terms);if(r.terms.agencyId!==r.agencyId||r.terms.documentId!==r.documentId)bad();
 const d=r.decision,v=r.revocation;if(d)exact(d,['id','reviewerActorId','reviewerMembershipId','result','decidedAt']);if(v)exact(v,['id','actorId','membershipId','revokedAt']);
 const body={kind:'ocs-document-family-consent-model-v1',...flags,persistence:'not_recorded',id:r.id,agencyId:r.agencyId,documentId:r.documentId,terms:r.terms,requester:{actorId:r.requesterActorId,membershipId:r.requesterMembershipId},requestedAt:r.requestedAt,
 decision:d?{id:d.id,reviewer:{actorId:d.reviewerActorId,membershipId:d.reviewerMembershipId},result:d.result,decidedAt:d.decidedAt}:null,
 revocation:v?{id:v.id,actor:{actorId:v.actorId,membershipId:v.membershipId},revokedAt:v.revokedAt}:null,state:r.state==='approved'?'consented_for_persistence':r.state};
 verifyDocumentFamilyConsentModel({...body,modelFingerprint:snapshot(body).fingerprint});
 const historical=d?.result==='approve',checked=['requested','approved'].includes(r.state);
 if(r.durableAuthorization!==historical||r.retentionStartApproved!==historical||r.currentness!==(checked?'observed':'not_revalidated')||!checked&&(r.termsCurrent||r.participantsCurrent)||r.authorizationCurrent!==(r.state==='approved'&&r.termsCurrent&&r.participantsCurrent))bad();
 if(kind==='request'&&(r.requesterActorId!==actor.id||r.requesterMembershipId!==actor.membershipId||r.terms.termsFingerprint!==request.termsFingerprint||r.terms.planId!==request.planId||r.terms.terminal.factId!==request.terminalFactId||r.terms.policies.blob.approvalId!==request.blobPolicyApprovalId||r.terms.policies.metadata.approvalId!==request.metadataPolicyApprovalId))bad();
 if(kind==='decide'&&(!d||d.id!==request.decisionId||d.result!==request.result||d.reviewerActorId!==actor.id||d.reviewerMembershipId!==actor.membershipId))bad();
 if(kind==='revoke'&&(!v||v.id!==request.revocationId||v.actorId!==actor.id||v.membershipId!==actor.membershipId))bad();
 return snapshot(r).inventory;
}
export function createDocumentFamilyConsentRepository({pool,current=()=>true}={}){
 if(!pool||typeof pool.connect!=='function'||typeof current!=='function')throw TypeError('A private Admin consent pool is required.');
 const check=signal=>{let live=false;try{live=current()===true}catch{}if(!live)throw failure('CONTEXT_CHANGED');if(signal?.aborted)throw failure('ABORTED')};
 async function run(kind,rawActor,rawRequest){
  const actor=capturedActor(rawActor),keys=kind==='preview'?identities:kind==='request'?[...identities,'requestId','termsFingerprint']:kind==='decide'?['documentId','requestId','decisionId','result']:kind==='revoke'?['documentId','requestId','revocationId']:['documentId','requestId'];
  const r=capturedRequest(rawRequest,keys),signal=r.signal;check(signal);
  try{
   const out=await withPooledTransaction(pool,async db=>{
    check(signal);await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='10000ms'");
    await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[actor.agencyId,actor.id]);await db.query('SET LOCAL ROLE ocs_app');check(signal);
    let sql,args;
    if(kind==='preview'){sql='SELECT app_preview_document_family_consent($1,$2,$3,$4,$5,$6,$7) value';args=[actor.agencyId,r.documentId,r.planId,r.terminalFactId,r.blobPolicyApprovalId,r.metadataPolicyApprovalId,actor.membershipId]}
    else if(kind==='request'){sql='SELECT app_request_document_family_consent($1,$2,$3,$4,$5,$6,$7,$8,$9) value';args=[actor.agencyId,r.documentId,r.planId,r.terminalFactId,r.blobPolicyApprovalId,r.metadataPolicyApprovalId,r.requestId,actor.membershipId,r.termsFingerprint]}
    else if(kind==='decide'){sql='SELECT app_decide_document_family_consent($1,$2,$3,$4,$5,$6) value';args=[actor.agencyId,r.documentId,r.requestId,r.decisionId,actor.membershipId,r.result]}
    else if(kind==='revoke'){sql='SELECT app_revoke_document_family_consent($1,$2,$3,$4,$5) value';args=[actor.agencyId,r.documentId,r.requestId,r.revocationId,actor.membershipId]}
    else{sql='SELECT app_read_document_family_consent($1,$2,$3,$4) value';args=[actor.agencyId,r.documentId,r.requestId,actor.membershipId]}
    const raw=(await db.query(sql,args)).rows?.[0]?.value;check(signal);
    const value=kind==='preview'?(raw===null?null:snapshot(verifyDocumentFamilyAuthorizationTerms(raw)).inventory):verify(raw,actor,r,kind);
    if(kind==='preview'&&value&&(value.agencyId!==actor.agencyId||value.documentId!==r.documentId||value.planId!==r.planId||value.terminal.factId!==r.terminalFactId||value.policies.blob.approvalId!==r.blobPolicyApprovalId||value.policies.metadata.approvalId!==r.metadataPolicyApprovalId))bad();
    check(signal);return value;
   });check(signal);return out;
  }catch(e){check(signal);if(e?.code?.startsWith('DOCUMENT_FAMILY_CONSENT_'))throw e;const codes={'23505':'CONFLICT','40001':'CONTEXT_CHANGED','42501':'FORBIDDEN','55000':'REVOKED','P2227':'NOT_INDEPENDENT','P2228':'CANCELLED','22023':'INVALID','54000':'TOO_LARGE'};throw failure(codes[e?.code]??(e?.code?.startsWith('DOCUMENT_FAMILY_AUTHORIZATION_')?'INVALID':'UNAVAILABLE'))}
 }
 return Object.freeze(Object.fromEntries(['preview','request','decide','read','revoke'].map(kind=>[kind,(actor,request)=>run(kind,actor,request)])));
}

export {verify as verifyDocumentFamilyConsentRecord};
