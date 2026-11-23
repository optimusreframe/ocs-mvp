import test from 'node:test';
import assert from 'node:assert/strict';
import { ATTACHMENT_QUARANTINE_ANNOTATIONS_KEY, ATTACHMENT_QUARANTINE_DEMO_KEY, associateAttachmentClassificationDemo, associateServerAttachmentClassificationDemo, beginAttachmentClaimDocumentRegistrationDemo, beginServerAttachmentClaimDocumentRegistrationDemo, cleanupSoftDeletedAttachmentQuarantineAssociationDemo, clearAttachmentClassificationAssociationDemo, clearServerAttachmentClassificationAssociationDemo, completeAttachmentClaimDocumentRegistrationDemo, completeServerAttachmentClaimDocumentRegistrationDemo, createAttachmentClassificationDraft, createAttachmentQuarantineDemo, createAttachmentQuarantineAgencyStorage, deleteAttachmentQuarantineDemo, getAttachmentQuarantineAnnotation, listAttachmentQuarantineAnnotationIds, listAttachmentQuarantineDemo, listIntakeLinkedAttachmentDemo, recordAttachmentScannerSimulation, reconcileSoftDeletedAttachmentQuarantineAssociationsDemo, reviewAttachmentClassificationDraft } from './attachment-quarantine-demo.js';
import { EMAIL_INTAKE_DRAFTS_KEY, saveEmailIntakeDraft } from './email-intake-drafts.js';

const evaluation={accepted:true,reason:'accepted',policyVersion:1,metadataOnly:true,externalServices:false};
const metadata={category:'policy_documents',fileName:'policy-demo.pdf',mediaType:'application/pdf',sizeBytes:1024};
function memoryStorage(){const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key),values}}

test('quarantine agency storage keeps records and annotations isolated and does not adopt legacy data',()=>{
  const base=memoryStorage();const agencyA=createAttachmentQuarantineAgencyStorage(base,'agency-a'),agencyB=createAttachmentQuarantineAgencyStorage(base,'agency-b');
  createAttachmentQuarantineDemo({metadata,evaluation,storage:agencyA,makeId:()=> 'quarantine-a'});
  assert.equal(listAttachmentQuarantineDemo(agencyA).length,1);assert.equal(listAttachmentQuarantineDemo(agencyB).length,0);
  base.setItem(ATTACHMENT_QUARANTINE_DEMO_KEY,JSON.stringify([{id:'legacy-private',fileName:'legacy-demo.pdf',simulationOnly:true}]));
  assert.equal(listAttachmentQuarantineDemo(agencyA).length,1);assert.equal(listAttachmentQuarantineDemo(agencyB).length,0);
  assert.equal(base.values.has(`${ATTACHMENT_QUARANTINE_DEMO_KEY}:agency-a`),true);
  assert.equal(base.values.has(`${ATTACHMENT_QUARANTINE_DEMO_KEY}:agency-b`),false);
  assert.throws(()=>createAttachmentQuarantineAgencyStorage(base,''),/agencia activa/);
});

test('corrupt or inaccessible quarantine collections fail closed without replacing saved bytes',()=>{
  for(const raw of ['{broken',JSON.stringify([{id:'row-without-simulation-marker',fileName:'policy-demo.pdf'}])]){
    const storage=memoryStorage();storage.setItem(ATTACHMENT_QUARANTINE_DEMO_KEY,raw);
    assert.throws(()=>listAttachmentQuarantineDemo(storage),/no se sobrescribieron sus datos/);
    assert.throws(()=>createAttachmentQuarantineDemo({metadata,evaluation,storage,makeId:()=> 'replacement'}),/no se sobrescribieron sus datos/);
    assert.equal(storage.getItem(ATTACHMENT_QUARANTINE_DEMO_KEY),raw);
  }
  let writes=0;const unavailable={getItem(){throw new Error('storage denied')},setItem(){writes++},removeItem(){}};
  assert.throws(()=>listAttachmentQuarantineDemo(unavailable),/no se guardó ningún cambio/);
  assert.throws(()=>createAttachmentQuarantineDemo({metadata,evaluation,storage:unavailable}),/no se guardó ningún cambio/);
  assert.equal(writes,0);
});

test('corrupt local annotation ledger cannot be interpreted as empty or overwritten',()=>{
  for(const raw of ['{broken','[]','{"record":null}']){
    const storage=memoryStorage();storage.setItem(ATTACHMENT_QUARANTINE_ANNOTATIONS_KEY,raw);
    assert.throws(()=>getAttachmentQuarantineAnnotation('record',storage),/anotaciones locales|registro local de asociaciones/);
    assert.throws(()=>associateServerAttachmentClassificationDemo({id:'record',category:'policy_documents',status:'classification_approved_local'},{id:'email-demo-intake-a',sourceMessageId:'email-demo-intake-a',scopeKey:'agency-a',status:'pending_classification',reviewStatus:'local_draft',fields:{displayName:'Synthetic'}},{storage,scopeKey:'agency-a'}),/anotaciones locales|registro local de asociaciones/);
    assert.equal(storage.getItem(ATTACHMENT_QUARANTINE_ANNOTATIONS_KEY),raw);
  }
});

test('synthetic metadata creates a local quarantine item without a file or real scan',()=>{
  const storage=memoryStorage();
  const item=createAttachmentQuarantineDemo({metadata,evaluation,storage,now:()=> '2026-11-03T12:00:00.000Z',makeId:()=> 'quarantine-demo-1'});
  assert.equal(item.id,'quarantine-demo-1');assert.equal(item.status,'quarantine_pending_simulation');assert.equal(item.scannerEvidence,'none');assert.equal(item.scannerResult,'not_run');assert.equal(item.containsFileBytes,false);assert.equal(item.simulationOnly,true);
  assert.equal(listAttachmentQuarantineDemo(storage)[0].fileName,'policy-demo.pdf');
  assert.ok(storage.values.has(ATTACHMENT_QUARANTINE_DEMO_KEY));
  assert.throws(()=>createAttachmentQuarantineDemo({metadata:{...metadata,file:new Blob(['synthetic'])},evaluation,storage}),/no se aceptan archivos ni bytes/);
  assert.throws(()=>createAttachmentQuarantineDemo({metadata:{...metadata,fileName:'../policy.pdf'},evaluation,storage}),/nombres de archivo ficticios predefinidos/);
  assert.throws(()=>createAttachmentQuarantineDemo({metadata:{...metadata,fileName:'Alex-Rivera-claim-2026.pdf'},evaluation,storage}),/nombres de archivo ficticios predefinidos/);
  assert.throws(()=>createAttachmentQuarantineDemo({metadata,storage}),/resultado de política del servidor/);
});

test('policy rejection stays out of scan simulation and is deletable locally',()=>{
  const storage=memoryStorage();
  const item=createAttachmentQuarantineDemo({metadata:{...metadata,category:'photos'},evaluation:{...evaluation,accepted:false,reason:'extension'},storage,makeId:()=> 'rejected-demo'});
  assert.equal(item.status,'rejected_by_policy');assert.equal(item.evaluation.reason,'extension');
  assert.throws(()=>recordAttachmentScannerSimulation(item.id,'clean',{storage}),/Solo una entrada aceptada/);
  assert.equal(deleteAttachmentQuarantineDemo(item.id,storage),true);assert.equal(listAttachmentQuarantineDemo(storage).length,0);
  assert.equal(deleteAttachmentQuarantineDemo(item.id,storage),false);
});

test('quarantine demo records the server policy version and deduplicates only within that version',()=>{
  const storage=memoryStorage(),serverEvaluation={accepted:true,reason:'accepted',policyVersion:7,metadataOnly:true,externalServices:false};
  const first=createAttachmentQuarantineDemo({metadata,evaluation:serverEvaluation,storage,makeId:()=> 'server-evaluated-1'});
  assert.equal(first.status,'quarantine_pending_simulation');assert.equal(first.evaluation.policyVersion,7);
  const sameVersion=createAttachmentQuarantineDemo({metadata,evaluation:serverEvaluation,storage,makeId:()=> 'not-created'});
  assert.equal(sameVersion.duplicate,true);assert.equal(sameVersion.id,first.id);
  const refreshed=createAttachmentQuarantineDemo({metadata,evaluation:{...evaluation,accepted:false,reason:'disabled',policyVersion:8},storage,makeId:()=> 'server-evaluated-2'});
  assert.equal(refreshed.duplicate,undefined);assert.equal(refreshed.status,'rejected_by_policy');assert.equal(refreshed.evaluation.policyVersion,8);
  assert.throws(()=>createAttachmentQuarantineDemo({metadata,evaluation:{...evaluation,externalServices:true},storage}),/contrato/);
});

test('scanner outcomes are explicitly simulated and only a simulated clean result can create a review draft',()=>{
  const storage=memoryStorage();
  const item=createAttachmentQuarantineDemo({metadata,evaluation,storage,makeId:()=> 'clean-demo'});
  const clean=recordAttachmentScannerSimulation(item.id,'clean',{storage});
  assert.equal(clean.status,'scanner_clean_simulated');assert.equal(clean.scannerEvidence,'simulation_only');
  const draft=createAttachmentClassificationDraft(item.id,{storage,makeId:()=> 'classification-demo'});
  assert.equal(draft.status,'classification_draft');
  assert.deepEqual(draft.classificationDraft,{id:'classification-demo',category:'policy_documents',status:'pending_human_review',clientId:null,claimId:null,externalServices:false});
  assert.equal(createAttachmentClassificationDraft(item.id,{storage}).id,draft.id);
  const rejected=recordAttachmentScannerSimulation((createAttachmentQuarantineDemo({metadata:{...metadata,fileName:'estimate-demo.pdf'},evaluation,storage,makeId:()=> 'rejected-scan-demo'})).id,'rejected',{storage});
  assert.equal(rejected.status,'scanner_rejected_simulated');assert.equal(rejected.scannerEvidence,'simulation_only');
  assert.throws(()=>recordAttachmentScannerSimulation(item.id,'clean',{storage}),/Solo una entrada aceptada/);
  assert.throws(()=>createAttachmentClassificationDraft(rejected.id,{storage}),/resultado limpio simulado/);
});

test('repeated metadata is deduplicated locally and human review is terminal and idempotent',()=>{
  const storage=memoryStorage();
  const first=createAttachmentQuarantineDemo({metadata,evaluation,storage,makeId:()=> 'dedupe-demo'});
  const repeated=createAttachmentQuarantineDemo({metadata,evaluation,storage,makeId:()=> 'must-not-be-created'});
  assert.equal(repeated.duplicate,true);
  assert.equal(repeated.id,first.id);
  assert.equal(listAttachmentQuarantineDemo(storage).length,1);
  recordAttachmentScannerSimulation(first.id,'clean',{storage});
  createAttachmentClassificationDraft(first.id,{storage,makeId:()=> 'classification-demo'});
  const approved=reviewAttachmentClassificationDraft(first.id,'approve',{storage,now:()=> '2026-11-03T13:00:00.000Z'});
  assert.equal(approved.status,'classification_approved_local');
  assert.equal(approved.classificationDraft.clientId,null);
  assert.equal(approved.classificationDraft.claimId,null);
  assert.equal(approved.classificationDraft.status,'approved_local');
  assert.equal(reviewAttachmentClassificationDraft(first.id,'approve',{storage}).status,'classification_approved_local');
  assert.throws(()=>reviewAttachmentClassificationDraft(first.id,'reject',{storage}),/terminal/);
  assert.throws(()=>reviewAttachmentClassificationDraft(first.id,'apply',{storage}),/debe ser aprobar o rechazar/);
});

test('approved attachment classification links only to a local synthetic intake draft and can be unlinked',()=>{
  const storage=memoryStorage();
  const intake=saveEmailIntakeDraft({sourceMessageId:'email-demo-new-lead-form',sourceTitle:'New lead form · synthetic',storage,fields:{displayName:'Jordan Sample',addressLine1:'418 Demo Lakeview Road',city:'Winter Park',region:'FL',postalCode:'32789',lossType:'water',lossDate:'2026-10-17'},makeId:()=> 'intake-demo-1'});
  const item=createAttachmentQuarantineDemo({metadata,evaluation,storage,makeId:()=> 'association-demo-1'});
  recordAttachmentScannerSimulation(item.id,'clean',{storage});createAttachmentClassificationDraft(item.id,{storage});
  assert.throws(()=>associateAttachmentClassificationDemo(item.id,intake,{storage}),/Aprueba primero/);
  reviewAttachmentClassificationDraft(item.id,'approve',{storage});
  assert.throws(()=>associateAttachmentClassificationDemo(item.id,{...intake,id:'intake-real-1',sourceMessageId:'gmail-123'},{storage}),/borrador local de inbox/);
  const associated=associateAttachmentClassificationDemo(item.id,intake,{storage,now:()=> '2026-11-03T14:00:00.000Z'});
  assert.equal(associated.status,'classification_associated_demo');
  assert.deepEqual(associated.classificationDraft.intakeDraft,{id:'intake-demo-1',sourceMessageId:'email-demo-new-lead-form',displayName:'Jordan Sample',scopeKey:intake.scopeKey});
  assert.equal(associated.classificationDraft.clientId,null);assert.equal(associated.classificationDraft.claimId,null);
  assert.equal(listIntakeLinkedAttachmentDemo(intake.id,storage).length,1);
  assert.equal(listIntakeLinkedAttachmentDemo(intake.id,storage,'other-agency').length,0);
  assert.equal(associateAttachmentClassificationDemo(item.id,intake,{storage}).status,'classification_associated_demo');
  const unlinked=clearAttachmentClassificationAssociationDemo(item.id,{storage});
  assert.equal(unlinked.status,'classification_approved_local');assert.equal('intakeDraft' in unlinked.classificationDraft,false);
  assert.equal(listIntakeLinkedAttachmentDemo(intake.id,storage).length,0);
  assert.equal(JSON.parse(storage.getItem(EMAIL_INTAKE_DRAFTS_KEY)).length,1);
  assert.throws(()=>clearAttachmentClassificationAssociationDemo(item.id,{storage}),/No existe una asociación/);
});

test('approved classification creates a claim-document request that is bound to one claim and safely retryable',()=>{
  const storage=memoryStorage(),claimId='11111111-1111-4111-8111-111111111111',otherClaimId='22222222-2222-4222-8222-222222222222',documentId='33333333-3333-4333-8333-333333333333';
  const item=createAttachmentQuarantineDemo({metadata,evaluation,storage,makeId:()=> 'quarantine-metadata-only'});
  assert.throws(()=>beginAttachmentClaimDocumentRegistrationDemo(item.id,claimId,{storage}),/Aprueba primero/);
  recordAttachmentScannerSimulation(item.id,'clean',{storage});createAttachmentClassificationDraft(item.id,{storage});reviewAttachmentClassificationDraft(item.id,'approve',{storage});
  const pending=beginAttachmentClaimDocumentRegistrationDemo(item.id,claimId,{storage,now:()=> '2026-11-03T15:00:00.000Z'});
  assert.equal(pending.documentRegistration.claimId,claimId);assert.equal(pending.documentRegistration.status,'pending');assert.equal(pending.documentRegistration.idempotencyKey,'email-attachment-demo-quarantine-metadata-only');
  assert.equal(beginAttachmentClaimDocumentRegistrationDemo(item.id,claimId,{storage}).documentRegistration.idempotencyKey,pending.documentRegistration.idempotencyKey,'retry keeps the same server idempotency key');
  assert.throws(()=>beginAttachmentClaimDocumentRegistrationDemo(item.id,otherClaimId,{storage}),/otro claim/);
  const completed=completeAttachmentClaimDocumentRegistrationDemo(item.id,{claimId,documentId,storage,now:()=> '2026-11-03T15:01:00.000Z'});
  assert.equal(completed.documentRegistration.status,'registered_metadata_only');assert.equal(completed.documentRegistration.documentId,documentId);
  assert.equal(completeAttachmentClaimDocumentRegistrationDemo(item.id,{claimId,documentId,storage}).documentRegistration.status,'registered_metadata_only','completion replay is idempotent');
  assert.throws(()=>completeAttachmentClaimDocumentRegistrationDemo(item.id,{claimId,documentId:'44444444-4444-4444-8444-444444444444',storage}),/ya no coincide/);
});

test('server-backed quarantine keeps inbox and document associations in a separate local annotation ledger',()=>{
  const storage=memoryStorage(),quarantineId='51111111-1111-4111-8111-111111111111',claimId='61111111-1111-4111-8111-111111111111',documentId='71111111-1111-4111-8111-111111111111';
  const intake=saveEmailIntakeDraft({sourceMessageId:'email-demo-new-lead-form',sourceTitle:'Synthetic intake',storage,fields:{displayName:'Jordan Sample',addressLine1:'418 Demo Lakeview Road',city:'Winter Park',region:'FL',postalCode:'32789',lossType:'water',lossDate:'2026-10-17'},makeId:()=> 'email-demo-intake-1'});
  const record={id:quarantineId,category:'policy_documents',status:'classification_approved_local'};
  assert.throws(()=>associateServerAttachmentClassificationDemo({...record,status:'classification_draft'},intake,{storage}),/Aprueba primero/);
  const linked=associateServerAttachmentClassificationDemo(record,intake,{storage});assert.equal(linked.intakeDraft.id,intake.id);assert.equal(linked.externalServices,false);
  assert.equal(listIntakeLinkedAttachmentDemo(intake.id,storage,intake.scopeKey)[0].id,quarantineId);
  const pending=beginServerAttachmentClaimDocumentRegistrationDemo(quarantineId,record.category,claimId,{storage});assert.equal(pending.documentRegistration.idempotencyKey,`email-attachment-demo-${quarantineId}`);
  assert.throws(()=>beginServerAttachmentClaimDocumentRegistrationDemo(quarantineId,record.category,'81111111-1111-4111-8111-111111111111',{storage}),/otro claim/);
  const complete=completeServerAttachmentClaimDocumentRegistrationDemo(quarantineId,{claimId,documentId,storage});assert.equal(complete.documentRegistration.status,'registered_metadata_only');
  assert.equal(completeServerAttachmentClaimDocumentRegistrationDemo(quarantineId,{claimId,documentId,storage}).documentRegistration.documentId,documentId);
  assert.ok(storage.values.has(ATTACHMENT_QUARANTINE_ANNOTATIONS_KEY));assert.equal(storage.values.has(ATTACHMENT_QUARANTINE_DEMO_KEY),false,'the server lifecycle is not copied into the local lifecycle store');
  assert.equal(cleanupSoftDeletedAttachmentQuarantineAssociationDemo({...record,status:'classification_approved_local'},{storage}).intakeDraft.id,intake.id,'a non-terminal record keeps its inbox association');
  const deletedAnnotation=cleanupSoftDeletedAttachmentQuarantineAssociationDemo({...record,status:'deleted_local'},{storage});
  assert.equal(deletedAnnotation.intakeDraft,undefined,'soft-deleted quarantine is no longer projected into inbox');
  assert.equal(deletedAnnotation.documentRegistration.documentId,documentId,'the separate metadata-only claim document remains linked');
  assert.deepEqual(listIntakeLinkedAttachmentDemo(intake.id,storage,intake.scopeKey),[]);
  assert.equal(cleanupSoftDeletedAttachmentQuarantineAssociationDemo({...record,status:'deleted_local'},{storage}).documentRegistration.documentId,documentId,'cleanup replay is idempotent');
});

test('server-backed intake annotations are visible only to their agency scope',()=>{
  const storage=memoryStorage(),id='53111111-1111-4111-8111-111111111111',intake={id:'email-demo-intake-a',scopeKey:'agency-a',sourceMessageId:'email-demo-intake-a',status:'pending_classification',reviewStatus:'local_draft',fields:{displayName:'Synthetic Agency A'}};
  const record={id,category:'policy_documents',status:'classification_approved_local'};
  associateServerAttachmentClassificationDemo(record,intake,{storage,scopeKey:'agency-a'});
  assert.equal(listIntakeLinkedAttachmentDemo(intake.id,storage,'agency-a')[0].id,id);
  assert.deepEqual(listIntakeLinkedAttachmentDemo(intake.id,storage,'agency-b'),[]);
  assert.throws(()=>clearServerAttachmentClassificationAssociationDemo(id,{storage,scopeKey:'agency-b'}),/otra agencia/);
  clearServerAttachmentClassificationAssociationDemo(id,{storage,scopeKey:'agency-a'});
  assert.deepEqual(listIntakeLinkedAttachmentDemo(intake.id,storage,'agency-a'),[]);
});

test('server-backed document registration is fenced to the agency and actor context that began it',()=>{
  const storage=memoryStorage(),quarantineId='52111111-1111-4111-8111-111111111111',claimId='62111111-1111-4111-8111-111111111111',documentId='72111111-1111-4111-8111-111111111111';
  const pending=beginServerAttachmentClaimDocumentRegistrationDemo(quarantineId,'policy_documents',claimId,{storage,scopeKey:'actor-a|agency-a|Admin'});
  assert.equal(pending.documentRegistration.scopeKey,'actor-a|agency-a|Admin');
  assert.throws(()=>beginServerAttachmentClaimDocumentRegistrationDemo(quarantineId,'policy_documents',claimId,{storage,scopeKey:'actor-b|agency-b|Admin'}),/otra agencia o sesión/);
  assert.throws(()=>completeServerAttachmentClaimDocumentRegistrationDemo(quarantineId,{claimId,documentId,storage,scopeKey:'actor-b|agency-b|Admin'}),/contexto de agencia o sesión cambió/);
  const completed=completeServerAttachmentClaimDocumentRegistrationDemo(quarantineId,{claimId,documentId,storage,scopeKey:'actor-a|agency-a|Admin'});
  assert.equal(completed.documentRegistration.status,'registered_metadata_only');
  assert.equal(completed.documentRegistration.documentId,documentId);
});

test('refresh reconciliation clears only tenant-returned tombstone links and retains document registrations',async()=>{
  const storage=memoryStorage(),active='51111111-1111-4111-8111-111111111111',deleted='61111111-1111-4111-8111-111111111111',other='71111111-1111-4111-8111-111111111111';
  const fixture={intakeDraft:{id:'email-demo-intake-1',sourceMessageId:'email-demo-new-lead-form',displayName:'Synthetic intake'},documentRegistration:{claimId:'81111111-1111-4111-8111-111111111111',documentId:'91111111-1111-4111-8111-111111111111'},externalServices:false};
  storage.setItem(ATTACHMENT_QUARANTINE_ANNOTATIONS_KEY,JSON.stringify({[active]:fixture,[deleted]:fixture,[other.replaceAll('-','')]:fixture}));
  assert.deepEqual(listAttachmentQuarantineAnnotationIds(storage),[active,deleted],'only UUID records with a local intake association are reconciled');
  const calls=[];const count=await reconcileSoftDeletedAttachmentQuarantineAssociationsDemo({storage,listDeletedRecords:async ids=>{calls.push(ids);return {items:[{id:deleted,status:'deleted_local'}],nextCursor:null,externalServices:false}}});
  assert.equal(count,1);assert.deepEqual(calls,[[active,deleted]]);
  assert.equal(getAttachmentQuarantineAnnotation(active,storage).intakeDraft.id,fixture.intakeDraft.id,'active tenant annotations remain intact');
  assert.equal(getAttachmentQuarantineAnnotation(deleted,storage).intakeDraft,undefined,'the returned tombstone link is removed');
  assert.equal(getAttachmentQuarantineAnnotation(deleted,storage).documentRegistration.documentId,fixture.documentRegistration.documentId,'document registration is retained');
  await assert.rejects(reconcileSoftDeletedAttachmentQuarantineAssociationsDemo({storage,listDeletedRecords:async()=>({items:[],nextCursor:'unexpected',externalServices:false})}),/inválida/);
});
