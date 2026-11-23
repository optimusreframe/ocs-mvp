import test from 'node:test';
import assert from 'node:assert/strict';
import{taskActivityQuery,projectTaskActivityPage}from'./task-activity-page.js';
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const row=()=>({id:other,eventType:'task.updated',objectType:'task',objectId:id,result:'success',fromStatus:'open',toStatus:'done',occurredAt:'2026-11-19T12:00:00.123456Z'}),page=()=>({items:[row()],nextCursor:null});
test('task activity query validates closed input before dispatch and encodes its cursor',()=>{
 assert.deepEqual(taskActivityQuery(id),{path:'/v1/tasks/'+id+'/activity?limit=25',limit:25});assert.match(taskActivityQuery(id,{cursor:'a+b/&',limit:100}).path,/cursor=a%2Bb%2F%26/);
 for(const options of [null,[],{private:'SYNTHETIC'},{limit:0},{limit:101},{cursor:''},{cursor:'x'.repeat(501)},Object.defineProperty({},'cursor',{get(){throw Error('getter')}})])assert.throws(()=>taskActivityQuery(id,options),/Invalid task activity query/);
 assert.throws(()=>taskActivityQuery('not-an-id'),/Invalid/);
});
test('task activity projection is minimal, immutable and bound to exact Task',()=>{
 const original=page(),out=projectTaskActivityPage(original,id);assert.deepEqual(out,original);original.items[0].eventType='changed';assert.equal(out.items[0].eventType,'task.updated');assert.ok(Object.isFrozen(out)&&Object.isFrozen(out.items)&&Object.isFrozen(out.items[0]));assert.throws(()=>projectTaskActivityPage(page(),other),/did not pass/);
});
test('task activity rejects private extensions, accessors, wrong object and invalid transitions',()=>{
 for(const change of [{private:'SYNTHETIC'},{objectType:'claim'},{objectId:other},{result:'unknown'},{fromStatus:null},{toStatus:'open'},{occurredAt:'private'},{eventType:''}])assert.throws(()=>projectTaskActivityPage({items:[{...row(),...change}],nextCursor:null},id),/did not pass/);
 assert.throws(()=>projectTaskActivityPage(Object.defineProperty(page(),'items',{get(){throw Error('getter')}}),id),/did not pass/);
 assert.throws(()=>projectTaskActivityPage({items:[row(),row()],nextCursor:null},id),/did not pass/);assert.throws(()=>projectTaskActivityPage({items:[],nextCursor:'loop'},id),/did not pass/);assert.throws(()=>projectTaskActivityPage({...page(),raw:'PRIVATE'},id),/did not pass/);
 assert.deepEqual(projectTaskActivityPage({items:[{...row(),fromStatus:null,toStatus:null}],nextCursor:null},id).items[0].fromStatus,null);
});

test('task activity rejects sparse and accessor arrays without evaluating them',()=>{assert.throws(()=>projectTaskActivityPage({items:new Array(1),nextCursor:null},id),/did not pass/);const items=[row()];Object.defineProperty(items,'0',{get(){throw Error('getter')}});assert.throws(()=>projectTaskActivityPage({items,nextCursor:null},id),/did not pass/)});

test('task activity bounds dense-array validation before inspecting oversized sparse content',()=>{assert.throws(()=>projectTaskActivityPage({items:new Array(100000000),nextCursor:null},id),/did not pass/)});
