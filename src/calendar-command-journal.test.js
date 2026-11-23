import {commandFixture} from './calendar-command-test-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCalendarCommandJournal, calendarCommandStorageKey} from './calendar-command-journal.js';
import {createAgencyCalendarCreationJournal} from './agency-calendar-creation-journal.js';
import {readCalendarCreationJournal, retainCalendarCreationJournal, retireCalendarCreationJournal, staffCalendarCreationPending} from './staff-calendar-creation-journal.js';
const agencyId='11111111-1111-4111-8111-111111111111',membershipId='71111111-1111-4111-8111-111111111111',claim='61111111-1111-4111-8111-111111111111',eventId='81111111-1111-4111-8111-111111111111';
const input=(claimId=null,kind='update')=>({eventId,claimId,kind,version:3,key:crypto.randomUUID(),digest:'a'.repeat(64)});

for(const parent of [null,claim])for(const kind of ['update','cancel'])test('command journal reloads exact '+kind+' '+parent,()=>{
 const f=commandFixture(),m=f.journal.retain(input(parent,kind)),next=createCalendarCommandJournal(f.options);
 assert.ok(Object.isFrozen(m));assert.deepEqual(next.read().marker,m);assert.equal(next.matches(m),true);
 assert.deepEqual(Object.keys(m).sort(),['claimId','createdAt','digest','eventId','key','kind','role','v','version']);
 assert.throws(()=>next.retain(input(parent,kind)));next.retire(m);assert.equal(f.map.size,0);
});
for(const field of ['eventId','claimId','kind','version','key','digest'])test('command journal never overwrites differing '+field,()=>{
 const f=commandFixture(),value=input(),m=f.journal.retain(value);const changed={...value,[field]:field==='claimId'?claim:field==='version'?4:field==='kind'?'cancel':field==='digest'?'b'.repeat(64):crypto.randomUUID()};
 assert.throws(()=>f.journal.retain(changed));assert.equal(f.journal.matches(m),true);
});
for(const bad of ['json','oversize','extra','future','negative-version','unknown-kind','missing-parent','uppercase-parent'])test('command journal fails closed '+bad,()=>{
 const f=commandFixture(),m=f.journal.retain(input(claim)),k=[...f.map.keys()][0],value={...m};let raw;
 if(bad==='extra')value.title='Synthetic private title';if(bad==='future')value.createdAt=Date.now()+900000;if(bad==='negative-version')value.version=-1;if(bad==='unknown-kind')value.kind='complete';if(bad==='missing-parent')delete value.claimId;if(bad==='uppercase-parent')value.claimId=value.claimId.replace('61111111','AAAAAAAA');
 raw=bad==='json'?'{':bad==='oversize'?'x'.repeat(1025):JSON.stringify(value);f.map.set(k,raw);assert.equal(f.journal.read().error,'storage');assert.throws(()=>f.journal.retire(m));assert.equal(f.map.get(k),raw);
});
test('command journal isolates actor/tenant while preserving historical role without granting authority',()=>{
 const f=commandFixture(),m=f.journal.retain(input());const original=f.auth;
 f.auth={...original,selectedAgency:{...original.selectedAgency,membershipId:eventId}};assert.equal(f.journal.read().marker,null);
 f.auth={...original,selectedAgency:{...original.selectedAgency,agencyId:eventId}};assert.equal(f.journal.read().marker,null);
 f.auth={...original,selectedAgency:{...original.selectedAgency,role:'agency_admin'}};assert.equal(f.journal.read().marker.role,'adjuster');assert.equal(f.journal.matches(m),true);
 f.retire();assert.equal(f.journal.read().error,'storage');assert.equal(f.map.size,1);
});
for(const peer of ['global','claim','malformed-claim'])test('command reservation respects '+peer+' creation lease without removing it',()=>{
 const f=commandFixture();if(peer==='global')createAgencyCalendarCreationJournal(f.options).retain({key:crypto.randomUUID(),digest:'b'.repeat(64)});else if(peer==='claim')retainCalendarCreationJournal(f.context(),crypto.randomUUID(),'b'.repeat(64));else f.map.set('ocs.staff-calendar-intent.v1:'+agencyId+':'+membershipId+':'+claim,'{');
 const before=[...f.map];assert.throws(()=>f.journal.retain(input()));assert.deepEqual([...f.map],before);
});
test('creation reservations in both views respect a command marker, including malformed bytes',()=>{
 for(const raw of [null,'{']){
 const f=commandFixture();if(raw===null)f.journal.retain(input());else f.map.set(calendarCommandStorageKey(agencyId,membershipId),raw);
 const global=createAgencyCalendarCreationJournal(f.options),context=f.context();assert.equal(global.read().blocked,true);assert.equal(staffCalendarCreationPending(context),true);
 assert.throws(()=>global.retain({key:crypto.randomUUID(),digest:'b'.repeat(64)}));assert.throws(()=>retainCalendarCreationJournal(context,crypto.randomUUID(),'b'.repeat(64)));assert.equal(f.map.size,1);
 }
});
test('coexisting historical markers can retire only their own namespace',()=>{
 const f=commandFixture(),c=f.context(),claimKey=crypto.randomUUID();retainCalendarCreationJournal(c,claimKey,'b'.repeat(64));
 const global=createAgencyCalendarCreationJournal(f.options),g=global.retain({key:crypto.randomUUID(),digest:'c'.repeat(64)});
 // Simulate an inherited overlap. Neither recovery deletes the other marker.
 f.map.set(calendarCommandStorageKey(agencyId,membershipId),'{');assert.equal(readCalendarCreationJournal(c).blocked,true);
 retireCalendarCreationJournal(c,claimKey);assert.equal(f.map.size,2);global.retire(g);assert.equal(f.map.size,1);
});
for(const method of ['getItem','setItem','removeItem','key'])test('command storage '+method+' failure preserves safe blocking',()=>{
 const f=commandFixture(),m=f.journal.retain(input());f.storage[method]=()=>{throw Error('Synthetic denied')};
 if(method==='removeItem'){assert.throws(()=>f.journal.retire(m));assert.equal(f.map.size,1)}else if(method==='getItem'){assert.equal(f.journal.read().error,'storage')}else{f.map.clear();if(method==='key')f.map.set('unrelated','opaque');assert.throws(()=>f.journal.retain(input()));assert.equal(f.map.has(calendarCommandStorageKey(agencyId,membershipId)),false)}
});
test('command reservation requires enumerable Storage and rejects mutation during readback',()=>{
 const f=commandFixture();delete f.storage.key;assert.throws(()=>f.journal.retain(input()));assert.equal(f.map.size,0);
 const next=commandFixture(),get=next.storage.getItem;next.storage.getItem=k=>{const raw=get(k);next.auth={...next.auth};return raw};assert.throws(()=>next.journal.retain(input()));assert.equal(next.map.size,0);
});
test('command journal normalizes identity and cannot evaluate an injected getter',()=>{
 const f=commandFixture();let invoked=false;const value=input();Object.defineProperty(value,'digest',{enumerable:true,get(){invoked=true;return'a'.repeat(64)}});assert.throws(()=>f.journal.retain(value));assert.equal(invoked,false);
});
