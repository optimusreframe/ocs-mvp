import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultCategoryExtensions, evaluateIncomingAttachment } from './email-attachment-policy.js';

const policy={enabled:true,allowedMediaTypes:['application/pdf','image/jpeg','image/png'],allowedExtensions:['.pdf','.jpg','.jpeg','.png'],categoryExtensions:defaultCategoryExtensions(),maxAttachmentBytes:5*1048576};

test('incoming attachment simulation enforces disabled, media type, and byte-size rules',()=>{
  assert.deepEqual(evaluateIncomingAttachment({...policy,enabled:false},{category:'policy_documents',mediaType:'application/pdf',fileName:'policy.pdf',sizeBytes:100}),{accepted:false,reason:'disabled'});
  assert.deepEqual(evaluateIncomingAttachment(policy,{category:'other',mediaType:'application/zip',fileName:'archive.zip',sizeBytes:100}),{accepted:false,reason:'media_type'});
  assert.deepEqual(evaluateIncomingAttachment(policy,{category:'photos',mediaType:'image/jpeg',fileName:'photo.jpeg',sizeBytes:5*1048576+1}),{accepted:false,reason:'size'});
  assert.deepEqual(evaluateIncomingAttachment(policy,{category:'policy_documents',mediaType:'application/pdf',fileName:'Policy.PDF',sizeBytes:5*1048576}),{accepted:true,reason:'accepted'});
});

test('incoming attachment simulation validates a basename extension against its media type',()=>{
  assert.deepEqual(evaluateIncomingAttachment(policy,{category:'photos',mediaType:'application/pdf',fileName:'photo.pdf',sizeBytes:100}),{accepted:false,reason:'extension'});
  assert.deepEqual(evaluateIncomingAttachment(policy,{category:'photos',mediaType:'image/jpeg',fileName:'photo.png',sizeBytes:100}),{accepted:false,reason:'extension'});
  assert.deepEqual(evaluateIncomingAttachment({...policy,allowedExtensions:['.pdf']},{category:'photos',mediaType:'image/jpeg',fileName:'photo.jpg',sizeBytes:100}),{accepted:false,reason:'extension'});
  assert.deepEqual(evaluateIncomingAttachment(policy,{category:'photos',mediaType:'image/jpeg',fileName:'photo.JPG',sizeBytes:100}),{accepted:true,reason:'accepted'});
  assert.deepEqual(evaluateIncomingAttachment(policy,{category:'policy_documents',mediaType:'application/pdf',fileName:'../policy.pdf',sizeBytes:100}),{accepted:false,reason:'file_name'});
  assert.deepEqual(evaluateIncomingAttachment(policy,{category:'policy_documents',mediaType:'application/pdf',fileName:'C:\\policy.pdf',sizeBytes:100}),{accepted:false,reason:'file_name'});
  assert.deepEqual(evaluateIncomingAttachment(policy,{category:'policy_documents',mediaType:'application/pdf',fileName:'policy',sizeBytes:100}),{accepted:false,reason:'extension'});
  assert.deepEqual(evaluateIncomingAttachment(policy,{category:'policy_documents',mediaType:'application/pdf',sizeBytes:100}),{accepted:false,reason:'file_name'});
  assert.deepEqual(evaluateIncomingAttachment({...policy,categoryExtensions:{...policy.categoryExtensions,photos:[]}},{category:'photos',mediaType:'image/jpeg',fileName:'photo.jpg',sizeBytes:100}),{accepted:false,reason:'extension'});
  assert.deepEqual(evaluateIncomingAttachment(policy,{category:'unknown',mediaType:'application/pdf',fileName:'policy.pdf',sizeBytes:100}),{accepted:false,reason:'category'});
});

test('incoming attachment simulation rejects malformed synthetic metadata',()=>{
  assert.throws(()=>evaluateIncomingAttachment(null,{mediaType:'application/pdf',fileName:'policy.pdf',sizeBytes:1}),/policy/);
  assert.throws(()=>evaluateIncomingAttachment(policy,{mediaType:'application/pdf',fileName:'policy.pdf',sizeBytes:-1}),/nonnegative integer/);
  assert.throws(()=>evaluateIncomingAttachment(policy,{mediaType:'application/pdf',fileName:'policy.pdf',sizeBytes:1.5}),/nonnegative integer/);
});
