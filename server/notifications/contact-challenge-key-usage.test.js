import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { inspectContactChallengeKeyUsage } from './contact-challenge-key-usage.js';

const keyRing={activeKeyId:'active-v2',keys:new Map([['active-v2',randomBytes(32)],['previous-v1',randomBytes(32)]])};

test('key usage preflight exposes aggregate key references and detects keys that must remain configured',async()=>{
  const commitments=new Map([...keyRing.keys].map(([id,key])=>[id,createHash('sha256').update(key).digest()]));
  commitments.set('retired-v0',Buffer.alloc(32,9));
  const calls=[];
  const database={async query(query){calls.push(query);return{rows:query.includes('contact_challenge_key_registry')?[...commitments].map(([keyId,commitment])=>({keyId,commitment})): [
    {keyId:'active-v2',pendingChallenges:2,verifiedContacts:1},
    {keyId:'previous-v1',pendingChallenges:1,verifiedContacts:3},
    {keyId:'retired-v0',pendingChallenges:0,verifiedContacts:1},
  ]};}};
  const result=await inspectContactChallengeKeyUsage({database,keyRing});
  assert.equal(result.status,'missing_keys');
  assert.equal(result.activeKeyId,'active-v2');
  assert.deepEqual(result.items,[
    {keyId:'active-v2',pendingChallenges:2,verifiedContacts:1,configured:true,registered:true,commitmentMatches:true,retirementEligible:false},
    {keyId:'previous-v1',pendingChallenges:1,verifiedContacts:3,configured:true,registered:true,commitmentMatches:true,retirementEligible:false},
    {keyId:'retired-v0',pendingChallenges:0,verifiedContacts:1,configured:false,registered:true,commitmentMatches:false,retirementEligible:false},
  ]);
  assert.match(calls[0],/status='pending'/);assert.match(calls[0],/email_verification_status='verified'/);assert.match(calls[0],/phone_verification_status='verified'/);
  assert.match(calls[1],/contact_challenge_key_registry/);
  assert.doesNotMatch(calls[0],/client_id|agency_id|email\b|phone\b/i,'preflight never selects customer identity or contact values');
  assert.doesNotMatch(JSON.stringify(result),/agencyId|clientId|example|\+1/);
});

test('key usage preflight reports ready when every referenced key remains configured',async()=>{
  const database={async query(sql){return{rows:sql.includes('contact_challenge_key_registry')?[...keyRing.keys].map(([keyId,key])=>({keyId,commitment:createHash('sha256').update(key).digest()})):[{keyId:'previous-v1',pendingChallenges:0,verifiedContacts:2}]};}};
  assert.deepEqual(await inspectContactChallengeKeyUsage({database,keyRing}),{
    activeKeyId:'active-v2',status:'ready',items:[
      {keyId:'active-v2',pendingChallenges:0,verifiedContacts:0,configured:true,registered:true,commitmentMatches:true,retirementEligible:false},
      {keyId:'previous-v1',pendingChallenges:0,verifiedContacts:2,configured:true,registered:true,commitmentMatches:true,retirementEligible:false},
    ],
  });
});

test('serialized key usage operator summary excludes raw key bytes and registry commitments',async()=>{
  const key=Buffer.alloc(32,0x5a);
  const commitment=createHash('sha256').update(key).digest();
  const exactKeyRing={activeKeyId:'active-v2',keys:new Map([['active-v2',key]])};
  const database={async query(sql){return{rows:sql.includes('contact_challenge_key_registry')
    ?[{keyId:'active-v2',commitment}]
    :[{keyId:'active-v2',pendingChallenges:0,verifiedContacts:0}]};}};
  const serialized=JSON.stringify(await inspectContactChallengeKeyUsage({database,keyRing:exactKeyRing}));
  assert.match(serialized,/"status":"ready"/);
  assert.match(serialized,/"commitmentMatches":true/);
  assert.doesNotMatch(serialized,/5a{64}/i,'raw 32-byte key material is not part of the CLI JSON summary');
  assert.doesNotMatch(serialized,new RegExp(commitment.toString('hex'),'i'),'registry commitment bytes are not serialized');
});

test('key usage preflight rejects missing dependencies and malformed aggregate summaries',async()=>{
  await assert.rejects(()=>inspectContactChallengeKeyUsage({database:{query:async()=>({rows:[]})}}),/explicit parsed key ring/);
  await assert.rejects(()=>inspectContactChallengeKeyUsage({database:{query:async(sql)=>({rows:sql.includes('contact_challenge_key_registry')?[]:[{keyId:'bad id',pendingChallenges:1,verifiedContacts:0}]})},keyRing}),/invalid summary/);
  await assert.rejects(()=>inspectContactChallengeKeyUsage({database:{query:async(sql)=>({rows:sql.includes('contact_challenge_key_registry')?[]:[{keyId:'active-v2',pendingChallenges:-1,verifiedContacts:0}]})},keyRing}),/invalid summary/);
});

test('key usage preflight preserves aggregates above 32-bit range and rejects unsafe JSON counts',async()=>{
  const key=Buffer.alloc(32,7);
  const exactKeyRing={activeKeyId:'active-v2',keys:new Map([['active-v2',key]])};
  const queries=[];
  const database={async query(sql){
    queries.push(sql);
    if(sql.includes('contact_challenge_key_registry'))return{rows:[{keyId:'active-v2',commitment:createHash('sha256').update(key).digest()}]};
    return{rows:[{keyId:'active-v2',pendingChallenges:'2147483648',verifiedContacts:'2147483000'}]};
  }};
  const result=await inspectContactChallengeKeyUsage({database,keyRing:exactKeyRing});
  assert.equal(result.status,'ready');
  assert.deepEqual(result.items[0],{keyId:'active-v2',pendingChallenges:2147483648,verifiedContacts:2147483000,configured:true,registered:true,commitmentMatches:true,retirementEligible:false});
  assert.match(queries[0],/sum\(pending_challenges\)::text/);
  assert.doesNotMatch(queries[0],/::integer/);

  database.query=async(sql)=>sql.includes('contact_challenge_key_registry')
    ?{rows:[{keyId:'active-v2',commitment:createHash('sha256').update(key).digest()}]}
    :{rows:[{keyId:'active-v2',pendingChallenges:'9007199254740992',verifiedContacts:'0'}]};
  await assert.rejects(()=>inspectContactChallengeKeyUsage({database,keyRing:exactKeyRing}),/invalid summary/);
});

