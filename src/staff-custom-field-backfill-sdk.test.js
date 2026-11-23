import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createStaffCustomFieldBackfillSdk,prepareBackfillCommand,backfillWriteReference,backfillCommandDigest,projectBackfill,projectBackfillIntent} from './staff-custom-field-backfill-sdk.js';
const fieldId=randomUUID(),recordId=randomUUID(),backfillId=randomUUID(),actor=randomUUID(),reviewer=randomUUID(),nonce=()=>randomUUID();
const row=(status='draft',items=[])=>({id:backfillId,customFieldId:fieldId,entityType:'client',fieldVersion:1,setRequired:false,items,itemCount:1,status,version:1,createdBy:actor,decidedBy:['applied','rejected'].includes(status)?reviewer:null,createdAt:'2026-11-18T10:00:00.000Z',updatedAt:'2026-11-18T10:00:00.000Z',decidedAt:['applied','rejected'].includes(status)?'2026-11-18T10:00:00.000Z':null});
const staged=()=>[{recordId,expectedVersion:1,value:'Synthetic <b>literal</b>'}];
const input=(kind='create')=>({kind,targetId:kind==='create'?null:backfillId,version:kind==='create'?null:1,key:nonce(),fieldId:kind==='create'?fieldId:null,body:kind==='create'?{fieldVersion:1,items:[{recordId,value:'Synthetic'}]}:kind==='decide'?{decision:'approve'}:{}});
test('Backfill captures frozen commands before await; digest requires branded immutable input and current context',async()=>{
  const raw=input(),c=prepareBackfillCommand(raw);raw.body.items[0].value='changed';raw.body.items.push({recordId:randomUUID(),value:'extra'});assert.equal(c.body.items.length,1);assert.equal(c.body.items[0].value,'Synthetic');assert.equal(c.body.makeRequired,false);assert.ok(Object.isFrozen(c.body.items[0]));
  const hash=await backfillCommandDigest(c,{current:()=>true});assert.match(hash,/^[a-f0-9]{64}$/);await assert.rejects(backfillCommandDigest({...c},{current:()=>true}));await assert.rejects(backfillCommandDigest(c));let n=0;await assert.rejects(backfillCommandDigest(c,{current:()=>++n===1}),/context changed/);
});
test('Backfill rejects accessors, symbol/hidden props, sparse arrays, duplicate IDs and malformed bounded values without invoking getters',()=>{
  let invoked=false;const raw=input();Object.defineProperty(raw.body,'fieldVersion',{get(){invoked=true;return 1},enumerable:true});assert.throws(()=>prepareBackfillCommand(raw));assert.equal(invoked,false);
  for(const mutate of [v=>v.extra=true,v=>v[Symbol()]=1,v=>Object.defineProperty(v,'secret',{value:1}),v=>v.body.items=new Array(1),v=>v.body.items.push({...v.body.items[0]}),v=>v.body.items[0].recordId='not-id',v=>v.body.items[0].value=NaN,v=>v.body.items[0].value=null,v=>v.body.items[0].value='x'.repeat(2001),v=>v.body.items[0].value=1e13,v=>v.body.items[0].expectedVersion=1,v=>v.body.makeRequired='yes',v=>v.body.fieldVersion=0,v=>v.key='x'.repeat(15),v=>v.key='x'.repeat(129),v=>v.key='x'.repeat(16)+'\n']){const v=input();mutate(v);assert.throws(()=>prepareBackfillCommand(v));}
  for(const kind of ['submit','decide','cancel']){const v=input(kind);assert.ok(prepareBackfillCommand(v));v.body.extra=true;assert.throws(()=>prepareBackfillCommand(v));}
});
test('Backfill projection separates redacted summaries, staged details and erased terminals',()=>{
  assert.ok(projectBackfill(row(),{items:'summary'}));assert.throws(()=>projectBackfill(row()));const detail=projectBackfill(row('pending',staged()));assert.ok(Object.isFrozen(detail.items[0]));assert.equal(detail.items[0].value,'Synthetic <b>literal</b>');
  for(const status of ['applied','rejected','cancelled']){assert.ok(projectBackfill(row(status)));assert.throws(()=>projectBackfill(row(status,staged())));}
  for(const mutate of [v=>v.extra=1,v=>v.createdAt='2026-02-30T12:00:00Z',v=>v.decidedBy=actor,v=>v.items[0].expectedVersion=0,v=>v.items[0].extra=1,v=>v.itemCount=2]){const v=row('pending',staged());mutate(v);assert.throws(()=>projectBackfill(v));}
  assert.throws(()=>projectBackfill(row('applied'),{targetId:randomUUID()}));assert.throws(()=>projectBackfill(row('applied'),{fieldId:randomUUID()}));assert.throws(()=>projectBackfill(row('applied'),{minVersion:2}));
});
test('Backfill strict paginated SDK binds status/limit/cursor and rejects invalid pages before exposure',async()=>{
  let page={items:[row()],nextCursor:'page-2'},requests=[];const sdk=createStaffCustomFieldBackfillSdk({read:async path=>{requests.push(path);return page},write:async()=>{}});
  const p=await sdk.list({status:'draft',limit:1});assert.equal(p.nextCursor,'page-2');assert.equal(requests[0],'/v1/agency/custom-field-backfills?limit=1&status=draft');page={items:[row()],nextCursor:null};await sdk.list({cursor:'page-2'});assert.match(requests[1],/cursor=page-2/);
  for(const next of [{items:[],nextCursor:'same'},{items:[row(),row()],nextCursor:null},{items:[row('applied')],nextCursor:null},{items:[row('draft',staged())],nextCursor:null},{items:[row()],nextCursor:'page-2'},{items:[row()],nextCursor:null,secret:'no'}]){page=next;await assert.rejects(sdk.list({status:'draft',limit:1,cursor:'page-2'}));}
  const count=requests.length;for(const options of [{limit:101},{status:'unknown'},{cursor:''},{limit:1.1},{extra:true}])await assert.rejects(sdk.list(options));assert.equal(requests.length,count);
});
test('Backfill SDK maps four commands with original nonce/version and distinct business/technical cancel paths',async()=>{
  const calls=[],sdk=createStaffCustomFieldBackfillSdk({read:async()=>row('draft',staged()),write:async(path,options)=>{calls.push({path,options});return row();}});
  const created=prepareBackfillCommand(input());await sdk.execute(created);assert.equal(calls[0].path,'/v1/agency/custom-fields/'+fieldId+'/backfills');assert.equal(calls[0].options.headers['idempotency-key'],created.key);assert.deepEqual(calls[0].options.body,created.body);
  for(const kind of ['submit','decide','cancel']){const c=prepareBackfillCommand(input(kind));const live=createStaffCustomFieldBackfillSdk({read:async()=>{},write:async(path,options)=>{calls.push({path,options});return row('applied');}});await live.execute(c);assert.equal(calls.at(-1).path,'/v1/agency/custom-field-backfills/'+backfillId+'/'+(kind==='decide'?'decision':kind));assert.equal(calls.at(-1).options.headers['if-match'],'"1"');assert.equal(calls.at(-1).options.headers['idempotency-key'],c.key);}
  assert.equal((await sdk.get(backfillId)).id,backfillId);await assert.rejects(sdk.execute({...created}));await assert.rejects(sdk.get('invalid'));
});
test('Backfill intent is closed and bound to kind/ref; fence never accepts unknown or a mismatched committed target',async()=>{
  for(const kind of ['create','submit','decide','cancel']){const i=input(kind),ref=backfillWriteReference({kind,targetId:i.targetId,version:i.version,key:i.key}),calls=[],sdk=createStaffCustomFieldBackfillSdk({read:async(path,headers)=>{calls.push({path,headers});return {...ref,key:undefined}},write:async()=>{}});await assert.rejects(sdk.intent(ref));
    for(const state of ['unknown','legacy','committed','cancelled']){const v={kind,targetId:ref.targetId,version:ref.version,state,recordId:state==='committed'?backfillId:null};assert.equal(projectBackfillIntent(v,ref).state,state);if(['unknown','legacy'].includes(state))assert.throws(()=>projectBackfillIntent(v,ref,{fence:true}));}
    const v={kind,targetId:ref.targetId,version:ref.version,state:'cancelled',recordId:null},transport=createStaffCustomFieldBackfillSdk({read:async(path,headers)=>{calls.push({path,headers});return v},write:async(path,options)=>{calls.push({path,options});return v}});await transport.intent(ref);await transport.intent(ref,'fence');assert.match(calls.at(-1).path,/write-intent\/cancel$/);assert.deepEqual(calls.at(-1).options.body,{kind,targetId:ref.targetId,version:ref.version});assert.equal(calls.at(-1).options.headers['idempotency-key'],ref.key);assert.match(calls.at(-2).path,new RegExp('kind='+kind));
    assert.throws(()=>projectBackfillIntent({...v,extra:1},ref));assert.throws(()=>projectBackfillIntent({...v,version:2},ref));if(kind!=='create')assert.throws(()=>projectBackfillIntent({...v,state:'committed',recordId:randomUUID()},ref));
  }
});
