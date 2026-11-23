import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canAccessClaimDetail, canCreateClaimDetail, canReadClaimDetail, claimDetailReadCapabilities, claimScreenAccessDecision } from './claim-detail-permissions.js';

test('claim screen access follows the role capability and fails closed when local permissions are unavailable',()=>{
  assert.equal(claimScreenAccessDecision('Admin','unavailable',true),'unavailable');
  assert.equal(claimScreenAccessDecision('Admin','denied',true),'denied');
  assert.equal(claimScreenAccessDecision('Admin','allowed',true),'allowed');
  assert.equal(claimScreenAccessDecision('Adjuster','allowed',true),'allowed');
  assert.equal(claimScreenAccessDecision('Accounting','denied',true),'denied');
  assert.equal(claimScreenAccessDecision('Accounting','unavailable',true),'unavailable');
  assert.equal(claimScreenAccessDecision('Customer','unavailable',false),'denied');
  assert.equal(claimScreenAccessDecision('Assistant','unavailable',false),'allowed');
});

test('claim activity requires both claim and activity read capabilities',()=>{
  const has=new Set(['activity.read']);
  assert.deepEqual(claimDetailReadCapabilities('activity'),['claims.read','activity.read']);
  assert.equal(canAccessClaimDetail('activity',capability=>has.has(capability)),false);
  has.add('claims.read');
  assert.equal(canAccessClaimDetail('activity',capability=>has.has(capability)),true);
});

test('phone associations in a claim dossier require claims.read',()=>{
  assert.deepEqual(claimDetailReadCapabilities('phone'),['claims.read']);
  assert.equal(canReadClaimDetail('phone',capability=>capability==='claims.read'),true);
  assert.equal(canAccessClaimDetail('phone',()=>false),false);
});

test('email associations in a claim dossier require claims.read',()=>{
  assert.deepEqual(claimDetailReadCapabilities('email'),['claims.read']);
  assert.equal(canReadClaimDetail('email',capability=>capability==='claims.read'),true);
  assert.equal(canAccessClaimDetail('email',()=>false),false);
});

test('task, document, and note write-only roles can open create-only claim detail tabs',()=>{
  for(const [tab,write] of [['tasks','tasks.write'],['documents','documents.write'],['notes','notes.write']]){
    const has=new Set([write]);
    assert.equal(canReadClaimDetail(tab,capability=>has.has(capability)),false,`${tab} remains unreadable`);
    assert.equal(canCreateClaimDetail(tab,capability=>has.has(capability)),true,`${tab} can be created`);
    assert.equal(canAccessClaimDetail(tab,capability=>has.has(capability)),true,`${tab} remains reachable for create`);
  }
});

test('read-only and write-only restrictions fail closed for workflow and unknown tabs',()=>{
  const readOnly=new Set(['claims.read']);
  assert.equal(canAccessClaimDetail('workflow',capability=>readOnly.has(capability)),true);
  assert.equal(canCreateClaimDetail('workflow',capability=>readOnly.has(capability)),false);
  assert.deepEqual(claimDetailReadCapabilities('unknown'),[]);
  assert.equal(canAccessClaimDetail('unknown',capability=>readOnly.has(capability)),false);
});

test('all specialized claim detail tabs declare their read scope explicitly',()=>{
  const claimsRead=capability=>capability==='claims.read';
  assert.deepEqual(claimDetailReadCapabilities('email'),['claims.read']);
  assert.deepEqual(claimDetailReadCapabilities('customFields'),['claims.read']);
  assert.equal(canAccessClaimDetail('email',claimsRead),true);
  assert.equal(canAccessClaimDetail('customFields',claimsRead),true);
});
