import {createPersonalViewJournal} from './staff-personal-view-journal.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPersonalClientViewJournal,personalClientViewDigest} from './staff-personal-view-journal.js';
const agencyId='11111111-1111-4111-8111-111111111111',membershipId='22222222-2222-4222-8222-222222222222',nonce='33333333-3333-4333-8333-333333333333';
const fields={name:'Private synthetic name',configuration:{schemaVersion:1,q:'Private synthetic query',status:'active',sort:'name_asc',columns:['status']}};
function setup(){const data=new Map();let active=true;const store={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};let selected=store;const journal=createPersonalClientViewJournal({agencyId,membershipId,role:'adjuster',current:()=>active,storage:()=>selected,now:()=>1000000});return {journal,data,store,deactivate:()=>active=false,replace:()=>selected={...store}};}
test('personal Client journal retains only an opaque fingerprint and canonical configuration digest',async()=>{
 const s=setup(),digest=await personalClientViewDigest(fields),marker=s.journal.retain(nonce,digest);
 assert.equal(digest,await personalClientViewDigest({...fields,name:' '+fields.name+' '}));assert.match(digest,/^[a-f0-9]{64}$/);
 assert.deepEqual(s.journal.read(),{marker,error:null});assert.equal(s.data.size,1);
 const [key,raw]=[...s.data][0];assert.ok(key.endsWith(agencyId+':'+membershipId));assert.deepEqual(Object.keys(JSON.parse(raw)).sort(),['createdAt','digest','key','role','version']);assert.ok(!raw.includes('Private'));assert.ok(Object.isFrozen(marker));
 assert.deepEqual(s.journal.retain(nonce,digest),marker);s.journal.retire(marker);assert.equal(s.data.size,0);
});
test('personal Client journal never expires an unresolved intention or crosses membership namespaces',()=>{
 const s=setup(),marker=s.journal.retain(nonce,'a'.repeat(64));
 const later=createPersonalClientViewJournal({agencyId,membershipId,role:'accounting',current:()=>true,storage:()=>s.store,now:()=>1000000000000});assert.deepEqual(later.read().marker,marker);
 const other=createPersonalClientViewJournal({agencyId,membershipId:nonce,role:'adjuster',current:()=>true,storage:()=>s.store});assert.equal(other.read().marker,null);assert.equal(s.data.size,1);
});
test('personal Client journal rejects corruption and preserves existing conflicting intent',()=>{
 const s=setup(),marker=s.journal.retain(nonce,'a'.repeat(64)),key=[...s.data.keys()][0];
 assert.throws(()=>s.journal.retain(membershipId,'b'.repeat(64)));assert.deepEqual(s.journal.read().marker,marker);
 for(const bad of ['{','x'.repeat(513),JSON.stringify({...marker,name:'private'}),JSON.stringify({...marker,key:'bad'}),JSON.stringify({...marker,createdAt:2000000}),JSON.stringify({...marker,digest:'bad'}),JSON.stringify({...marker,role:'customer'})]){s.data.set(key,bad);assert.equal(s.journal.read().error,'storage');assert.throws(()=>s.journal.retire(marker));assert.equal(s.data.get(key),bad);}
});
test('personal Client journal refuses stale identity and marker replacement before retirement',()=>{
 const s=setup(),marker=s.journal.retain(nonce,'a'.repeat(64)),key=[...s.data.keys()][0];s.data.set(key,JSON.stringify({...marker,key:membershipId}));assert.equal(s.journal.matches(marker),false);assert.throws(()=>s.journal.retire(marker));assert.equal(s.data.size,1);
 s.deactivate();assert.deepEqual(s.journal.read(),{marker:null,error:null});assert.throws(()=>s.journal.retain(nonce,'a'.repeat(64)));assert.throws(()=>s.journal.retire(marker));assert.equal(s.data.size,1);
});
test('personal Client journal fails closed on unavailable storage, failed readback and identity changes inside storage',()=>{
 for(const mode of ['throw','ignore','switch','identity']){
  const s=setup();if(mode==='throw')s.store.setItem=()=>{throw Error('quota')};if(mode==='ignore')s.store.setItem=()=>{};if(mode==='switch')s.store.setItem=(k,v)=>{s.data.set(k,v);s.replace()};if(mode==='identity')s.store.setItem=(k,v)=>{s.data.set(k,v);s.deactivate()};
  assert.throws(()=>s.journal.retain(nonce,'a'.repeat(64)));
 }
 const journal=createPersonalClientViewJournal({agencyId,membershipId,role:'adjuster',current:()=>true,storage:()=>{throw Error('blocked')}});assert.equal(journal.read().error,'storage');
});
test('personal Client journal does not report successful retirement when removal or readback fails',()=>{
 for(const mode of ['throw','ignore','identity']){const s=setup(),marker=s.journal.retain(nonce,'a'.repeat(64));s.store.removeItem=()=>{if(mode==='throw')throw Error('blocked');if(mode==='identity'){s.data.clear();s.deactivate()}};assert.throws(()=>s.journal.retire(marker));}
});

test('Client and Claim journals use fixed independent namespaces for the same agency and member',()=>{const s=setup();const client=s.journal.retain(nonce,'a'.repeat(64)),claim=createPersonalViewJournal({agencyId,membershipId,role:'adjuster',current:()=>true,storage:()=>s.store,now:()=>1000000});assert.equal(claim.read().marker,null);const old=claim.retain(membershipId,'b'.repeat(64));assert.equal(s.data.size,2);s.journal.retire(client);assert.deepEqual(claim.read().marker,old);assert.equal(s.data.size,1);});
