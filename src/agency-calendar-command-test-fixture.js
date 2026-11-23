import {calendarSetup,calendarEvent} from './staff-agency-calendar-test-fixture.js';
export async function agencyCommandSetup(){
 const f=calendarSetup({caps:['calendar.read','calendar.write','tasks.read']}),map=new Map(),store={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k),key:i=>[...map.keys()][i]??null,get length(){return map.size}},wire=[],outcomes=new Map(),hooks={};
 let record=calendarEvent({eventType:'reminder',startsAt:'2026-10-31T04:00:00.654321Z',endsAt:'2026-10-31T05:00:00.654321Z'});
 f.hooks.events=async()=>({items:[record],nextCursor:null});f.hooks.reminders=async()=>({items:record.status==='scheduled'?[record]:[],nextCursor:null,asOf:'2026-11-15T12:00:00.000000Z'});f.hooks.event=async()=>record;
 f.client.readCalendarEvent=async(parent,id)=>{wire.push(['source',parent,id]);return hooks.source?hooks.source():record};
 const result=(parent,id,input,key)=>({eventId:id,claimId:parent,...input,state:outcomes.get(key)??'unknown',recordId:outcomes.get(key)==='committed'?id:null});
 f.client.readCalendarWriteIntent=async(parent,id,input,key)=>{wire.push(['lookup',parent,id,input,key]);return hooks.lookup?hooks.lookup(parent,id,input,key):result(parent,id,input,key)};
 f.client.cancelCalendarWriteIntent=async(parent,id,input,key)=>{wire.push(['fence',parent,id,input,key]);if(!outcomes.has(key))outcomes.set(key,'cancelled');return result(parent,id,input,key)};
 async function mutate(action,parent,id,version,payload,key){wire.push([action,parent,id,version,payload,key]);if(hooks.beforeWrite)await hooks.beforeWrite();if(version!==record.version)throw Object.assign(Error('Synthetic stale version'),{status:412});if(outcomes.get(key)==='cancelled')throw Object.assign(Error('Synthetic fenced'),{status:409});record=Object.freeze({...record,...payload,version:version+1});outcomes.set(key,'committed');return hooks.write?hooks.write(record):record}
 f.client.updateCalendarEvent=(parent,id,version,payload,key)=>mutate('edit',parent,id,version,payload,key);
 f.client.completeCalendarReminder=(parent,id,version,key)=>mutate('complete',parent,id,version,{status:'completed'},key);
 f.client.cancelCalendarEvent=(parent,id,version,key)=>mutate('cancel',parent,id,version,{status:'cancelled'},key);
 const controller=f.create({getStorage:()=>store});await controller.verify();
 return{f,map,store,wire,hooks,outcomes,controller,get record(){return record},set record(value){record=value},newController:()=>f.create({getStorage:()=>store}),async review(action='complete'){if(!await controller.commands.begin(action,record))throw Error('Synthetic command did not begin');if(action==='edit'&&!await controller.commands.prepare())throw Error('Synthetic command did not prepare')}};
}
