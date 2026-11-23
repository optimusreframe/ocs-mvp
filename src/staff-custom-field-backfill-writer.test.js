import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createBackfillWriter} from './staff-custom-field-backfill-writer.js';
import {createStaffCustomFieldBackfillSdk} from './staff-custom-field-backfill-sdk.js';
const fieldId=randomUUID(),recordId=randomUUID(),backfillId=randomUUID(),principal=randomUUID();
const proposal=(items=[])=>({id:backfillId,customFieldId:fieldId,entityType:'client',fieldVersion:1,setRequired:false,items,itemCount:1,status:'draft',version:1,createdBy:principal,decidedBy:null,createdAt:'2026-11-18T10:00:00Z',updatedAt:'2026-11-18T10:00:00Z',decidedAt:null});
const input=()=>({kind:'create',targetId:null,version:null,fieldId,body:{fieldVersion:1,items:[{recordId,value:'PRIVATE synthetic RAM only'}]}});
function setup(){
  let auth={mode:'workspace-unavailable',selectedAgency:{agencyId:randomUUID(),membershipId:randomUUID(),role:'agency_admin'}},cut='before',state='unknown',denied=0,caps={role:'agency_admin',capabilities:['agency.access.manage']},pause=null;
  const map=new Map(),calls=[],storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const sdk=createStaffCustomFieldBackfillSdk({read:async(path,headers)=>{calls.push({path,headers});if(path.includes('write-intent'))return{kind:'create',targetId:null,version:null,state,recordId:state==='committed'?backfillId:null};return proposal([{recordId,expectedVersion:1,value:'PRIVATE synthetic RAM only'}]);},write:async(path,options)=>{calls.push({path,options});if(path.includes('write-intent')){state='cancelled';return{kind:'create',targetId:null,version:null,state,recordId:null};}if(cut==='before')throw Error('transport');state='committed';if(cut==='after')throw Error('ACK loss');return proposal();}});
  const config={getContext:()=>auth,getStorage:()=>storage,current:()=>true,client:{customFieldBackfills:()=>sdk,async readCapabilitiesSnapshot(){if(pause)await pause;return caps;}},onDenied:()=>denied++};
  return{map,calls,storage,config,get auth(){return auth},set auth(v){auth=v},set cut(v){cut=v},set state(v){state=v},set caps(v){caps=v},set pause(v){pause=v},get denied(){return denied},writer:()=>createBackfillWriter(config)};
}
test('Backfill writer preserves only minimal marker; exact RAM retry is frozen before asynchronous admission',async()=>{
  const h=setup();let release;h.pause=new Promise(r=>release=r);const w=h.writer(),v=input(),pending=w.submit(v);v.body.items[0].value='changed';v.body.items=[];release();await pending;
  assert.equal(w.view().canRetry,true);assert.doesNotMatch([...h.map.values()].join(),/PRIVATE|fieldId|items|value/);h.cut=null;await w.recover('retry');const writes=h.calls.filter(x=>x.options);assert.equal(writes.length,2);assert.deepEqual(writes[0],writes[1]);assert.equal(writes[1].options.body.items[0].value,'PRIVATE synthetic RAM only');assert.equal(h.map.size,0);assert.equal(w.view().message,'saved');w.dispose();
});
test('Backfill reload has no RAM retry; lookup committed never redispatches, unknown only fence prevents future command',async()=>{
  for(const cut of ['before','after']){const h=setup();h.cut=cut;let w=h.writer();await w.submit(input());const writes=h.calls.filter(x=>x.options).length;w.dispose();w=h.writer();assert.equal(w.view().canRetry,false);await w.recover('retry');assert.equal(h.calls.filter(x=>x.options).length,writes);if(cut==='before'){assert.equal(w.view().message,'unknown');await w.recover('fence');assert.equal(w.view().message,'cancelled');}else assert.equal(w.view().message,'saved');assert.equal(h.map.size,0);w.dispose();}
});
test('Backfill authority loss retains marker and drops RAM; context replacement redacts and refuses late writes',async()=>{
  const h=setup(),w=h.writer();await w.submit(input());const writes=h.calls.filter(x=>x.options).length;h.caps={role:'assistant',capabilities:[]};await w.recover('retry');assert.equal(h.denied,1);assert.equal(w.view().canRetry,false);assert.equal(h.map.size,1);assert.equal(h.calls.filter(x=>x.options).length,writes);w.dispose();
  const late=setup();let release;late.pause=new Promise(r=>release=r);const other=late.writer(),pending=other.submit(input());late.auth={...late.auth,selectedAgency:{...late.auth.selectedAgency}};release();await pending;assert.equal(late.calls.length,0);assert.equal(other.view().locked,true);other.dispose();
});
test('Backfill writers share Task lease before marker; storage failure prevents dispatch and corrupt marker blocks writes',async()=>{
  const h=setup();let release;h.pause=new Promise(r=>release=r);const a=h.writer(),b=h.writer(),first=a.submit(input());assert.equal(await b.submit(input()),false);release();await first;assert.equal(h.calls.filter(x=>x.options).length,1);assert.equal(b.view().locked,true);a.dispose();b.dispose();
  const broken=setup();broken.storage.setItem=()=>{};const c=broken.writer();await c.submit(input());assert.equal(broken.calls.length,0);assert.equal(c.view().message,'storage');c.dispose();
  const corrupt=setup(),d=corrupt.writer();await d.submit(input());const storageKey=[...corrupt.map.keys()][0],count=corrupt.calls.length;corrupt.map.set(storageKey,'{"body":"unexpected"}');assert.equal(d.view().storageError,true);assert.equal(await d.submit(input()),false);await d.recover('retry');assert.equal(corrupt.calls.length,count);d.dispose();
});
