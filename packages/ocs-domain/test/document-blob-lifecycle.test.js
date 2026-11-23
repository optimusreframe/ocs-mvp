import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateDocumentBlobDeletionCandidate, transitionDocumentBlobDeletionIntent } from '../src/document-blob-lifecycle.js';

const document={id:'doc_01',agencyId:'agency_01',status:'archived',scanStatus:'clean',visibility:'internal',storageKey:'agency_01/doc_01/hash.pdf',contentSha256:'a'.repeat(64),byteSize:12,version:4,hasTemplateProvenance:true};
const policy={dataClass:'document_blob',status:'active',version:3,retentionDays:30,legalBasis:'approved schedule',createdBy:'admin_creator',updatedBy:'admin_editor'};
const approval={id:'approval_01',dataClass:'document_blob',policyVersion:3,approvedBy:'admin_reviewer',isCurrent:true};

test('blob deletion candidate requires archived clean internal bytes, active policy, independent current approval, hold clearance, and exact object version',()=>{
  const input={document,policy,approval,retentionStartedAt:'2020-01-01T00:00:00Z',objectVersion:'object-v4',preserveLineage:true,now:'2026-01-01T00:00:00Z'};
  const allowed=evaluateDocumentBlobDeletionCandidate(input);
  assert.equal(allowed.eligible,true);
  assert.deepEqual(allowed.snapshot,{documentId:'doc_01',agencyId:'agency_01',storageKey:document.storageKey,objectVersion:'object-v4',contentSha256:'a'.repeat(64),byteSize:12,documentVersion:4,policyVersion:3,approvalId:'approval_01',approvalVersion:3,preserveLineage:true});
  assert.equal(evaluateDocumentBlobDeletionCandidate({...input,hasLegalHold:true}).reason,'legal_hold');
  assert.equal(evaluateDocumentBlobDeletionCandidate({...input,objectVersion:null}).reason,'object_version_unavailable');
  assert.equal(evaluateDocumentBlobDeletionCandidate({...input,preserveLineage:false}).reason,'lineage_disposition_required');
  assert.equal(evaluateDocumentBlobDeletionCandidate({...input,approval:{...approval,isCurrent:false}}).reason,'independent_current_approval_required');
  assert.equal(evaluateDocumentBlobDeletionCandidate({...input,policy:{...policy,status:'draft'}}).reason,'policy_not_active');
  assert.equal(evaluateDocumentBlobDeletionCandidate({...input,document:{...document,status:'available_internal'}}).reason,'document_not_archived_clean_internal');
});

test('intent lifecycle uses versioned lease fences, makes ambiguous storage outcomes reconcile-only, and preserves irreversible receipts',()=>{
  const pending={id:'intent_01',documentId:'doc_01',status:'pending',version:1,fence:0,objectVersion:'object-v4',contentSha256:'a'.repeat(64),preserveLineage:true};
  const leased=transitionDocumentBlobDeletionIntent(pending,{type:'lease',expectedVersion:1,workerId:'worker_01',fence:1,now:'2026-01-01T00:00:00Z',leaseUntil:'2026-01-01T00:01:00Z'});
  assert.equal(leased.status,'leased');
  const ambiguous=transitionDocumentBlobDeletionIntent(leased,{type:'retry',expectedVersion:2,workerId:'worker_01',fence:1,now:'2026-01-01T00:00:30Z',outcome:'ambiguous'});
  assert.equal(ambiguous.status,'reconcile_required');
  assert.throws(()=>transitionDocumentBlobDeletionIntent(ambiguous,{type:'lease',expectedVersion:3,workerId:'worker_02',fence:2,now:'2026-01-01T00:01:00Z',leaseUntil:'2026-01-01T00:02:00Z'}),/not allowed/);
  const confirmedPresent=transitionDocumentBlobDeletionIntent(ambiguous,{type:'retry',expectedVersion:3,outcome:'still_present',objectVersion:'object-v4',now:'2026-01-01T00:00:50Z',retryAt:'2026-01-01T00:01:00Z'});
  assert.equal(confirmedPresent.status,'retry_wait');
  const reclaimed=transitionDocumentBlobDeletionIntent({...leased,leaseUntil:'2026-01-01T00:00:29Z',version:2},{type:'lease',expectedVersion:2,workerId:'worker_02',fence:2,now:'2026-01-01T00:00:30Z',leaseUntil:'2026-01-01T00:01:30Z'});
  assert.equal(reclaimed.workerId,'worker_02');
  assert.equal(reclaimed.fence,2);
  const receipt={verified:true,intentId:'intent_01',objectVersion:'object-v4',contentSha256:'a'.repeat(64),deleted:true,completedAt:'2026-01-01T00:00:40Z'};
  const removed=transitionDocumentBlobDeletionIntent(ambiguous,{type:'bytes_removed',expectedVersion:3,receipt});
  assert.equal(removed.status,'bytes_removed');
  assert.throws(()=>transitionDocumentBlobDeletionIntent(removed,{type:'cancel',expectedVersion:4,actorId:'admin_01',reason:'restore'}),/not allowed/);
  const redacted=transitionDocumentBlobDeletionIntent(removed,{type:'redact_metadata',expectedVersion:4,now:'2026-01-01T00:00:45Z',preserveLineage:true,auditReceipt:{intentId:'intent_01',objectId:'doc_01',result:'success'}});
  assert.equal(redacted.status,'metadata_redacted');
  assert.equal(redacted.removalReceipt,receipt);
  assert.equal(redacted.auditReceipt.objectId,'doc_01');
});

test('intent cancellation is allowed before an irreversible object receipt only',()=>{
  const pending={id:'intent_02',documentId:'doc_02',status:'pending',version:1,objectVersion:'object-v1',contentSha256:'b'.repeat(64),preserveLineage:false};
  const cancelled=transitionDocumentBlobDeletionIntent(pending,{type:'cancel',expectedVersion:1,actorId:'admin_01',reason:'legal review',now:'2026-01-01T00:00:00Z'});
  assert.equal(cancelled.status,'cancelled');
  assert.throws(()=>transitionDocumentBlobDeletionIntent(cancelled,{type:'lease',expectedVersion:2,workerId:'worker_01',fence:1,now:'2026-01-01T00:00:00Z',leaseUntil:'2026-01-01T00:01:00Z'}),/not allowed/);
});
