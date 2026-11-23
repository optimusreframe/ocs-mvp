import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEmailAttachmentMetadata } from './email-attachment-policy-evaluator.js';

const policy={enabled:true,allowedMediaTypes:['application/pdf','image/jpeg','image/png'],allowedExtensions:['.pdf','.jpg','.jpeg','.png'],categoryExtensions:{policy_documents:['.pdf'],estimates:['.pdf'],photos:['.jpg','.jpeg','.png'],invoices:['.pdf','.jpg','.jpeg'],correspondence:['.pdf'],other:['.pdf']},maxAttachmentBytes:5*1024*1024};
const metadata={category:'policy_documents',fileName:'policy-demo.pdf',mediaType:'application/pdf',sizeBytes:1024};

test('metadata evaluation accepts only matching synthetic category, MIME, extension, and size',()=>{
  assert.deepEqual(evaluateEmailAttachmentMetadata(policy,metadata),{accepted:true,reason:'accepted'});
  assert.deepEqual(evaluateEmailAttachmentMetadata(policy,{...metadata,category:'photos',fileName:'front.jpg',mediaType:'image/jpeg'}),{accepted:true,reason:'accepted'});
  assert.deepEqual(evaluateEmailAttachmentMetadata(policy,{...metadata,fileName:'POLICY.PDF'}),{accepted:true,reason:'accepted'});
});

test('metadata evaluation returns closed reasons for policy, MIME, category, filename, extension, and size',()=>{
  assert.deepEqual(evaluateEmailAttachmentMetadata({...policy,enabled:false},metadata),{accepted:false,reason:'disabled'});
  assert.deepEqual(evaluateEmailAttachmentMetadata(policy,{...metadata,mediaType:'application/zip'}),{accepted:false,reason:'media_type'});
  assert.deepEqual(evaluateEmailAttachmentMetadata(policy,{...metadata,category:'unknown'}),{accepted:false,reason:'category'});
  assert.deepEqual(evaluateEmailAttachmentMetadata(policy,{...metadata,fileName:'../policy.pdf'}),{accepted:false,reason:'file_name'});
  assert.deepEqual(evaluateEmailAttachmentMetadata(policy,{...metadata,fileName:'policy.jpg'}),{accepted:false,reason:'extension'});
  assert.deepEqual(evaluateEmailAttachmentMetadata(policy,{...metadata,sizeBytes:policy.maxAttachmentBytes+1}),{accepted:false,reason:'size'});
});

test('metadata evaluation rejects missing policy or malformed synthetic size',()=>{
  assert.throws(()=>evaluateEmailAttachmentMetadata(null,metadata),/policy is required/);
  assert.deepEqual(evaluateEmailAttachmentMetadata(policy,{...metadata,sizeBytes:-1}),{accepted:false,reason:'size'});
});
