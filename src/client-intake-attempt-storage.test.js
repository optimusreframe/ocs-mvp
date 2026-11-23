import test from 'node:test';
import assert from 'node:assert/strict';
import { clearClientCreateAttempt, clientCreateAttemptStorageKey, readClientCreateAttempt, storeClientCreateAttempt } from './client-intake-attempt-storage.js';

function memoryStorage(){const values=new Map();return {values,setItem:(key,value)=>values.set(key,value),getItem:key=>values.get(key)??null,removeItem:key=>values.delete(key)}}
const context={actor:'actor-demo',role:'adjuster',agencyId:'agency-demo'};
const key='f212e422-940b-47c3-a8d2-18dc5fbb74c0';

test('client create recovery stores only the opaque idempotency key and scope identifiers',()=>{
  const storage=memoryStorage();assert.equal(storeClientCreateAttempt(storage,key,context),true);
  const stored=JSON.parse(storage.getItem(clientCreateAttemptStorageKey()));
  assert.deepEqual(stored,{key,actor:context.actor,role:context.role,agencyId:context.agencyId});
  assert.equal(JSON.stringify(stored).includes('email'),false);assert.equal(JSON.stringify(stored).includes('phone'),false);assert.equal(JSON.stringify(stored).includes('displayName'),false);
  assert.deepEqual(readClientCreateAttempt(storage,context),{key});
});

test('attempt key is discarded when actor, role, or agency changes',()=>{
  for(const changed of [{...context,actor:'other'},{...context,role:'agency_admin'},{...context,agencyId:'other-agency'}]){
    const storage=memoryStorage();storeClientCreateAttempt(storage,key,context);assert.equal(readClientCreateAttempt(storage,changed),null);assert.equal(storage.getItem(clientCreateAttemptStorageKey()),null);
  }
});

test('clear only removes the matching recovery attempt and malformed keys are rejected',()=>{
  const storage=memoryStorage();storeClientCreateAttempt(storage,key,context);assert.equal(clearClientCreateAttempt(storage,'different-key'),false);assert.deepEqual(readClientCreateAttempt(storage,context),{key});assert.equal(clearClientCreateAttempt(storage,key),true);assert.equal(readClientCreateAttempt(storage,context),null);assert.equal(storeClientCreateAttempt(storage,'not-a-uuid',context),false);
});
