import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture,withObject,rehash,agency,document,actor,member,reviewer,reviewerMember,stamp} from './document-family-disposition-test-fixture.js';
import {createDocumentFamilyDispositionPlan as plan} from './document-family-disposition-plan.js';
import {createDocumentFamilyInventorySnapshot as snap} from './document-family-retention-inventory.js';
import {createDocumentFamilyAuthorizationTerms as terms,createDocumentFamilyConsentRequest as request,decideDocumentFamilyConsent as decide,revokeDocumentFamilyConsent as revoke,projectDocumentFamilyConsent as project} from './document-family-authorization-model.js';
const ids={plan:'a2225000-1111-4111-8111-111111111111',metadata:'a2225000-1111-4111-8111-111111111112',approval:'a2225000-1111-4111-8111-111111111113',request:'a2225000-1111-4111-8111-111111111114',decision:'a2225000-1111-4111-8111-111111111115',revocation:'a2225000-1111-4111-8111-111111111116',other:'a2225000-1111-4111-8111-111111111117'};
const first={actorId:actor,membershipId:member,agencyId:agency,role:'agency_admin',principalActive:true,membershipActive:true};
const second={...first,actorId:reviewer,membershipId:reviewerMember};
function context(input=fixture()){
 const p=plan(input),policy=input.inventory.inventory.policy;
 return {dispositionInput:input,planRecord:{kind:'ocs-document-family-disposition-record-v1',private:true,executionAllowed:false,id:ids.plan,agencyId:agency,documentId:document,recordedActorId:'00000000-0000-4000-8000-000000000019',recordedAt:stamp,planCurrent:true,plan:p},blobPolicy:{...policy,agencyId:agency,dataClass:'document_blob',current:true},metadataPolicy:{agencyId:agency,draftId:ids.metadata,approvalId:ids.approval,dataClass:'document_metadata',policyVersion:7,retentionDays:90,hasLegalBasis:true,approved:true,current:true},intent:{planId:ids.plan,planFingerprint:p.planFingerprint,terminalKind:'archive_transition',terminalFactId:input.inventory.inventory.archiveEvidence.latestFact.id,blobPolicyApprovalId:policy.approvalId,metadataPolicyApprovalId:ids.approval,disposition:'preserve_existing_lineage'}};
}
const req=(c=context())=>request({requestId:ids.request,termsContext:c,termsFingerprint:terms(c).termsFingerprint,existingRequest:null,actor:first,requestedAt:stamp});
const decision=(s= req(),c=context(),fields={})=>({request:s,termsContext:c,requester:first,actor:second,decisionId:ids.decision,result:'approve',decidedAt:stamp,...fields});
const rev=(s,fields={})=>({request:s,actor:first,revocationId:ids.revocation,revokedAt:stamp,...fields});
const projection=(s,c=context(),fields={})=>project({request:s,termsContext:c,requester:first,reviewer:second,actor:first,...fields});
const code=(fn,expected)=>assert.throws(fn,e=>e.code==='DOCUMENT_FAMILY_AUTHORIZATION_'+expected);
const bad=fn=>assert.throws(fn);
function noAuthority(v){for(const k of ['executionAllowed','effectAuthorization','durableAuthorization','retentionStartApproved','metadataErasureAllowed'])assert.equal(v[k],false,k)}
function resign(s,key='modelFingerprint'){const {[key]:old,...body}=s;return {...body,[key]:snap(body).fingerprint}}

test('explicit independent policy terms bind the exact current stored plan, not an executable operation',()=>{
 const c=context(),t=terms(c);assert.equal(t.planFingerprint,c.planRecord.plan.planFingerprint);assert.equal(t.planId,ids.plan);assert.equal(t.policies.blob.retentionDays,365);assert.equal(t.policies.metadata.retentionDays,90);assert.equal(t.blobEligibleCandidateAt,'2027-11-18T00:00:00.000000Z');assert.equal(t.metadataReviewCandidateAt,'2027-02-16T00:00:00.000000Z');assert.equal(t.retentionClock,'unverified');assert.equal(t.disposition,'preserve_existing_lineage');assert.equal(t.terminal.factId,c.intent.terminalFactId);noAuthority(t);assert.ok(Object.isFrozen(t.policies.blob));assert.ok(!JSON.stringify(t).includes('storageKey'));assert.ok(!JSON.stringify(t).includes('legalBasis'));
});

test('missing selectors, added authority fields and replaced plan fingerprints fail closed',()=>{
 for(const key of Object.keys(context().intent)){const c=context();delete c.intent[key];bad(()=>terms(c))}
 for(const key of ['retentionDays','retentionStartAt','executionAllowed']){const c=context();c.intent[key]=true;bad(()=>terms(c))}
 for(const key of ['planId','planFingerprint','terminalFactId','blobPolicyApprovalId','metadataPolicyApprovalId']){const c=context();c.intent[key]=key==='planFingerprint'?'0'.repeat(64):ids.other;bad(()=>terms(c))}
});

test('stored plan current flag, body and digest do not bypass source rederivation',()=>{
 for(const mutate of [c=>c.planRecord.planCurrent=false,c=>c.planRecord.plan.knownObjectCount++,c=>c.planRecord.plan.planFingerprint='0'.repeat(64),c=>c.dispositionInput.review.requesterCurrent=false,c=>c.planRecord.agencyId=ids.other,c=>c.planRecord.recordedActorId=actor]){const c=structuredClone(context());mutate(c);bad(()=>terms(c))}
});

test('new legal holds, shared state, active documents, references and catalog drift invalidate original terms',()=>{
 const mutations=[i=>i.inventory.inventory.activeHolds.document_metadata=1,i=>i.inventory.inventory.visibility='customer',i=>i.inventory.inventory.status='available_internal',i=>i.dependencies.foreignKeys[0].onDelete='c',i=>i.review.state='requested'];
 for(const mutate of mutations){const c=context();mutate(c.dispositionInput);rehash(c.dispositionInput);bad(()=>terms(c))}
 const c=context(withObject());c.dispositionInput.inventory.inventory.objects[0].foreignExportCount=1;rehash(c.dispositionInput);bad(()=>terms(c));
});

test('every policy must be explicit, approved, current, from its own class and tenant',()=>{
 for(const which of ['blobPolicy','metadataPolicy'])for(const [key,value]of [['approved',false],['current',false],['hasLegalBasis',false],['agencyId',ids.other],['dataClass','audit_event'],['retentionDays',null],['retentionDays',0],['retentionDays',36501],['policyVersion',0]]){const c=context();c[which][key]=value;bad(()=>terms(c))}
 for(const which of ['blobPolicy','metadataPolicy']){const c=context();c[which]=null;bad(()=>terms(c))}
 const c=context();c.metadataPolicy.draftId=c.blobPolicy.draftId;bad(()=>terms(c));
});

test('blob approval must match the current inventory policy version, duration and identity exactly',()=>{
 for(const key of ['draftId','approvalId','policyVersion','retentionDays']){const c=context();c.blobPolicy[key]=typeof c.blobPolicy[key]==='number'?c.blobPolicy[key]+1:ids.other;bad(()=>terms(c))}
});

test('metadata policy amendment changes bound terms even with the same approval id supplied',()=>{
 const c=context(),s=req(c);c.metadataPolicy.policyVersion++;c.metadataPolicy.retentionDays++;assert.notEqual(terms(c).termsFingerprint,s.terms.termsFingerprint);code(()=>decide(decision(s,c)),'INELIGIBLE');assert.equal(projection(s,c).termsCurrent,false);
});

test('only the latest genuine archive transition is eligible, never observed/backfill or a caller date',()=>{
 for(const mutate of [a=>a.state='archive_observed',a=>a.latestFact.kind='archive_observed',a=>a.latestFact.origin='migration_observation',a=>a.archiveTransitionObservedAt='2026-11-17T00:00:00Z']){
  const i=fixture();mutate(i.inventory.inventory.archiveEvidence);rehash(i);bad(()=>terms(context(i)));
 }
 const c=context();c.intent.terminalKind='created_at';bad(()=>terms(c));
});

test('post-terminal content observations require another genuine terminal approval',()=>{
 const i=withObject();i.inventory.inventory.documentVersion=2;i.inventory.inventory.observations[0].documentRevision=2;rehash(i);code(()=>terms(context(i)),'INELIGIBLE');
 const c=context(withObject());assert.equal(terms(c).terminal.documentRevision,1);
});

test('future terminal revisions and records predating the selected terminal are rejected',()=>{
 const c=context();c.planRecord.recordedAt='2026-11-17T00:00:00Z';code(()=>terms(c),'INELIGIBLE');
 const i=fixture();i.inventory.inventory.archiveEvidence.latestFact.documentRevision=2;rehash(i);code(()=>terms(context(i)),'INELIGIBLE');
});

test('microseconds survive both independent UTC candidate thresholds without truncation',()=>{
 const i=fixture(),at='2026-11-18T00:00:00.123456+00:00';i.inventory.inventory.archiveEvidence.latestFact.observedAt=at;i.inventory.inventory.archiveEvidence.archiveTransitionObservedAt=at;rehash(i);const c=context(i);c.planRecord.recordedAt=at;const t=terms(c);assert.equal(t.retentionStartCandidateAt,'2026-11-18T00:00:00.123456Z');assert.equal(t.blobEligibleCandidateAt,'2027-11-18T00:00:00.123456Z');assert.equal(t.metadataReviewCandidateAt,'2027-02-16T00:00:00.123456Z');
});

test('calendar-valid UTC and exact leap-day arithmetic are required, no local clock default',()=>{
 for(const at of ['2026-02-30T00:00:00Z','2026-11-18T24:00:00Z','2026-11-18T00:00:00','2026-11-18T00:00:00-05:00','2026-11-18T00:00:60Z','0000-01-01T00:00:00Z','2026-11-18T00:00:00.1234567Z']){const c=context();c.planRecord.recordedAt=at;bad(()=>terms(c))}
 const i=fixture(),at='2024-02-28T23:59:59.999999Z';i.inventory.inventory.policy.retentionDays=1;i.inventory.inventory.archiveEvidence.latestFact.observedAt=at;i.inventory.inventory.archiveEvidence.archiveTransitionObservedAt=at;rehash(i);const c=context(i);c.planRecord.recordedAt=at;assert.equal(terms(c).blobEligibleCandidateAt,'2024-02-29T23:59:59.999999Z');
});

test('requests require a current Admin and a time at or after record creation',()=>{
 for(const [key,value]of [['principalActive',false],['membershipActive',false],['role','staff'],['agencyId',ids.other]]){const a={...first,[key]:value};code(()=>request({requestId:ids.request,termsContext:context(),termsFingerprint:terms(context()).termsFingerprint,existingRequest:null,actor:a,requestedAt:stamp}),'FORBIDDEN')}
 code(()=>request({requestId:ids.request,termsContext:context(),termsFingerprint:terms(context()).termsFingerprint,existingRequest:null,actor:first,requestedAt:'2026-11-17T23:59:59Z'}),'INELIGIBLE');
});

test('two independent Admin identities produce a historical pure consent candidate with no durable authority',()=>{
 const s=decide(decision());assert.equal(s.state,'consented_for_persistence');assert.equal(s.persistence,'not_recorded');assert.equal(s.decision.result,'approve');noAuthority(s);const v=projection(s);assert.equal(v.historicalConsent,true);assert.equal(v.consentCurrent,true);noAuthority(v);
});

test('both actor and membership must differ independently',()=>{
 for(const a of [first,{...second,membershipId:member},{...second,actorId:actor}])code(()=>decide(decision(req(),context(),{actor:a})),'NOT_INDEPENDENT');
});

test('approve rechecks requester principal, membership, role, tenant and exact identity',()=>{
 for(const a of [{...first,principalActive:false},{...first,membershipActive:false},{...first,role:'staff'},{...first,agencyId:ids.other},{...first,actorId:ids.other},{...first,membershipId:ids.other}])bad(()=>decide(decision(req(),context(),{requester:a})));
});

test('approve requires current reviewer but reject remains possible after sources become ineligible',()=>{
 code(()=>decide(decision(req(),context(),{actor:{...second,principalActive:false}})),'FORBIDDEN');const s=decide(decision(req(),null,{result:'reject',requester:null}));assert.equal(s.state,'rejected');assert.equal(projection(s,null,{requester:null}).historicalConsent,false);noAuthority(s);
});

test('stable exact decision replay preserves original timestamp and model after policy drift',()=>{
 const s=decide(decision()),replayed=decide(decision(s,null,{decidedAt:'2026-11-19T00:00:00Z',requester:null}));assert.deepEqual(replayed,s);assert.notEqual(replayed,s);
 for(const fields of [{decisionId:ids.other},{result:'reject'},{actor:{...second,actorId:ids.other}}])code(()=>decide(decision(s,context(),fields)),'CONFLICT');
});

test('revocation withdraws a pending request and fences later approval',()=>{
 const s=revoke(rev(req()));assert.equal(s.state,'revoked');assert.equal(s.decision,null);code(()=>decide(decision(s)),'REVOKED');assert.equal(projection(s).consentCurrent,false);noAuthority(s);
});

test('withdrawal after consent preserves historical approval while current consent is false',()=>{
 const approved=decide(decision()),s=revoke(rev(approved));assert.deepEqual(s.decision,approved.decision);const v=projection(s);assert.equal(v.historicalConsent,true);assert.equal(v.consentCurrent,false);assert.deepEqual(decide(decision(s,null,{requester:null,decidedAt:'2026-11-19T00:00:00Z'})),s);noAuthority(s);
});

test('any current Admin can revoke stale/rejected consent without requalifying source observations',()=>{
 const s=decide(decision(req(),null,{result:'reject',requester:null}));const revoked=revoke(rev(s,{actor:second}));assert.equal(revoked.state,'revoked');assert.equal(projection(revoked,null,{requester:null,reviewer:null}).consentCurrent,false);
});

test('same revocation identity replays original time; other actor or identity conflicts',()=>{
 const s=revoke(rev(req()));assert.deepEqual(revoke(rev(s,{revokedAt:'2026-11-19T00:00:00Z'})),s);code(()=>revoke(rev(s,{revocationId:ids.other})),'CONFLICT');code(()=>revoke(rev(s,{actor:second})),'CONFLICT');code(()=>revoke(rev(s,{actor:{...first,role:'staff'}})),'FORBIDDEN');
});

test('state transitions never invent pre-request or pre-decision events even one microsecond early',()=>{
 const s=req();code(()=>decide(decision(s,context(),{decidedAt:'2026-11-17T23:59:59.999999Z'})),'INELIGIBLE');code(()=>revoke(rev(s,{revokedAt:'2026-11-17T23:59:59.999999Z'})),'INELIGIBLE');const d=decide(decision(s,context(),{decidedAt:'2026-11-18T00:00:00.000001Z'}));code(()=>revoke(rev(d)),'INELIGIBLE');
});

test('current projection degrades after either participant is revoked without deleting historical consent',()=>{
 const s=decide(decision());for(const fields of [{requester:{...first,principalActive:false}},{reviewer:{...second,membershipActive:false}},{reviewer:null},{requester:{...first,actorId:ids.other}}]){const v=projection(s,context(),fields);assert.equal(v.historicalConsent,true);assert.equal(v.participantsCurrent,false);assert.equal(v.consentCurrent,false)}code(()=>projection(s,context(),{actor:{...first,membershipActive:false}}),'FORBIDDEN');
});

test('stale sources preserve historical consent, never imply continued consent or effect authority',()=>{
 const c=context(),s=decide(decision(req(c),c));c.planRecord.planCurrent=false;const v=projection(s,c);assert.equal(v.historicalConsent,true);assert.equal(v.termsCurrent,false);assert.equal(v.consentCurrent,false);noAuthority(v);
});

test('forged hashes, added fields, flags and impossible states are rejected even after resigning',()=>{
 const source=structuredClone(decide(decision()));bad(()=>projection({...source,modelFingerprint:'0'.repeat(64)}));for(const mutate of [s=>s.executionAllowed=true,s=>s.durableAuthorization=true,s=>s.state='requested',s=>s.decision.reviewer.actorId=s.requester.actorId,s=>s.terms.metadataErasureAllowed=true,s=>s.terms.policies.metadata.retentionDays=1,s=>s.pretendPersisted=true]){const s=structuredClone(source);mutate(s);bad(()=>projection(resign(s)))}
});

test('terms fingerprints and candidate date arithmetic are independently checked in historical projections',()=>{
 for(const mutate of [t=>t.blobEligibleCandidateAt=t.retentionStartCandidateAt,t=>t.retentionClock='trusted',t=>t.policies.metadata.approvalId=t.policies.blob.approvalId,t=>t.terminal.kind='created_at']){const s=structuredClone(req());mutate(s.terms);s.terms=resign(s.terms,'termsFingerprint');bad(()=>projection(resign(s)))}
});

test('all outputs are detached and recursively frozen, input mutation cannot rewrite past consent',()=>{
 const c=context(),s=req(c);c.metadataPolicy.retentionDays=123;assert.equal(s.terms.policies.metadata.retentionDays,90);for(const value of [s,s.terms,s.terms.policies,s.terms.policies.blob,s.requester,s.terms.requirements])assert.ok(Object.isFrozen(value));assert.throws(()=>{s.terms.policies.blob.retentionDays=1});
});

test('data boundary rejects accessors without executing them, prototypes, aliases and cycles',()=>{
 let called=0;const c=context();Object.defineProperty(c,'intent',{enumerable:true,get(){called++;return {}}});bad(()=>terms(c));assert.equal(called,0);
 const cyclic=context();cyclic.extra=cyclic;bad(()=>terms(cyclic));const proto=context();Object.setPrototypeOf(proto.intent,{inherited:true});bad(()=>terms(proto));const alias=context();alias.metadataPolicy=alias.blobPolicy;bad(()=>terms(alias));
});

test('unknown fields and malformed identities fail at every pure command boundary',()=>{
 bad(()=>request({requestId:ids.request,termsContext:context(),termsFingerprint:terms(context()).termsFingerprint,existingRequest:null,actor:first,requestedAt:stamp,extra:true}));bad(()=>decide({...decision(),extra:true}));bad(()=>revoke({...rev(req()),extra:true}));bad(()=>project({request:req(),termsContext:context(),requester:first,reviewer:second,actor:first,extra:true}));bad(()=>decide(decision(req(),context(),{decisionId:'unsafe'})));
});


test('request confirmation binds the preview terms fingerprint, including metadata policy version',()=>{
 const c=context(),preview=terms(c);c.metadataPolicy.policyVersion++;
 code(()=>request({requestId:ids.request,termsContext:c,termsFingerprint:preview.termsFingerprint,existingRequest:null,actor:first,requestedAt:stamp}),'CONTEXT_CHANGED');
});

test('request replay is identity and terms bound, preserves original state/time despite source loss',()=>{
 const original=revoke(rev(decide(decision()))),args={requestId:ids.request,termsContext:null,termsFingerprint:original.terms.termsFingerprint,existingRequest:original,actor:first,requestedAt:'2026-11-19T00:00:00Z'};
 assert.deepEqual(request(args),original);
 for(const fields of [{requestId:ids.other},{termsFingerprint:'0'.repeat(64)},{actor:second}])code(()=>request({...args,...fields}),'CONFLICT');
 code(()=>request({...args,actor:{...first,principalActive:false}}),'FORBIDDEN');
});

test('shared identity arguments are valid without accepting accessors at the command root',()=>{
 const args=decision();args.actor=first;args.requester=first;code(()=>decide(args),'NOT_INDEPENDENT');
 let invoked=0;Object.defineProperty(args,'actor',{enumerable:true,get(){invoked++;return second}});bad(()=>decide(args));assert.equal(invoked,0);
});

test('policy maximum is explicit, date overflow rejects rather than wrapping beyond supported UTC years',()=>{
 const i=fixture(),at='9999-12-31T23:59:59.999999Z';i.inventory.inventory.archiveEvidence.latestFact.observedAt=at;i.inventory.inventory.archiveEvidence.archiveTransitionObservedAt=at;rehash(i);const c=context(i);c.planRecord.recordedAt=at;bad(()=>terms(c));
 const normal=context();normal.metadataPolicy.retentionDays=36500;assert.equal(terms(normal).metadataReviewCandidateAt,'2126-10-25T00:00:00.000000Z');
});

test('JSON round trip retains six-digit terms, immutable history and every authority remains false',()=>{
 const s=JSON.parse(JSON.stringify(revoke(rev(decide(decision()))))),v=projection(s);assert.equal(v.request.state,'revoked');assert.equal(v.historicalConsent,true);noAuthority(v);noAuthority(v.request);noAuthority(v.request.terms);
});


test('invalid dependency payloads expose only the consent boundary error and no source exception detail',()=>{
 const c=context();c.dispositionInput.inventory.fingerprint='0'.repeat(64);
 assert.throws(()=>terms(c),e=>e.code==='DOCUMENT_FAMILY_AUTHORIZATION_INVALID'&&e.message==='Document family consent model is unavailable.'&&!e.cause);
});
