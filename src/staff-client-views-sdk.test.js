import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createStaffClaimsWorkspace} from './staff-claims-workspace.js';
import {projectPersonalClientView,projectPersonalClientViewPage,projectPersonalClientViewDeletion,projectPersonalClientViewCreationIntent} from './staff-client-view-record.js';
const agencyId='11111111-1111-4111-8111-111111111111',id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',key='synthetic-client-view-key-1975';
const fields=()=>({name:'Synthetic personal Client',configuration:{schemaVersion:1,q:'Synthetic search',status:'active',sort:'name_asc',columns:['displayName','email']}});
const record=()=>({id,...fields(),version:1,createdAt:'2026-11-12T10:00:00.000Z',updatedAt:'2026-11-12T10:00:00.000Z'});
const json=(status,body)=>({status,ok:status>=200&&status<300,json:async()=>body});
const invalid=/vista de clientes no pasó/;

test('ClientView response projection is closed, detached, canonical and deeply frozen',()=>{
 const source=record(),view=projectPersonalClientView(source,id.toUpperCase());assert.notEqual(view,source);assert.notEqual(view.configuration,source.configuration);assert.notEqual(view.configuration.columns,source.configuration.columns);assert.ok(Object.isFrozen(view)&&Object.isFrozen(view.configuration)&&Object.isFrozen(view.configuration.columns));
 source.name='Changed';source.configuration.columns.push('phone');assert.equal(view.name,fields().name);assert.deepEqual(view.configuration.columns,['displayName','email']);assert.equal(projectPersonalClientView({...record(),id:id.toUpperCase()}).id,id);
 assert.deepEqual(projectPersonalClientView(Object.assign(Object.create(null),record())),view);
 for(const patch of [{ownerActorId:id},{agencyId},{creationKeyHash:'Synthetic'},{id:other},{version:0},{version:1.5},{version:Number.MAX_SAFE_INTEGER+1},{createdAt:'2026-02-30T00:00:00Z'},{updatedAt:'2026-11-12'},{configuration:{...fields().configuration,clientId:null}},{configuration:{...fields().configuration,columns:['claimNumber']}}])assert.throws(()=>projectPersonalClientView({...record(),...patch},id),invalid);
 assert.throws(()=>projectPersonalClientView({...record(),version:2},id,3),invalid);assert.equal(projectPersonalClientView({...record(),version:3},id,3).version,3);
});
test('ClientView records and pages reject getters, prototypes, symbols, sparse arrays and duplicate IDs without evaluating getters',()=>{
 let reads=0;const getter={...record()};Object.defineProperty(getter,'name',{get(){reads++;return 'Synthetic';},enumerable:true});
 const hidden={...record()};Object.defineProperty(hidden,'hidden',{value:true});
 for(const value of [getter,hidden,Object.assign(Object.create({inherited:true}),record()),{...record(),[Symbol('hidden')]:true}])assert.throws(()=>projectPersonalClientView(value),invalid);
 const arrayGetter=[record()];Object.defineProperty(arrayGetter,'0',{get(){reads++;return record();}});
 const arrayExtra=[record()];arrayExtra.extra=true;const arraySymbol=[record()];arraySymbol[Symbol('x')]=true;
 for(const items of [arrayGetter,arrayExtra,arraySymbol,Array(1),[record(),{...record(),id:id.toUpperCase()}],Array(101).fill(record())])assert.throws(()=>projectPersonalClientViewPage({items}),invalid);
 assert.equal(reads,0);assert.deepEqual(projectPersonalClientViewPage({items:[]}),{items:[]});assert.ok(Object.isFrozen(projectPersonalClientViewPage({items:[record()]}).items));
 assert.throws(()=>projectPersonalClientViewPage({items:[record()],nextCursor:null}),invalid);
});
test('ClientView deletion and creation-intent responses stay minimal and version-aware',()=>{
 const deletion=projectPersonalClientViewDeletion({id,status:'deleted',version:2},id,1);assert.ok(Object.isFrozen(deletion));
 for(const value of [{id:other,status:'deleted',version:2},{id,status:'deleted',version:1},{id,status:'active',version:2},{id,status:'deleted',version:2,name:'Synthetic'}])assert.throws(()=>projectPersonalClientViewDeletion(value,id,1),invalid);
 for(const state of ['unknown','deleted','cancelled'])assert.deepEqual(projectPersonalClientViewCreationIntent({state,viewId:null}),{state,viewId:null});
 assert.deepEqual(projectPersonalClientViewCreationIntent({state:'created',viewId:id.toUpperCase()}),{state:'created',viewId:id});
 for(const value of [{state:'created',viewId:null},{state:'unknown',viewId:id},{state:'cancelled',viewId:null,key},{state:'purged',viewId:null},{state:'deleted',viewId:other}])assert.throws(()=>projectPersonalClientViewCreationIntent(value),invalid);
});

test('ClientView SDK sends seven relative own-agency methods with closed frozen projections and no DELETE body',async()=>{
 const calls=[],responses=[{items:[record()]},record(),record(),{...record(),version:2},{id,status:'deleted',version:3},{state:'created',viewId:id},{state:'cancelled',viewId:null}];
 const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(path,options)=>{calls.push({path,options});return json(path==='/v1/client-views'&&options.method==='POST'?201:200,responses.shift());}});
 assert.ok(Object.isFrozen(await client.listPersonalClientViews()));assert.equal((await client.readPersonalClientView(id.toUpperCase())).id,id);assert.equal((await client.createPersonalClientView(fields(),key)).version,1);assert.equal((await client.updatePersonalClientView(id,1,fields(),key+'-update')).version,2);assert.deepEqual(await client.deletePersonalClientView(id,2,key+'-delete'),{id,status:'deleted',version:3});assert.equal((await client.readPersonalClientViewCreationIntent(key)).state,'created');assert.equal((await client.cancelPersonalClientViewCreationIntent(key)).state,'cancelled');
 assert.deepEqual(calls.map(c=>[c.options.method??'GET',c.path]),[['GET','/v1/client-views'],['GET','/v1/client-views/'+id],['POST','/v1/client-views'],['PATCH','/v1/client-views/'+id],['DELETE','/v1/client-views/'+id],['GET','/v1/client-views/creation-intent'],['POST','/v1/client-views/creation-intent/cancel']]);
 for(const {options} of calls){assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');assert.equal(options.headers['x-ocs-agency-id'],agencyId);assert.equal(options.headers.accept,'application/json');assert.equal(options.headers.authorization,undefined);}
 assert.deepEqual(JSON.parse(calls[2].options.body),fields());assert.equal(calls[3].options.headers['if-match'],'"1"');assert.equal(calls[4].options.headers['if-match'],'"2"');assert.equal(calls[4].options.body,undefined);assert.equal(calls[4].options.headers['content-type'],undefined);assert.equal(calls[5].options.headers['idempotency-key'],key);assert.equal(calls[6].options.body,'{}');
});
test('ClientView SDK validates input before network and snapshots caller input before await',async()=>{
 let calls=0,lastBody,release;const gate=new Promise(resolve=>{release=resolve;});const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(path,options)=>{calls++;lastBody=options.body;await gate;return json(201,record());}});
 for(const bad of [{...fields(),agencyId},{...fields(),ownerActorId:id},{...fields(),configuration:{...fields().configuration,clientId:null}},{...fields(),configuration:{...fields().configuration,cursor:'x'}},{...fields(),configuration:{...fields().configuration,columns:['claimNumber']}}])await assert.rejects(()=>client.createPersonalClientView(bad,key));
 for(const badId of ['bad',{},null])await assert.rejects(()=>client.readPersonalClientView(badId));
 for(const badVersion of [0,-1,1.5,'1',Infinity,Number.MAX_SAFE_INTEGER+1]){await assert.rejects(()=>client.updatePersonalClientView(id,badVersion,fields(),key));await assert.rejects(()=>client.deletePersonalClientView(id,badVersion,key));}
 for(const badKey of ['',15,'short','x'.repeat(129),'x'.repeat(16)+'\n']){await assert.rejects(()=>client.createPersonalClientView(fields(),badKey));await assert.rejects(()=>client.readPersonalClientViewCreationIntent(badKey));await assert.rejects(()=>client.cancelPersonalClientViewCreationIntent(badKey));}
 assert.equal(calls,0);const mutable=fields(),original=fields(),pending=client.createPersonalClientView(mutable,key);mutable.name='Caller changed';mutable.configuration.q='Later query';mutable.configuration.columns.push('phone');assert.deepEqual(JSON.parse(lastBody),original);release();await pending;assert.equal(calls,1);
});
test('ClientView SDK rejects malformed responses and stale versions for every method',async()=>{
 const cases=[['listPersonalClientViews',[],{items:[record()],ownerActorId:id}],['readPersonalClientView',[id],{...record(),id:other}],['createPersonalClientView',[fields(),key],{...record(),configuration:{...fields().configuration,columns:['claimNumber']}}],['updatePersonalClientView',[id,3,fields(),key],{...record(),version:2}],['deletePersonalClientView',[id,3,key],{id,status:'deleted',version:3}],['readPersonalClientViewCreationIntent',[key],{state:'unknown',viewId:id}],['cancelPersonalClientViewCreationIntent',[key],{state:'cancelled',viewId:null,name:'Synthetic'}]];
 for(const [method,args,response] of cases){let calls=0;const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>{calls++;return json(200,response);}});await assert.rejects(()=>client[method](...args),invalid);assert.equal(calls,1);}
});
test('ClientView SDK keeps status-specific Client errors minimal and never retries on denial or lost ACK',async()=>{
 for(const status of [401,403,404,409,412,422,500,503])for(const mutation of [false,true]){let calls=0;const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>{calls++;return json(status,{detail:'PRIVATE-SYNTHETIC-SERVER-DETAIL'});}});await assert.rejects(()=>mutation?client.updatePersonalClientView(id,1,fields(),key):client.readPersonalClientView(id),error=>error.status===status&&!error.message.includes('PRIVATE-')&&!error.message.includes('claims')&&(status===401||![403,404,412].includes(status)||error.message.includes('clientes')));assert.equal(calls,1);}
 for(const mutation of [false,true]){const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>({status:200,ok:true,json:async()=>{throw Error('PRIVATE-SYNTHETIC-PARSER');}})});await assert.rejects(()=>mutation?client.createPersonalClientView(fields(),key):client.listPersonalClientViews(),invalid);}
 let calls=0;const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>{calls++;throw Error('Synthetic lost ACK');}});await assert.rejects(()=>client.createPersonalClientView(fields(),key),/lost ACK/);assert.equal(calls,1);
});
