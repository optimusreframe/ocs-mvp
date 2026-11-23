import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarSetup,calendarDom} from './staff-agency-calendar-test-fixture.js';
import {calendarCommandStorageKey} from './calendar-command-journal.js';
for(const arrival of ['before-form','after-review'])test('agency creation cannot dispatch while command correlation arrives '+arrival,async()=>{
 const f=calendarSetup({caps:['calendar.read','calendar.write','tasks.read']}),map=new Map(),store={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};let writes=0;f.client.createCalendarEvent=async()=>{writes++;throw Error('must not dispatch')};const controller=f.create({getStorage:()=>store});await controller.verify();
 if(arrival==='after-review'){assert.equal(controller.creation.begin(),true);controller.creation.draft({title:'Synthetic meeting',eventType:'meeting',startsAt:'2026-11-16T10:00',endsAt:'2026-11-16T11:00',description:'',location:''});assert.equal(await controller.creation.prepare(),true)}
 const {agencyId,membershipId}=f.auth.selectedAgency,key=calendarCommandStorageKey(agencyId,membershipId);
 map.set(key,'{');assert.equal(controller.creation.view().canStart,false);assert.equal(controller.creation.begin(),false);assert.equal(await controller.creation.confirm(),false);assert.equal(writes,0);assert.equal(map.get(key),'{');map.delete(key);assert.equal(controller.creation.view().canStart,true);
});

for(const language of ['en','es'])test('Calendar creation explains a pending command in '+language,async t=>{
 const f=calendarSetup({caps:['calendar.read','calendar.write','tasks.read']}),{agencyId,membershipId}=f.auth.selectedAgency,key=calendarCommandStorageKey(agencyId,membershipId),map=new Map([[key,'{']]),store={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},d=calendarDom(t,{...f.options,getStorage:()=>store},language);await d.ready();assert.equal(d.button('create:new').disabled,true);assert.match(d.text(),language==='en'?/Calendar change is awaiting confirmation/:/cambio de calendario pendiente de confirmación/);assert.equal(d.all().some(n=>n.getAttribute('role')==='status'&&n.textContent.includes(language==='en'?'awaiting confirmation':'pendiente de confirmación')),true);assert.equal(map.get(key),'{');
});
