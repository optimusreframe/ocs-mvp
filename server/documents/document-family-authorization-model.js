/** Private pure consent model. Supplied observations are data, never credentials or durable authorization. */
import {createDocumentFamilyInventorySnapshot as snapshot} from './document-family-retention-inventory.js';
import {createDocumentFamilyDispositionPlan,copyDocumentFamilyDispositionInput as copyInput} from './document-family-disposition-plan.js';
import {verifyDocumentFamilyDispositionPlan} from './document-family-disposition-record.js';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hash=/^[a-f0-9]{64}$/;
const flags={private:true,executionAllowed:false,effectAuthorization:false,durableAuthorization:false,retentionStartApproved:false,metadataErasureAllowed:false};
const requirements=['durable_human_authorization','current_source_revalidation','trusted_clock','physical_reinspection','runtime_lease_and_effect_receipts'];
const error=code=>Object.assign(new Error('Document family consent model is unavailable.'),{code:'DOCUMENT_FAMILY_AUTHORIZATION_'+code});
const invalid=()=>{throw error('INVALID')};
const copy=v=>{try{return copyInput(v)}catch{invalid()}};
const exact=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||Object.keys(v).some(k=>!keys.includes(k)))invalid()};
const id=v=>{if(typeof v!=='string'||!uuid.test(v))invalid();return v};
const fingerprint=v=>{if(typeof v!=='string'||!hash.test(v))invalid();return v};
const integer=(v,min,max)=>{if(!Number.isSafeInteger(v)||v<min||v>max)invalid();return v};
const equal=(a,b)=>snapshot(a).fingerprint===snapshot(b).fingerprint;
const result=v=>snapshot(v).inventory;
function signed(v,key){return result({...v,[key]:snapshot(v).fingerprint})}
function unsigned(v,key){const {[key]:digest,...body}=v;if(fingerprint(digest)!==snapshot(body).fingerprint)invalid();return body}
// Parameters may share the same Admin object; each independent input is captured without invoking accessors.
function command(raw,keys){
 if(!raw||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))invalid();
 const own=Reflect.ownKeys(raw);if(own.length!==keys.length||own.some(k=>typeof k!=='string'||!keys.includes(k)))invalid();
 const out={};for(const k of keys){const d=Object.getOwnPropertyDescriptor(raw,k);if(!d?.enumerable||!Object.hasOwn(d,'value'))invalid();out[k]=copy(d.value)}return out;
}
function fixedFlags(v){for(const [k,x]of Object.entries(flags))if(v[k]!==x)invalid()}
// PostgreSQL UTC timestamps retain all six fractional digits. Never truncate an eligibility threshold.
function time(value){
 if(typeof value!=='string')invalid();
 const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00:00)$/.exec(value);
 if(!m||m[1].startsWith('0000'))invalid();
 const fraction=(m[2]??'').padEnd(6,'0'),iso=m[1]+'.'+fraction.slice(0,3)+'Z',millis=Date.parse(iso);
 if(!Number.isFinite(millis)||new Date(millis).toISOString()!==iso)invalid();
 return {canonical:m[1]+'.'+fraction+'Z',micros:BigInt(millis)*1000n+BigInt(fraction.slice(3)),millis,remainder:fraction.slice(3)};
}
function addDays(value,days){
 const t=time(value),date=new Date(t.millis+integer(days,1,36500)*86400000);
 if(!Number.isFinite(date.getTime()))invalid();
 const iso=date.toISOString();if(!/^\d{4}-/.test(iso))invalid();
 return iso.slice(0,-1)+t.remainder+'Z';
}
function identity(v){exact(v,['actorId','membershipId']);id(v.actorId);id(v.membershipId);return v}
function admin(v,agency){
 exact(v,['actorId','membershipId','agencyId','role','principalActive','membershipActive']);
 id(v.actorId);id(v.membershipId);id(v.agencyId);
 if(v.agencyId!==agency||v.role!=='agency_admin'||v.principalActive!==true||v.membershipActive!==true)throw error('FORBIDDEN');
 return {actorId:v.actorId,membershipId:v.membershipId};
}
function policy(p,agency,kind){
 exact(p,['agencyId','draftId','approvalId','dataClass','policyVersion','retentionDays','hasLegalBasis','approved','current']);
 id(p.agencyId);id(p.draftId);id(p.approvalId);integer(p.policyVersion,1,2147483647);integer(p.retentionDays,1,36500);
 if(p.agencyId!==agency||p.dataClass!==kind||p.hasLegalBasis!==true||p.approved!==true||p.current!==true)throw error('INELIGIBLE');
 return {draftId:p.draftId,approvalId:p.approvalId,policyVersion:p.policyVersion,retentionDays:p.retentionDays};
}
function validateTerms(raw){
 const t=copy(raw);
 exact(t,['kind',...Object.keys(flags),'agencyId','documentId','planId','planFingerprint','inventoryFingerprint','catalogFingerprint','terminal','policies','disposition','retentionClock','retentionStartCandidateAt','blobEligibleCandidateAt','metadataReviewCandidateAt','requirements','termsFingerprint']);
 fixedFlags(t);if(t.kind!=='ocs-document-family-authorization-terms-v1'||t.disposition!=='preserve_existing_lineage'||t.retentionClock!=='unverified'||!equal(t.requirements,requirements))invalid();
 id(t.agencyId);id(t.documentId);id(t.planId);for(const k of ['planFingerprint','inventoryFingerprint','catalogFingerprint'])fingerprint(t[k]);
 exact(t.terminal,['kind','factId','ordinal','documentRevision','observedAt']);id(t.terminal.factId);integer(t.terminal.ordinal,1,2147483647);integer(t.terminal.documentRevision,1,2147483647);
 if(t.terminal.kind!=='archive_transition'||time(t.terminal.observedAt).canonical!==t.terminal.observedAt||t.retentionStartCandidateAt!==t.terminal.observedAt)invalid();
 exact(t.policies,['blob','metadata']);
 for(const p of Object.values(t.policies)){exact(p,['draftId','approvalId','policyVersion','retentionDays']);id(p.draftId);id(p.approvalId);integer(p.policyVersion,1,2147483647);integer(p.retentionDays,1,36500)}
 if(t.policies.blob.draftId===t.policies.metadata.draftId||t.policies.blob.approvalId===t.policies.metadata.approvalId||t.blobEligibleCandidateAt!==addDays(t.retentionStartCandidateAt,t.policies.blob.retentionDays)||t.metadataReviewCandidateAt!==addDays(t.retentionStartCandidateAt,t.policies.metadata.retentionDays))invalid();
 unsigned(t,'termsFingerprint');return t;
}
function buildTerms(raw){
 const c=copy(raw);exact(c,['dispositionInput','planRecord','blobPolicy','metadataPolicy','intent']);
 const p=createDocumentFamilyDispositionPlan(c.dispositionInput),r=c.planRecord,i=c.intent;
 exact(r,['kind','private','executionAllowed','id','agencyId','documentId','recordedActorId','recordedAt','planCurrent','plan']);
 id(r.id);time(r.recordedAt);
 if(r.kind!=='ocs-document-family-disposition-record-v1'||r.private!==true||r.executionAllowed!==false||r.recordedActorId!=='00000000-0000-4000-8000-000000000019'||r.agencyId!==p.agencyId||r.documentId!==p.documentId)invalid();
 const recorded=verifyDocumentFamilyDispositionPlan(r.plan,{agencyId:p.agencyId,documentId:p.documentId});
 exact(i,['planId','planFingerprint','terminalKind','terminalFactId','blobPolicyApprovalId','metadataPolicyApprovalId','disposition']);
 for(const k of ['planId','terminalFactId','blobPolicyApprovalId','metadataPolicyApprovalId'])id(i[k]);fingerprint(i.planFingerprint);
 if(i.terminalKind!=='archive_transition'||i.disposition!=='preserve_existing_lineage')invalid();
 if(r.planCurrent!==true||!equal(recorded,p)||p.planningStatus!=='eligible_for_review'||i.planId!==r.id||i.planFingerprint!==p.planFingerprint)throw error('INELIGIBLE');
 const blob=policy(c.blobPolicy,p.agencyId,'document_blob'),metadata=policy(c.metadataPolicy,p.agencyId,'document_metadata');
 if(blob.draftId===metadata.draftId||blob.approvalId===metadata.approvalId||i.blobPolicyApprovalId!==blob.approvalId||i.metadataPolicyApprovalId!==metadata.approvalId)throw error('INELIGIBLE');
 const inventory=c.dispositionInput.inventory.inventory;
 if(!equal(inventory.policy,{...blob,hasLegalBasis:true,approved:true}))throw error('INELIGIBLE');
 const a=inventory.archiveEvidence,f=a.latestFact;
 if(a.state!=='transition_observed'||!f||f.id!==i.terminalFactId||f.kind!=='archive_entered'||f.origin!=='write_observation'||a.archiveTransitionObservedAt!==f.observedAt||inventory.observations.some(o=>o.documentRevision>f.documentRevision))throw error('INELIGIBLE');
 if(f.documentRevision>inventory.documentVersion||time(r.recordedAt).micros<time(f.observedAt).micros)throw error('INELIGIBLE');
 const start=time(f.observedAt).canonical;
 return signed({kind:'ocs-document-family-authorization-terms-v1',...flags,agencyId:p.agencyId,documentId:p.documentId,planId:r.id,planFingerprint:p.planFingerprint,inventoryFingerprint:p.inventoryFingerprint,catalogFingerprint:p.catalogFingerprint,terminal:{kind:i.terminalKind,factId:f.id,ordinal:f.ordinal,documentRevision:f.documentRevision,observedAt:start},policies:{blob,metadata},disposition:i.disposition,retentionClock:'unverified',retentionStartCandidateAt:start,blobEligibleCandidateAt:addDays(start,blob.retentionDays),metadataReviewCandidateAt:addDays(start,metadata.retentionDays),requirements},'termsFingerprint');
}
export function createDocumentFamilyAuthorizationTerms(raw){
 try{return buildTerms(raw)}catch(e){if(e?.code?.startsWith('DOCUMENT_FAMILY_AUTHORIZATION_'))throw e;invalid()}
}
function state(raw){
 const s=copy(raw);exact(s,['kind',...Object.keys(flags),'persistence','id','agencyId','documentId','terms','requester','requestedAt','decision','revocation','state','modelFingerprint']);
 fixedFlags(s);if(s.kind!=='ocs-document-family-consent-model-v1'||s.persistence!=='not_recorded')invalid();
 id(s.id);id(s.agencyId);id(s.documentId);validateTerms(s.terms);identity(s.requester);
 if(s.agencyId!==s.terms.agencyId||s.documentId!==s.terms.documentId||time(s.requestedAt).canonical!==s.requestedAt||time(s.requestedAt).micros<time(s.terms.retentionStartCandidateAt).micros)invalid();
 if(s.decision!==null){
  const d=s.decision;exact(d,['id','reviewer','result','decidedAt']);id(d.id);identity(d.reviewer);
  if(!['approve','reject'].includes(d.result)||d.reviewer.actorId===s.requester.actorId||d.reviewer.membershipId===s.requester.membershipId||time(d.decidedAt).canonical!==d.decidedAt||time(d.decidedAt).micros<time(s.requestedAt).micros)invalid();
 }
 if(s.revocation!==null){
  const r=s.revocation;exact(r,['id','actor','revokedAt']);id(r.id);identity(r.actor);
  if(time(r.revokedAt).canonical!==r.revokedAt||time(r.revokedAt).micros<time(s.decision?.decidedAt??s.requestedAt).micros)invalid();
 }
 const expected=s.revocation?'revoked':s.decision?(s.decision.result==='approve'?'consented_for_persistence':'rejected'):'requested';
 if(s.state!==expected)invalid();unsigned(s,'modelFingerprint');return s;
}
function change(s,fields){const {modelFingerprint,...v}=s;return signed({...v,...fields},'modelFingerprint')}
function currentTerms(context,terms){return equal(createDocumentFamilyAuthorizationTerms(context),terms)}
export function createDocumentFamilyConsentRequest(raw){
 const c=command(raw,['requestId','termsContext','termsFingerprint','existingRequest','actor','requestedAt']);id(c.requestId);fingerprint(c.termsFingerprint);time(c.requestedAt);
 if(c.existingRequest!==null){
  const s=state(c.existingRequest),who=admin(c.actor,s.agencyId);
  if(s.id!==c.requestId||s.terms.termsFingerprint!==c.termsFingerprint||!equal(s.requester,who))throw error('CONFLICT');
  return result(s);
 }
 const terms=createDocumentFamilyAuthorizationTerms(c.termsContext),requester=admin(c.actor,terms.agencyId),at=time(c.requestedAt);
 if(c.termsFingerprint!==terms.termsFingerprint)throw error('CONTEXT_CHANGED');
 if(at.micros<time(c.termsContext.planRecord.recordedAt).micros)throw error('INELIGIBLE');
 return signed({kind:'ocs-document-family-consent-model-v1',...flags,persistence:'not_recorded',id:c.requestId,agencyId:terms.agencyId,documentId:terms.documentId,terms,requester,requestedAt:at.canonical,decision:null,revocation:null,state:'requested'},'modelFingerprint');
}
export function decideDocumentFamilyConsent(raw){
 const c=command(raw,['request','termsContext','requester','actor','decisionId','result','decidedAt']);
 const s=state(c.request),reviewer=admin(c.actor,s.agencyId);id(c.decisionId);time(c.decidedAt);
 if(!['approve','reject'].includes(c.result))invalid();
 if(s.decision){if(s.decision.id!==c.decisionId||s.decision.result!==c.result||!equal(s.decision.reviewer,reviewer))throw error('CONFLICT');return result(s)}
 if(s.revocation)throw error('REVOKED');
 if(reviewer.actorId===s.requester.actorId||reviewer.membershipId===s.requester.membershipId)throw error('NOT_INDEPENDENT');
 if(c.result==='approve'&&(!equal(admin(c.requester,s.agencyId),s.requester)||!currentTerms(c.termsContext,s.terms)))throw error('INELIGIBLE');
 const at=time(c.decidedAt);if(at.micros<time(s.requestedAt).micros)throw error('INELIGIBLE');
 return change(s,{decision:{id:c.decisionId,reviewer,result:c.result,decidedAt:at.canonical},state:c.result==='approve'?'consented_for_persistence':'rejected'});
}
export function revokeDocumentFamilyConsent(raw){
 const c=command(raw,['request','actor','revocationId','revokedAt']);const s=state(c.request),actor=admin(c.actor,s.agencyId);id(c.revocationId);time(c.revokedAt);
 if(s.revocation){if(s.revocation.id!==c.revocationId||!equal(s.revocation.actor,actor))throw error('CONFLICT');return result(s)}
 const at=time(c.revokedAt);if(at.micros<time(s.decision?.decidedAt??s.requestedAt).micros)throw error('INELIGIBLE');
 return change(s,{revocation:{id:c.revocationId,actor,revokedAt:at.canonical},state:'revoked'});
}
export function projectDocumentFamilyConsent(raw){
 const c=command(raw,['request','termsContext','requester','reviewer','actor']);const s=state(c.request);admin(c.actor,s.agencyId);
 let termsCurrent=false,participantsCurrent=false;
 try{termsCurrent=currentTerms(c.termsContext,s.terms)}catch{}
 try{participantsCurrent=equal(admin(c.requester,s.agencyId),s.requester)&&(!s.decision||equal(admin(c.reviewer,s.agencyId),s.decision.reviewer))}catch{}
 return result({kind:'ocs-document-family-consent-observation-v1',...flags,persistence:'not_recorded',request:result(s),termsCurrent,participantsCurrent,historicalConsent:s.decision?.result==='approve',consentCurrent:s.state==='consented_for_persistence'&&termsCurrent&&participantsCurrent});
}

// Private validation reuse by the durable native boundary; these validators confer no authority.
export {validateTerms as verifyDocumentFamilyAuthorizationTerms,state as verifyDocumentFamilyConsentModel};
