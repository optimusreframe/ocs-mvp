import test from 'node:test';import assert from 'node:assert/strict';
import {readCalendarCreationJournal,retainCalendarCreationJournal,retireCalendarCreationJournal,calendarCreationFieldsDigest,staffCalendarCreationPending} from './staff-calendar-creation-journal.js';
const agencyId='11111111-1111-4111-8111-111111111111',membershipId='71111111-1111-4111-8111-111111111111',claimId='61111111-1111-4111-8111-111111111111';
const fields={title:'Synthetic confidential appointment',eventType:'appointment',startsAt:'2026-11-13T12:00:00.654321Z',endsAt:'2026-11-13T13:00:00.654321Z',description:'Synthetic private description',location:'Synthetic property'};
function setup(storage){const map=new Map();return{staffAuthSession:{snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'agency_admin'}}},staffClaimsDetail:{id:claimId},staffCalendarCreationStorage:storage??{getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}};}
test('Calendar journal persists only opaque correlation with canonical digest and no silent expiry across fresh contexts',async()=>{
 const c=setup(),key=crypto.randomUUID(),digest=await calendarCreationFieldsDigest(fields);retainCalendarCreationJournal(c,key,digest);const s=readCalendarCreationJournal(c);assert.deepEqual(Object.keys(s.marker).sort(),['createdAt','digest','key','role','version']);for(const value of Object.values(fields))assert.ok(!JSON.stringify(s.marker).includes(value));assert.equal(digest,await calendarCreationFieldsDigest({...fields}));for(const field of Object.keys(fields))assert.notEqual(digest,await calendarCreationFieldsDigest({...fields,[field]:fields[field]+'x'}));
 const next=setup(c.staffCalendarCreationStorage);assert.equal(readCalendarCreationJournal(next).marker.key,key);s.storage.setItem(s.storageKey,JSON.stringify({...s.marker,createdAt:1}));assert.equal(readCalendarCreationJournal(next).marker.key,key);assert.equal(staffCalendarCreationPending(next),true);assert.throws(()=>retireCalendarCreationJournal(next,crypto.randomUUID()));assert.throws(()=>retainCalendarCreationJournal(next,crypto.randomUUID(),digest));retireCalendarCreationJournal(next,key);assert.equal(staffCalendarCreationPending(next),false);
});
for(const field of ['agencyId','membershipId','claimId'])test(`Calendar journal partitions ${field} and preserves old marker on navigation/logout`,async()=>{
 const c=setup(),key=crypto.randomUUID();retainCalendarCreationJournal(c,key,await calendarCreationFieldsDigest(fields));const next=setup(c.staffCalendarCreationStorage);if(field==='claimId')next.staffClaimsDetail.id=crypto.randomUUID();else next.staffAuthSession.snapshot.selectedAgency[field]=crypto.randomUUID();assert.equal(readCalendarCreationJournal(next).marker,null);c.staffAuthSession.snapshot.mode='signed-out';assert.equal(readCalendarCreationJournal(c).marker,null);c.staffAuthSession.snapshot.mode='workspace-unavailable';assert.equal(readCalendarCreationJournal(c).marker.key,key);
});
for(const fault of ['get','set','readback','remove','remove-readback'])test(`Calendar journal ${fault} storage failure blocks without silently discarding correlation`,async()=>{
 const map=new Map();let calls=0;const storage={getItem:k=>{calls++;if(fault==='get'||fault==='readback'&&calls>1)throw Error('Synthetic storage failure');return map.get(k)??null},setItem:(k,v)=>{if(fault==='set')throw Error('Synthetic quota');map.set(k,v)},removeItem:k=>{if(fault==='remove')throw Error('Synthetic removal failure');if(fault!=='remove-readback')map.delete(k)}};const c=setup(storage),key=crypto.randomUUID(),digest=await calendarCreationFieldsDigest(fields);
 if(['get','set','readback'].includes(fault)){assert.throws(()=>retainCalendarCreationJournal(c,key,digest));if(fault==='get')assert.equal(staffCalendarCreationPending(c),true);}else{retainCalendarCreationJournal(c,key,digest);assert.throws(()=>retireCalendarCreationJournal(c,key));assert.equal(readCalendarCreationJournal(c).marker.key,key);}
});
test('Calendar journal rejects malformed, future, oversized or injected payloads and invalid identity',async()=>{
 const c=setup(),key=crypto.randomUUID(),digest=await calendarCreationFieldsDigest(fields);retainCalendarCreationJournal(c,key,digest);const s=readCalendarCreationJournal(c),m=s.marker;
 for(const value of ['not JSON','x'.repeat(513),JSON.stringify({...m,version:2}),JSON.stringify({...m,key:'bad'}),JSON.stringify({...m,digest:'bad'}),JSON.stringify({...m,createdAt:Date.now()+600000}),JSON.stringify({...m,title:fields.title}),JSON.stringify({...m,role:'customer'})]){s.storage.setItem(s.storageKey,value);assert.equal(staffCalendarCreationPending(c),true);assert.ok(readCalendarCreationJournal(c).error);}
 s.storage.removeItem(s.storageKey);c.staffAuthSession.snapshot.selectedAgency.role='bad';assert.ok(readCalendarCreationJournal(c).error);
});
test('Calendar journal role changes preserve nonce and storage failure never grants permission',async()=>{
 const c=setup(),key=crypto.randomUUID(),digest=await calendarCreationFieldsDigest(fields);retainCalendarCreationJournal(c,key,digest);c.staffAuthSession.snapshot.selectedAgency.role='adjuster';assert.equal(readCalendarCreationJournal(c).marker.key,key);assert.equal(readCalendarCreationJournal(c).role,'adjuster');assert.equal(readCalendarCreationJournal(c).marker.role,'agency_admin');for(const invalid of [['bad',digest],[key,'bad']]){const next=setup();assert.throws(()=>retainCalendarCreationJournal(next,...invalid));assert.equal(readCalendarCreationJournal(next).marker,null);}
});

for(const field of ['claim','actor','storage'])test(`Calendar journal storage side effects changing ${field} fail closed without touching another scope`,async()=>{
 const c=setup(),key=crypto.randomUUID(),digest=await calendarCreationFieldsDigest(fields),base=c.staffCalendarCreationStorage;
 let mutate=false;const changed=()=>{if(field==='claim')c.staffClaimsDetail.id=crypto.randomUUID();if(field==='actor')c.staffAuthSession.snapshot.selectedAgency.membershipId=crypto.randomUUID();if(field==='storage')c.staffCalendarCreationStorage=setup().staffCalendarCreationStorage;};
 c.staffCalendarCreationStorage={...base,getItem(k){const value=base.getItem(k);if(mutate){mutate=false;changed();}return value;}};
 mutate=true;assert.throws(()=>retainCalendarCreationJournal(c,key,digest));assert.equal(readCalendarCreationJournal(c).marker,null);
});

test('Calendar digest preserves omitted optional wire fields while ignoring property insertion order',async()=>{
 const {description,location,...omitted}=fields;
 assert.notEqual(await calendarCreationFieldsDigest(omitted),await calendarCreationFieldsDigest({...omitted,description:'',location:''}));
 assert.equal(await calendarCreationFieldsDigest(omitted),await calendarCreationFieldsDigest({...omitted,description:undefined,location:undefined}));
 assert.equal(await calendarCreationFieldsDigest(fields),await calendarCreationFieldsDigest(Object.fromEntries(Object.entries(fields).reverse())));
});
