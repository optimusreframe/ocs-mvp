import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  contactChallengeExpiryDatabaseUrl,
  createContactChallengeExpiryWorker,
  expirePendingLocalContactChallenges,
} from '../db/expire-contact-challenges.js';

test('challenge expiry visits each tenant through one bounded SQL transition and supports cancellation',async()=>{
  const calls=[];
  const database={async query(sql,values){
    calls.push({sql,values});
    if(sql.includes('SELECT id FROM agencies'))return {rows:[{id:'agency-a'},{id:'agency-b'}]};
    return {rows:[{expired:1}]};
  }};
  assert.equal(await expirePendingLocalContactChallenges({database,batchSize:7}),2);
  assert.equal(calls.length,3);
  assert.match(calls[0].sql,/ORDER BY id/);
  assert.deepEqual(calls.slice(1).map(call=>call.values),[['agency-a',7],['agency-b',7]]);
  assert.ok(calls.slice(1).every(call=>call.sql.includes('app_expire_local_contact_challenges')));

  for(const expired of ['private-canary',-1,8,Number.MAX_SAFE_INTEGER+1]){
    const malformed={async query(sql){return sql.includes('SELECT id FROM agencies')?{rows:[{id:'agency-a'}]}:{rows:[{expired}]};}};
    await assert.rejects(()=>expirePendingLocalContactChallenges({database:malformed,batchSize:7}),/invalid count/);
  }

  const controller=new AbortController();let queryCount=0;
  const cancelDatabase={async query(sql){queryCount+=1;if(sql.includes('SELECT id FROM agencies'))return {rows:[{id:'agency-a'}]};controller.abort();return {rows:[{expired:1}]};}};
  assert.equal(await expirePendingLocalContactChallenges({database:cancelDatabase,signal:controller.signal}),1,'a transition already committed is counted before cancellation stops the next tenant');
  assert.equal(queryCount,2,'cancellation after the in-flight SQL transition prevents starting another tenant');
});

test('expiry worker runs bounded cycles and exposes only safe operational error codes',async()=>{
  const database={async query(){}};const controller=new AbortController();const results=[];let calls=0;
  const worker=createContactChallengeExpiryWorker({database,batchSize:12,intervalMs:60_000,expire:async({database:passed,batchSize})=>{assert.equal(passed,database);assert.equal(batchSize,12);calls+=1;return 3;}});
  assert.deepEqual(await worker.run({signal:controller.signal,onResult:result=>{results.push(result);controller.abort();}}),{status:'stopped'});
  assert.equal(calls,1);assert.equal(results[0].status,'completed');assert.equal(results[0].expired,3);assert.ok(Number.isSafeInteger(results[0].durationMs)&&results[0].durationMs>=0);
  const observerFailure=createContactChallengeExpiryWorker({database,expire:async()=>2});
  assert.deepEqual(await observerFailure.processOne({onResult(){throw new Error('synthetic observer failure');}}),{status:'completed',expired:2});
  const errors=[];
  const failed=createContactChallengeExpiryWorker({database,expire:async()=>{throw Object.assign(new Error('private canary'),{code:'23505'});}});
  assert.deepEqual(await failed.processOne({onError:result=>errors.push(result)}),{status:'failed',code:'23505'});
  assert.equal(JSON.stringify(errors).includes('private canary'),false);
  const malformed=[];
  const malformedWorker=createContactChallengeExpiryWorker({database,expire:async()=> 'private-canary'});
  assert.deepEqual(await malformedWorker.processOne({onResult:value=>malformed.push(value),onError:value=>malformed.push(value)}),{status:'failed',code:'UNSPECIFIED'});
  assert.equal(malformed[0].status,'failed');assert.equal(malformed[0].code,'UNSPECIFIED');assert.ok(Number.isSafeInteger(malformed[0].durationMs)&&malformed[0].durationMs>=0);
  assert.throws(()=>createContactChallengeExpiryWorker({database,batchSize:251}),/between 1 and 250/);
  assert.throws(()=>createContactChallengeExpiryWorker({database,intervalMs:100}),/between one minute and 24 hours/);
  await assert.rejects(()=>worker.run(),/AbortSignal/);
});

test('expiry worker accepts only the exact local admin database target',()=>{
  const port=process.env.OCS_LOCAL_DB_PORT ?? '55432';
  const local=`postgres://ocs_admin:synthetic@127.0.0.1:${port}/ocs_local`;
  assert.equal(new URL(contactChallengeExpiryDatabaseUrl({env:{ADMIN_DATABASE_URL:local}})).pathname,'/ocs_local');
  assert.throws(()=>contactChallengeExpiryDatabaseUrl({env:{OCS_LOCAL_QA:'1',ADMIN_DATABASE_URL:local}}),/project local database/);
  assert.throws(()=>contactChallengeExpiryDatabaseUrl({env:{ADMIN_DATABASE_URL:`postgres://ocs_admin:synthetic@127.0.0.1:${port}/ocs_qa`}}),/ocs_local/);
  assert.throws(()=>contactChallengeExpiryDatabaseUrl({env:{ADMIN_DATABASE_URL:'postgres://ocs_admin:synthetic@db.example/ocs_local'}}),/loopback/);
  assert.throws(()=>contactChallengeExpiryDatabaseUrl({env:{ADMIN_DATABASE_URL:`postgres://ocs_app:synthetic@127.0.0.1:${port}/ocs_local`}}),/as ocs_admin/);
});
