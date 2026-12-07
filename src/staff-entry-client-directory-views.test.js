import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryDirectory} from './staff-entry-client-directory.js';
import {sharedFixture} from './staff-shared-view-test-fixture.js';
import {sharedDocument,sharedText,flushShared,waitShared} from './staff-shared-view-dom-fixture.js';

const agencyId='11111111-1111-4111-8111-111111111111';
const membershipId='22222222-2222-4222-8222-222222222222';
const savedViewId='77777777-7777-4777-8777-777777777777';
const sharedViewId='99999999-9999-4999-8999-999999999999';
const clientId=n=>`${String(n).padStart(8,'0')}-aaaa-4aaa-8aaa-${String(n).padStart(12,'0')}`;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,enter;const entered=new Promise(done=>{enter=done}),promise=new Promise(done=>{resolve=done;});return{entered,promise,resolve,enter};};
async function waitRead(h,predicate){await waitShared(()=>predicate(h.state.reads));await waitShared(()=>h.by('staffDirectorySearch')&&!h.by('staffDirectorySearch').disabled);}

async function setup(t,{pageSize=25,lang='en',holdPersonalViews=false,capabilities=['clients.read']}={}){
  const doc=sharedDocument(lang),create=doc.createElement.bind(doc);doc.createElement=tag=>{const node=create(tag);node.ownerDocument=doc;return node;};
  const priorDocument=globalThis.document;globalThis.document=doc;t.after(()=>priorDocument===undefined?delete globalThis.document:globalThis.document=priorDocument);
  const workspace=doc.createElement('main');workspace.ownerDocument=doc;doc.body.append(workspace);
  const auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}};
  const state={reads:[],capabilityReads:0,forbiddenLookups:[],views:new Map(),sharedEntities:[],projectionHold:null,
    personalViewReadHold:holdPersonalViews?deferred():null,personalViewReadStarted:deferred(),personalViewReadsCompleted:0,capabilities:[...capabilities]};
  const storeData=new Map(),store={getItem:key=>storeData.get(key)??null,setItem:(key,value)=>storeData.set(key,value),removeItem:key=>storeData.delete(key)};
  const catalog=[{fieldKey:'shared_flag',fieldType:'boolean',label:'Synthetic shared flag',options:[],required:false,version:1},
    {fieldKey:'owner_note',fieldType:'text',label:'Synthetic owner note',options:[],required:false,version:1}];
  const rows=Array.from({length:26},(_,i)=>({id:clientId(i+1),displayName:`Synthetic client ${String(i+1).padStart(2,'0')}`,
    email:null,phone:null,status:i===25?'archived':'active',version:1,createdAt:`2026-01-${String((i%28)+1).padStart(2,'0')}T00:00:00.000Z`,
    customFields:{shared_flag:i%2===0,owner_note:`Private owner value ${i+1}`}}));
  const pageFor=(options,keys=[])=>{
    state.reads.push({options:{...options},keys:[...keys]});
    const matches=rows.filter(row=>(options.status==='all'||row.status===options.status)&&(!options.q||row.displayName.toLowerCase().includes(options.q.toLowerCase())));
    const start=options.cursor==='synthetic-page-2'?pageSize:0;
    const pageItems=matches.slice(start,start+pageSize).map(row=>({...row,customFields:Object.fromEntries(keys.filter(k=>catalog.some(field=>field.fieldKey===k)).map(k=>[k,row.customFields[k]]))}));
    return {items:pageItems,nextCursor:matches.length>start+pageSize?'synthetic-page-2':null,customFieldColumns:catalog.map(field=>({...field}))};
  };
  const shared=sharedFixture('client');
  const api={
    readCapabilitiesSnapshot:async()=>{state.capabilityReads++;return{role:'adjuster',capabilities:[...state.capabilities],accessPolicyVersion:1,accessPolicy:{clientScope:'agency',clientContactVisibility:'hidden',mortgageVisibility:'hidden'}};},
    readClients:async options=>pageFor(options),
    readClientsWithCustomFields:async(options,keys)=>{const page=pageFor(options,keys),hold=state.projectionHold;if(hold){state.projectionHold=null;hold.enter();await hold.promise;}return page;},
    readClient:async id=>({id,displayName:rows.find(row=>row.id===id)?.displayName??'Synthetic client detail',status:'active',version:1,email:null,phone:null}),
    readProperties:async()=>({items:[],nextCursor:null}),
    listPersonalClientViews:async()=>{state.personalViewReadStarted.enter();await state.personalViewReadHold?.promise;state.personalViewReadsCompleted++;return{items:[...state.views.values()]};},
    readCustomFields:async()=>[],
    readPersonalClientView:async id=>state.views.get(id),
    readPersonalClientViewCreationIntent:async()=>({state:'unknown',viewId:null}),
    cancelPersonalClientViewCreationIntent:async()=>({state:'cancelled',viewId:null}),
    createPersonalClientView:async input=>{const row={id:savedViewId,...input,version:1,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z'};state.views.set(row.id,row);return row;},
    updatePersonalClientView:async(id,version,input)=>{const row={id,...input,version:version+1,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-02T00:00:00.000Z'};state.views.set(id,row);return row;},
    deletePersonalClientView:async(id,version)=>{state.views.delete(id);return{id,status:'deleted',version:version+1};},
    sharedViews:async entity=>{state.sharedEntities.push(entity);return shared.sdk;},
  };
  const directory=mountStaffEntryDirectory({workspace,getContext:()=>auth,current:()=>true,clientFor:()=>api,onSessionExpired:()=>{state.sessions=(state.sessions??0)+1;},
    t:(es,en)=>lang==='en'?en:es,storage:()=>store,personalViewOptions:{storage:()=>store,digest:async()=> 'a'.repeat(64),nonce:()=>savedViewId},sharedViewOptions:{storage:()=>store,nonce:()=> '88888888-8888-4888-8888-888888888888'}});
  t.after(()=>directory.dispose());
  const all=()=>doc.body.querySelectorAll('*');
  const by=(key,value)=>all().find(node=>Object.hasOwn(node.dataset,key)&&(value===undefined||node.dataset[key]===value)&&node.isConnected);
  const click=(key,value)=>{const node=by(key,value);assert.ok(node,`${key} ${value??''}`);assert.equal(node.disabled,false,`${key} should be enabled`);node.events.click();return node;};
  const select=(node,value,event='change')=>{assert.ok(node);node.value=value;node.events[event]?.();};
  const wait=(key,value)=>waitShared(()=>by(key,value));
  await wait('staffDirectoryNext');await waitShared(()=>state.reads.length>0);
  const holdNextProjection=()=>{let enter,release;const entered=new Promise(resolve=>{enter=resolve;}),promise=new Promise(resolve=>{release=resolve;});state.projectionHold={promise,enter};return{entered,release};};
  return {doc,workspace,auth,state,api,directory,shared,storeData,all,by,click,select,wait,holdNextProjection,
    personalViewReadStarted:state.personalViewReadStarted.entered,releasePersonalViewRead:()=>state.personalViewReadHold?.resolve(),
    setCatalog:next=>catalog.splice(0,catalog.length,...next),text:()=>sharedText(doc.body)};
}

test('Dedicated directory mounts personal and shared Client views with clients.read alone',async t=>{
  const h=await setup(t);
  assert.equal(h.by('staffDirectoryStatus').value,'all');assert.equal(h.by('staffDirectorySort').value,'name_asc');
  assert.match(h.text(),/Personal client views/);assert.equal(h.by('staffDirectoryCreate'),undefined);
  assert.ok(h.state.reads.every(read=>read.options.status==='all'&&read.options.sort==='name_asc'));
  await waitShared(()=>h.state.capabilityReads>=2);
  const first=h.by('personalViewFocus','choose');assert.ok(first,'personal view controls are attached to the dedicated route');
  h.click('sharedViewOpen');
  await h.wait('sharedViewFocus','received');
  await waitShared(()=>h.state.sharedEntities.length===1);
  assert.deepEqual(h.state.sharedEntities,['client']);
  assert.deepEqual(h.state.forbiddenLookups,[]);
  assert.ok(h.state.capabilityReads>=2);
  assert.ok(h.by('staffDirectoryClient'),'the shared panel leaves the dedicated Client table mounted');
  assert.doesNotMatch(h.text(),/SECRET_|Private owner value/);
});

test('late personal-view refresh preserves a query draft and client focus while paging',async t=>{
  const h=await setup(t,{holdPersonalViews:true});await h.personalViewReadStarted;
  const search=h.by('staffDirectorySearch');search.value='Synthetic client';
  h.all().find(node=>node.tagName==='form').events.submit({preventDefault(){}});
  await waitRead(h,reads=>reads.some(read=>read.options.q==='Synthetic client'&&read.options.cursor===null));
  assert.equal(h.by('staffDirectoryNext').disabled,false,'directory paging remains usable during a personal-view refresh');
  h.click('staffDirectoryNext');
  await waitRead(h,reads=>reads.some(read=>read.options.q==='Synthetic client'&&read.options.cursor==='synthetic-page-2'));
  const target=clientId(26);assert.ok(h.by('staffDirectoryClient',target));
  h.by('staffDirectorySearch').value='Unsaved search draft';h.by('staffDirectoryClient',target).focus();
  h.releasePersonalViewRead();
  await waitShared(()=>h.state.personalViewReadsCompleted===1&&h.by('staffDirectoryClient',target)&&h.doc.activeElement===h.by('staffDirectoryClient',target));
  assert.equal(h.by('staffDirectorySearch').value,'Unsaved search draft');
  assert.deepEqual(h.state.reads.at(-1).options,{q:'Synthetic client',status:'all',sort:'name_asc',cursor:'synthetic-page-2',limit:25});
  assert.equal(h.state.capabilityReads>=2,true);
  h.click('staffDirectoryClient',target);await h.wait('staffDirectoryProfile',target);
});

test('a delayed personal-view refresh cannot replace an opened client-create form',async t=>{
  const h=await setup(t,{holdPersonalViews:true,capabilities:['clients.read','clients.write']});await h.personalViewReadStarted;
  const create=h.by('staffDirectoryCreate');assert.ok(create);assert.equal(create.disabled,false);create.focus();create.events.click();
  await waitShared(()=>h.all().some(node=>node.dataset.clientIntakeFocus==='displayName'));
  const name=h.all().find(node=>node.dataset.clientIntakeFocus==='displayName');assert.equal(h.doc.activeElement,name);
  h.releasePersonalViewRead();await waitShared(()=>h.state.personalViewReadsCompleted===1);await flushShared();
  assert.ok(h.all().some(node=>node.dataset.clientIntakeFocus==='displayName'));
  assert.equal(h.doc.activeElement,h.all().find(node=>node.dataset.clientIntakeFocus==='displayName'));
});

test('Dedicated Client personal v2 view saves current filters and custom column tokens, then applies through page one',async t=>{
  const h=await setup(t);
  const query=h.by('staffDirectorySearch');query.value='Synthetic client 25';h.all().find(node=>node.tagName==='form').events.submit({preventDefault(){}});
  await waitRead(h,reads=>reads.some(read=>read.options.q==='Synthetic client 25'));
  const status=h.by('staffDirectoryStatus');status.value='archived';status.events.change();await waitRead(h,reads=>reads.some(read=>read.options.status==='archived'));
  const sort=h.by('staffDirectorySort');sort.value='name_desc';sort.events.change();await waitRead(h,reads=>reads.some(read=>read.options.sort==='name_desc'));
  const custom=h.by('personalViewFocus','column-custom:shared_flag');assert.ok(custom);custom.checked=true;custom.events.change();
  h.click('personalViewFocus','showColumns');await waitRead(h,reads=>reads.some(read=>read.keys.includes('shared_flag')));
  const name=h.by('personalViewFocus','name');name.value='Synthetic read-only v2';name.events.input();h.click('personalViewFocus','create');
  await waitShared(()=>h.state.views.has(savedViewId));await flushShared();
  const saved=h.state.views.get(savedViewId);assert.equal(saved.configuration.schemaVersion,2);
  assert.deepEqual(saved.configuration,{schemaVersion:2,q:'Synthetic client 25',status:'archived',sort:'name_desc',columns:['displayName','status','custom:shared_flag']});
  const latest=h.state.reads.at(-1);assert.equal(latest.options.cursor,null);assert.deepEqual(latest.keys,['shared_flag']);
  const back=h.by('personalViewFocus','apply');assert.ok(back);
  h.click('personalViewFocus','apply');await waitRead(h,reads=>reads.at(-1)?.options.q==='Synthetic client 25'&&reads.at(-1)?.options.cursor===null);
  assert.equal(h.state.reads.at(-1).options.status,'archived');assert.equal(h.state.reads.at(-1).options.sort,'name_desc');
  assert.deepEqual(h.state.reads.at(-1).keys,['shared_flag']);
  assert.ok(h.by('personalViewFocus','apply'));
});

test('Applying a shared Client view releases directory controls and preserves shared-panel focus',async t=>{
  const h=await setup(t);
  const configuration={schemaVersion:2,q:'Synthetic client',status:'all',sort:'name_asc',columns:['displayName','status']};
  h.shared.views.set(sharedViewId,{id:sharedViewId,entityType:'client',name:'Synthetic shared directory',configuration,version:1,access:'recipient'});
  h.click('sharedViewOpen');await h.wait('sharedViewFocus','received');
  await waitShared(()=>h.shared.calls.some(call=>call[0]==='list'&&call[1]==='received'));
  const choose=h.by('sharedViewFocus','choose');choose.value=sharedViewId;choose.events.change();
  await waitShared(()=>h.by('sharedViewFocus','apply')&&!h.by('sharedViewFocus','apply').disabled);
  const apply=h.by('sharedViewFocus','apply');apply.focus();apply.events.click();
  await waitRead(h,reads=>reads.some(read=>read.options.q==='Synthetic client'&&read.options.cursor===null));
  await waitShared(()=>h.by('staffDirectoryNext')&&!h.by('staffDirectoryNext').disabled);
  assert.equal(h.by('staffDirectorySearch').disabled,false);
  assert.equal(h.by('staffDirectoryStatus').disabled,false);
  assert.equal(h.by('staffDirectorySort').disabled,false);
  assert.equal(h.doc.activeElement,h.by('sharedViewFocus','apply'));
  const query=h.by('staffDirectorySearch');query.value='Synthetic client 01';
  h.all().find(node=>node.tagName==='form').events.submit({preventDefault(){}});
  await waitRead(h,reads=>reads.some(read=>read.options.q==='Synthetic client 01'));
  assert.equal(h.state.reads.at(-1).options.q,'Synthetic client 01');
});

test('Dedicated directory keeps the authorized cursor and row focus across Client360 and return without extra capabilities',async t=>{
  const h=await setup(t);
  const query=h.by('staffDirectorySearch');query.value='Synthetic client';h.all().find(node=>node.tagName==='form').events.submit({preventDefault(){}});
  await waitRead(h,reads=>reads.some(read=>read.options.q==='Synthetic client'));
  const status=h.by('staffDirectoryStatus');status.value='all';status.events.change();await waitRead(h,reads=>reads.length>=3);
  const sort=h.by('staffDirectorySort');sort.value='name_asc';sort.events.change();await waitRead(h,reads=>reads.length>=4);
  h.click('staffDirectoryNext');await h.wait('staffDirectoryClient',clientId(26));
  h.click('staffDirectoryClient',clientId(26));await h.wait('staffDirectoryProfile',clientId(26));
  assert.match(h.text(),/Synthetic client 26/);
  h.click('staffDirectoryBackList');await h.wait('staffDirectoryClient',clientId(26));
  assert.equal(h.doc.activeElement,h.by('staffDirectoryClient',clientId(26)));
  assert.equal(h.by('staffDirectorySearch').value,'Synthetic client');
  const last=h.state.reads.at(-1);assert.equal(last.options.cursor,'synthetic-page-2');assert.equal(last.options.q,'Synthetic client');
  assert.equal(last.options.status,'all');assert.equal(last.options.sort,'name_asc');
  assert.equal(h.state.capabilityReads>0,true);assert.match(h.text(),/Personal client views/);
});

test('Dedicated directory rechecks a held paginated custom-field 200 before adopting its catalog or values',async t=>{
  const h=await setup(t);
  const custom=h.by('personalViewFocus','column-custom:shared_flag');custom.checked=true;custom.events.change();
  h.click('personalViewFocus','showColumns');await waitRead(h,reads=>reads.some(read=>read.keys.includes('shared_flag')));
  const gate=h.holdNextProjection();h.click('staffDirectoryNext');await gate.entered;
  assert.equal(h.state.reads.at(-1).options.cursor,'synthetic-page-2');assert.deepEqual(h.state.reads.at(-1).keys,['shared_flag']);
  // The held page is already a response snapshot. The next GET sees the newly
  // restricted catalog and forces a page-one read before anything is adopted.
  h.setCatalog([{fieldKey:'owner_note',fieldType:'text',label:'Synthetic owner note',options:[],required:false,version:1}]);
  gate.release();
  await waitShared(()=>h.state.reads.at(-1)?.options.cursor===null&&h.by('staffDirectoryNext')&&!h.by('staffDirectoryNext').disabled);
  assert.equal(h.state.reads.at(-1).options.cursor,null);
  assert.equal(h.state.reads.at(-1).keys.includes('shared_flag'),true);
  assert.doesNotMatch(h.text(),/Synthetic shared flag|Private owner value/);
  assert.equal(h.by('staffDirectoryClient',clientId(26)),undefined);
});
