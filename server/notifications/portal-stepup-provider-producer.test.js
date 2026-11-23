import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { encryptPortalDeliveryPayload, decryptPortalDeliveryPayload } from './portal-delivery-envelope.js';
import { fingerprintPortalContact } from './portal-contact-fingerprint.js';
import { enqueuePortalStepUpProviderDelivery } from './portal-stepup-provider-producer.js';

const agencyId='11111111-1111-4111-8111-111111111111';
const policyholderId='22111111-1111-4111-8111-111111111111';
const clientId='21111111-1111-4111-8111-111111111111';
const actorId='00000000-0000-4000-8000-000000000021';
const destination='demo@example.invalid';
const contactKey=Buffer.alloc(32,21);
const encryptionKey=Buffer.alloc(32,42);
const contactKeyRing={activeKeyId:'fp-v1',keys:new Map([['fp-v1',contactKey]])};
const deliveryEncryptionKeyRing={activeKeyId:'enc-v1',keys:new Map([['enc-v1',encryptionKey]])};
const contactFingerprint=Buffer.from(fingerprintPortalContact('email',destination,{keyId:'fp-v1',key:contactKey}).fingerprint,'hex');

function input(overrides={}) {
  return {
    database:overrides.database??{query:async()=>({rows:[{email:destination,email_verification_status:'verified',email_verified_fingerprint:contactFingerprint,email_verification_key_id:'fp-v1'}]})},
    contactKeyRing,deliveryEncryptionKeyRing,agencyId,policyholderId,clientId,actorId,channel:'email',destination,
    body:'Your synthetic OCS portal verification code is 123456.',challengeHash:randomBytes(32),
    verificationHash:randomBytes(32),expiresAt:new Date(Date.now()+4*60_000),intentId:randomUUID(),
    idempotencyDigest:randomBytes(32),...overrides,
  };
}

test('provider producer encrypts a verified destination and queues only an opaque intent',async()=>{
  let calls=0;
  const params=input({database:{query:async(sql,values)=>{
    calls++;
    if(calls===1)return {rows:[{email:destination,email_verification_status:'verified',email_verified_fingerprint:contactFingerprint,email_verification_key_id:'fp-v1'}]};
    assert.match(sql,/app_enqueue_policyholder_portal_stepup_provider/);
    assert.deepEqual(values.slice(0,10),[params.challengeHash,params.verificationHash,agencyId,policyholderId,clientId,params.expiresAt,params.intentId,params.idempotencyDigest,actorId,'email']);
    assert.equal(values[10].toString('hex'),contactFingerprint.toString('hex'));
    assert.equal(values[11],'fp-v1');assert.equal(values[12],'enc-v1');
    const payload=decryptPortalDeliveryPayload({keyId:values[12],nonce:values[13],tag:values[14],ciphertext:values[15]},
      {agencyId,intentId:params.intentId,keyring:deliveryEncryptionKeyRing.keys,channel:'email',kind:'portal_step_up',expectedKeyId:'enc-v1'});
    assert.deepEqual(payload,{destination,body:params.body});
    return {rows:[{accepted:true}]};
  }}});
  const result=await enqueuePortalStepUpProviderDelivery(params);
  assert.equal(calls,2);
  assert.deepEqual(result,{intentId:params.intentId,channel:'email',queued:true,externalServices:false});
});

test('provider producer refuses unverified contacts, changed destinations, and unknown fingerprint keys before enqueue',async()=>{
  const makeDatabase=(row)=>{let calls=0;return {calls:()=>calls,query:async()=>{calls++;return {rows:[row]}}}};
  const unverified=makeDatabase({email:destination,email_verification_status:'simulated',email_verified_fingerprint:null,email_verification_key_id:null});
  await assert.rejects(enqueuePortalStepUpProviderDelivery(input({database:unverified})),/not currently verified/);
  assert.equal(unverified.calls(),1);
  const changed=makeDatabase({email:destination,email_verification_status:'verified',email_verified_fingerprint:Buffer.alloc(32,7),email_verification_key_id:'fp-v1'});
  await assert.rejects(enqueuePortalStepUpProviderDelivery(input({database:changed})),/does not match the verified contact/);
  assert.equal(changed.calls(),1);
  const unknown=makeDatabase({email:destination,email_verification_status:'verified',email_verified_fingerprint:contactFingerprint,email_verification_key_id:'missing'});
  await assert.rejects(enqueuePortalStepUpProviderDelivery(input({database:unknown})),/verification key is unavailable/);
  assert.equal(unknown.calls(),1);
});

test('producer rejects database refusal and malformed identities without calling any transport',async()=>{
  let calls=0;
  const database={query:async()=>{calls++;return calls===1
    ?{rows:[{email:destination,email_verification_status:'verified',email_verified_fingerprint:contactFingerprint,email_verification_key_id:'fp-v1'}]}
    :{rows:[{accepted:false}]}}};
  await assert.rejects(enqueuePortalStepUpProviderDelivery(input({database})),/not accepted/);
  assert.equal(calls,2);
  calls=0;
  await assert.rejects(enqueuePortalStepUpProviderDelivery(input({database:{query:async()=>{calls++;return {rows:[]}}},agencyId:'not-a-uuid'})),/agency ID is invalid/);
  assert.equal(calls,0);
});
