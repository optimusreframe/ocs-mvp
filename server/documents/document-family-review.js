import { withPooledTransaction } from '../db/pooled-transaction.js';
import { createDocumentFamilyInventorySnapshot as snapshot } from './document-family-retention-inventory.js';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i,hash=/^[a-f0-9]{64}$/;
const results=['accepted_for_planning','rejected'];
const requirements=['retention_start_approval','metadata_lineage_disposition','durable_authorization_and_receipts','policy_unapproved','active_document_holds','foreign_references','document_not_archived','document_shared'];
const keys=['kind','private','executionAllowed','effectAuthorization','retentionStartApproved','id','agencyId','documentId','evidenceId','proposalFingerprint','requesterActorId','requesterMembershipId','requestedAt','reviewRequirements','inventoryCurrent','requesterCurrent','state','decision'];
const failure=code=>Object.assign(new Error('Document family review is unavailable.'),{code});
const ids=v=>uuid.test(v??'');
const timestamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
export function verifyDocumentFamilyReviewProjection(raw,actor,request,kind){
 if(raw===null)return null;
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==keys.length||Object.keys(raw).some(k=>!keys.includes(k))
  ||raw.kind!=='ocs-document-family-review-v1'||raw.private!==true||raw.executionAllowed!==false||raw.effectAuthorization!==false||raw.retentionStartApproved!==false
  ||raw.agencyId!==actor.agencyId||raw.documentId!==request.documentId||raw.id!==request.requestId||!ids(raw.evidenceId)||!hash.test(raw.proposalFingerprint??'')
  ||!ids(raw.requesterActorId)||!ids(raw.requesterMembershipId)||!timestamp(raw.requestedAt)||typeof raw.inventoryCurrent!=='boolean'||typeof raw.requesterCurrent!=='boolean'
  ||!Array.isArray(raw.reviewRequirements)||raw.reviewRequirements.length>8||new Set(raw.reviewRequirements).size!==raw.reviewRequirements.length||raw.reviewRequirements.some(r=>!requirements.includes(r))
  ||!['requested',...results].includes(raw.state))throw failure('DOCUMENT_FAMILY_REVIEW_UNAVAILABLE');
 if(kind==='request'&&(raw.evidenceId!==request.evidenceId||raw.proposalFingerprint!==request.proposalFingerprint||raw.requesterActorId!==actor.id||raw.requesterMembershipId!==actor.membershipId))throw failure('DOCUMENT_FAMILY_REVIEW_UNAVAILABLE');
 const d=raw.decision;
 if(raw.state==='requested'){if(d!==null||kind==='decide')throw failure('DOCUMENT_FAMILY_REVIEW_UNAVAILABLE');}
 else if(!d||Object.keys(d).length!==5||Object.keys(d).some(k=>!['id','reviewerActorId','reviewerMembershipId','result','decidedAt'].includes(k))
  ||!ids(d.id)||!ids(d.reviewerActorId)||!ids(d.reviewerMembershipId)||d.reviewerActorId===raw.requesterActorId||!timestamp(d.decidedAt)||d.result!==raw.state
  ||(kind==='decide'&&(d.id!==request.decisionId||d.result!==request.result||d.reviewerActorId!==actor.id||d.reviewerMembershipId!==actor.membershipId)))throw failure('DOCUMENT_FAMILY_REVIEW_UNAVAILABLE');
 return snapshot(raw).inventory;
}
/** Backend observation review only. No public route, storage adapter, worker identity or effect authority. */
export function createDocumentFamilyReviewRepository({pool,current=()=>true}={}){
 if(!pool||typeof pool.connect!=='function'||typeof current!=='function')throw TypeError('A private family review pool is required.');
 const check=signal=>{let live=false;try{live=current()===true}catch{}if(!live)throw failure('DOCUMENT_FAMILY_REVIEW_CONTEXT_CHANGED');if(signal?.aborted)throw failure('DOCUMENT_FAMILY_REVIEW_ABORTED')};
 async function run(kind,rawActor,rawRequest={}){
  if(!rawActor||rawActor.role!=='agency_admin'||!['id','agencyId','membershipId'].every(k=>ids(rawActor[k]))
   ||!ids(rawRequest.documentId)||!ids(rawRequest.requestId)||(rawRequest.signal!==undefined&&!(rawRequest.signal instanceof AbortSignal))
   ||(kind==='request'&&(!ids(rawRequest.evidenceId)||!hash.test(rawRequest.proposalFingerprint??'')))
   ||(kind==='decide'&&(!ids(rawRequest.decisionId)||!results.includes(rawRequest.result))))throw TypeError('A bounded active Admin review context is required.');
  const actor=Object.freeze(Object.fromEntries(['id','agencyId','membershipId'].map(k=>[k,rawActor[k].toLowerCase()]))),request={...rawRequest,documentId:rawRequest.documentId.toLowerCase(),requestId:rawRequest.requestId.toLowerCase()};
  if(kind==='request')request.evidenceId=request.evidenceId.toLowerCase();if(kind==='decide')request.decisionId=request.decisionId.toLowerCase();
  const signal=request.signal;check(signal);
  try{
   const output=await withPooledTransaction(pool,async db=>{
    check(signal);await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='10000ms'");
    await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[actor.agencyId,actor.id]);await db.query('SET LOCAL ROLE ocs_app');check(signal);
    let query,args;
    if(kind==='request'){query='SELECT public.app_request_document_family_review($1,$2,$3,$4,$5,$6) AS review';args=[actor.agencyId,request.documentId,request.evidenceId,request.requestId,actor.membershipId,request.proposalFingerprint]}
    else if(kind==='decide'){query='SELECT public.app_decide_document_family_review($1,$2,$3,$4,$5,$6) AS review';args=[actor.agencyId,request.documentId,request.requestId,request.decisionId,actor.membershipId,request.result]}
    else{query='SELECT public.app_read_document_family_review($1,$2,$3,$4) AS review';args=[actor.agencyId,request.documentId,request.requestId,actor.membershipId]}
    const result=await db.query(query,args);check(signal);const value=verifyDocumentFamilyReviewProjection(result.rows?.[0]?.review,actor,request,kind);check(signal);return value;
   });check(signal);return output;
  }catch(error){check(signal);const codes={'P2219':'CANCELLED','23505':'CONFLICT','40001':'CONTEXT_CHANGED','42501':'FORBIDDEN','P2216':'NOT_INDEPENDENT','55000':'INELIGIBLE','22023':'INVALID','54000':'INVALID'};throw failure('DOCUMENT_FAMILY_REVIEW_'+(codes[error?.code]??'UNAVAILABLE'))}
 }
 return Object.freeze({request:(actor,input)=>run('request',actor,input),decide:(actor,input)=>run('decide',actor,input),read:(actor,input)=>run('read',actor,input)});
}
