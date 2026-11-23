import test from 'node:test';
import assert from 'node:assert/strict';
import { createAttachmentQuarantineRecord, transitionAttachmentQuarantineRecord, validateAttachmentQuarantineMetadata } from '../src/attachment-quarantine.js';

const actorId='11111111-1111-4111-8111-111111111111';
const agencyId='22222222-2222-4222-8222-222222222222';
const input={category:'policy_documents',fileName:'policy-demo.pdf',mediaType:'application/pdf',sizeBytes:2048,policyVersion:3,policyAccepted:true,externalServices:false,containsFileBytes:false};
const context={id:'33333333-3333-4333-8333-333333333333',agencyId,actorId,now:()=>Date.parse('2026-11-03T12:00:00.000Z')};

test('attachment quarantine accepts only bounded synthetic metadata and records no content',()=>{
  const record=createAttachmentQuarantineRecord(input,context);
  assert.equal(record.status,'quarantine_pending_simulation');assert.equal(record.policyVersion,3);assert.equal(record.containsFileBytes,false);assert.equal(record.externalServices,false);assert.equal(record.terminalAt,null);
  assert.throws(()=>validateAttachmentQuarantineMetadata({...input,fileName:'Alex-Rivera-claim-2026.pdf'}),/synthetic fixture/);
  assert.throws(()=>validateAttachmentQuarantineMetadata({...input,sizeBytes:10_485_761}),/demo limit/);
  assert.throws(()=>createAttachmentQuarantineRecord({...input,containsFileBytes:true},context),/metadata-only/);
  assert.throws(()=>createAttachmentQuarantineRecord({...input,externalServices:true},context),/metadata-only/);
});

test('attachment quarantine lifecycle is versioned, human-reviewed and terminal on rejection',()=>{
  let record=createAttachmentQuarantineRecord(input,context);
  record=transitionAttachmentQuarantineRecord(record,{type:'simulate_scan',outcome:'clean'},{actorId,now:context.now});
  assert.equal(record.status,'scanner_clean_simulated');assert.equal(record.scannerEvidence,'simulation_only');assert.equal(record.version,2);
  record=transitionAttachmentQuarantineRecord(record,{type:'create_classification_draft'},{actorId,now:context.now});
  assert.equal(record.status,'classification_draft');assert.equal(record.classificationDraftStatus,'pending_human_review');
  record=transitionAttachmentQuarantineRecord(record,{type:'review_classification',decision:'reject'},{actorId,now:context.now});
  assert.equal(record.status,'classification_rejected_local');assert.equal(record.terminalAt,'2026-11-03T12:00:00.000Z');
  assert.throws(()=>transitionAttachmentQuarantineRecord(record,{type:'review_classification',decision:'approve'},{actorId,now:context.now}),/not allowed/);
});

test('attachment quarantine cannot simulate a scan without pending state or create a draft without clean simulation',()=>{
  const pending=createAttachmentQuarantineRecord(input,context);
  assert.throws(()=>transitionAttachmentQuarantineRecord(pending,{type:'simulate_scan',outcome:'infected'},{actorId,now:context.now}),/not allowed/);
  assert.throws(()=>transitionAttachmentQuarantineRecord(pending,{type:'create_classification_draft'},{actorId,now:context.now}),/not allowed/);
  const rejected=transitionAttachmentQuarantineRecord(pending,{type:'simulate_scan',outcome:'rejected'},{actorId,now:context.now});
  assert.equal(rejected.terminalAt,'2026-11-03T12:00:00.000Z');
  assert.throws(()=>transitionAttachmentQuarantineRecord(rejected,{type:'create_classification_draft'},{actorId,now:context.now}),/not allowed/);
});

test('attachment quarantine deletion is a versioned terminal state and cannot be repeated',()=>{
  const pending=createAttachmentQuarantineRecord(input,context);
  const deleted=transitionAttachmentQuarantineRecord(pending,{type:'delete'},{actorId,now:context.now});
  assert.equal(deleted.status,'deleted_local');assert.equal(deleted.version,2);assert.equal(deleted.terminalAt,'2026-11-03T12:00:00.000Z');
  assert.throws(()=>transitionAttachmentQuarantineRecord(deleted,{type:'delete'},{actorId,now:context.now}),/not allowed/);
});
