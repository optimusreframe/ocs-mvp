import test from 'node:test';
import assert from 'node:assert/strict';
import { mountAttachmentQuarantineWorkspace } from './attachment-quarantine-workspace.js';

class FakeElement {
  constructor(tagName) { this.tagName=tagName;this.children=[];this.dataset={};this.attributes={};this.listeners={};this.value='';this.textContent=''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children=[...nodes]; }
  setAttribute(name,value) { this.attributes[name]=value; }
  addEventListener(name,handler) { this.listeners[name]=handler; }
  get textContentDeep() { return [this.textContent,...this.children.map(child=>typeof child==='string'?child:child.textContentDeep??child.textContent??'')].join(' '); }
}

function deferred() { let resolve;const promise=new Promise(done=>{resolve=done});return {promise,resolve}; }
const emptyStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};

test('quarantine discards a pending list response after agency scope changes',async()=>{
  const previousDocument=globalThis.document;
  const pending=deferred();
  let scope='agency-a|Admin|manage';
  const container=new FakeElement('main');
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>String(text)};
  try {
    mountAttachmentQuarantineWorkspace({
      container,
      tenantId:'agency-a',
      canManage:()=>true,
      scopeKey:()=>scope,
      listQuarantineRecords:()=>pending.promise,
      createQuarantineRecord:async()=>null,
      transitionQuarantineRecord:async()=>null,
      listClaims:async()=>({items:[],nextCursor:null}),
      storage:emptyStorage,
    });
    const workspace=container.children[0];
    scope='agency-b|Admin|manage';
    pending.resolve({items:[{id:'synthetic-old-agency',status:'quarantine_pending_simulation',version:1,policyVersion:1,externalServices:false,containsFileBytes:false,fileName:'old-agency-demo.pdf',category:'policy_documents',mediaType:'application/pdf',sizeBytes:10}],nextCursor:null,externalServices:false});
    await new Promise(resolve=>setImmediate(resolve));
    const list=workspace.children.find(child=>child.dataset.attachmentQuarantineList!==undefined);
    assert.ok(list);
    assert.equal(list.textContentDeep.includes('old-agency-demo.pdf'),false);
    assert.equal(list.textContentDeep.includes('Cambió el rol, permiso o agencia'),true);
    assert.equal(list.children.some(child=>child.dataset.attachmentQuarantineId==='synthetic-old-agency'),false);
  } finally {
    if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;
  }
});

test('quarantine clears previously loaded records after access is revoked',async()=>{
  const previousDocument=globalThis.document;
  let canManage=true;
  const container=new FakeElement('main');
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>String(text)};
  try {
    mountAttachmentQuarantineWorkspace({
      container,
      tenantId:'agency-a',
      canManage:()=>canManage,
      scopeKey:()=>`agency-a|Admin|${canManage?'manage':'denied'}`,
      listQuarantineRecords:async()=>({items:[{id:'synthetic-admin-only',status:'quarantine_pending_simulation',version:1,policyVersion:1,externalServices:false,containsFileBytes:false,fileName:'policy-demo.pdf',category:'policy_documents',mediaType:'application/pdf',sizeBytes:10}],nextCursor:null,externalServices:false}),
      createQuarantineRecord:async()=>null,
      transitionQuarantineRecord:async()=>null,
      storage:emptyStorage,
    });
    await new Promise(resolve=>setImmediate(resolve));
    const workspace=container.children[0];
    const list=workspace.children.find(child=>child.dataset.attachmentQuarantineList!==undefined);
    assert.ok(list.textContentDeep.includes('policy-demo.pdf'));
    canManage=false;
    await list.listeners.click({target:{closest:()=>({dataset:{attachmentQuarantineAction:'refresh'}})}});
    assert.equal(list.textContentDeep.includes('policy-demo.pdf'),false);
    assert.equal(list.textContentDeep.includes('no permite consultarla'),true);
  } finally {
    if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;
  }
});

test('quarantine reports corrupted local storage and does not render it as an empty inbox',()=>{
  const previousDocument=globalThis.document;
  const raw='{corrupt-quarantine';
  const values=new Map([['ocs-demo-attachment-quarantine-v1:agency-a',raw]]);
  const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
  const container=new FakeElement('main');
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>String(text)};
  try{
    const workspace=mountAttachmentQuarantineWorkspace({container,tenantId:'agency-a',storage});
    const list=workspace.children.find(child=>child.dataset.attachmentQuarantineList!==undefined);
    assert.ok(list);
    assert.match(list.textContentDeep,/está dañado/);
    assert.equal(list.textContentDeep.includes('No hay registros'),false);
    assert.equal(values.get('ocs-demo-attachment-quarantine-v1:agency-a'),raw,'mounting the module does not replace corrupt storage');
  }finally{
    if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;
  }
});

test('local annotations cannot overwrite API-owned quarantine status or category',async()=>{
  const previousDocument=globalThis.document;
  const recordId='81111111-1111-4111-8111-111111111111';
  const storageValues=new Map([[`ocs-demo-attachment-quarantine-annotations-v1:agency-a`,JSON.stringify({[recordId]:{status:'deleted_local',category:'photos',externalServices:true}})]]);
  const storage={getItem:key=>storageValues.get(key)??null,setItem:(key,value)=>storageValues.set(key,value),removeItem:key=>storageValues.delete(key)};
  const container=new FakeElement('main');
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>String(text)};
  try{
    const workspace=mountAttachmentQuarantineWorkspace({
      container,tenantId:'agency-a',canManage:()=>true,scopeKey:()=> 'actor-a|agency-a|Admin',storage,
      listQuarantineRecords:async()=>({items:[{id:recordId,status:'quarantine_pending_simulation',version:1,policyVersion:1,externalServices:false,containsFileBytes:false,fileName:'policy-demo.pdf',category:'policy_documents',mediaType:'application/pdf',sizeBytes:1024}],nextCursor:null,externalServices:false}),
      createQuarantineRecord:async()=>null,transitionQuarantineRecord:async()=>null,
    });
    await new Promise(resolve=>setImmediate(resolve));
    const list=workspace.children.find(child=>child.dataset.attachmentQuarantineList!==undefined);
    assert.ok(list.textContentDeep.includes('policy-demo.pdf'));
    assert.ok(list.textContentDeep.includes('Simular resultado limpio'),'the API-owned pending status still controls available actions');
    assert.ok(list.textContentDeep.includes('Pólizas y documentos de cobertura'), 'the API-owned category remains authoritative');
    assert.equal(list.textContentDeep.includes('deleted_local'),false);
  }finally{
    if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;
  }
});

test('quarantine does not create a metadata record when its intake evaluation finishes after a context switch',async()=>{
  const previousDocument=globalThis.document;
  const pending=deferred();
  let scope='agency-a|Admin|manage',createCalls=0;
  const container=new FakeElement('main');
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>String(text)};
  try{
    mountAttachmentQuarantineWorkspace({
      container,tenantId:'agency-a',policy:()=>({version:1}),canManage:()=>true,scopeKey:()=>scope,
      evaluateMetadata:()=>pending.promise,
      listQuarantineRecords:async()=>({items:[],nextCursor:null,externalServices:false}),
      createQuarantineRecord:async()=>{createCalls++;throw new Error('must not create after switching scopes')},
      transitionQuarantineRecord:async()=>null,storage:emptyStorage,
    });
    await new Promise(resolve=>setImmediate(resolve));
    const workspace=container.children[0],form=workspace.children.find(child=>child.dataset.attachmentQuarantineForm!==undefined);
    const list=workspace.children.find(child=>child.dataset.attachmentQuarantineList!==undefined);
    assert.ok(form);assert.ok(list);
    const submit=form.listeners.submit({preventDefault(){}});
    scope='agency-b|Admin|manage';
    pending.resolve({accepted:true,policyVersion:1,metadataOnly:true,externalServices:false});
    await submit;
    assert.equal(createCalls,0);
    assert.equal(list.textContentDeep.includes('policy-demo.pdf'),false);
    assert.match(form.textContentDeep,/no se creó ninguna entrada/i);
  }finally{
    if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;
  }
});

test('quarantine hides a completed create response if the agency changes while it is pending',async()=>{
  const previousDocument=globalThis.document;
  const pending=deferred();
  let scope='agency-a|Admin|manage';
  const container=new FakeElement('main');
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>String(text)};
  try{
    mountAttachmentQuarantineWorkspace({
      container,tenantId:'agency-a',policy:()=>({version:1}),canManage:()=>true,scopeKey:()=>scope,
      evaluateMetadata:async()=>({accepted:true,policyVersion:1,metadataOnly:true,externalServices:false}),
      listQuarantineRecords:async()=>({items:[],nextCursor:null,externalServices:false}),
      createQuarantineRecord:()=>pending.promise,
      transitionQuarantineRecord:async()=>null,storage:emptyStorage,
    });
    await new Promise(resolve=>setImmediate(resolve));
    const workspace=container.children[0],form=workspace.children.find(child=>child.dataset.attachmentQuarantineForm!==undefined);
    const list=workspace.children.find(child=>child.dataset.attachmentQuarantineList!==undefined);
    assert.ok(form);assert.ok(list);
    const submit=form.listeners.submit({preventDefault(){}});
    await new Promise(resolve=>setImmediate(resolve));
    scope='agency-b|Admin|manage';
    pending.resolve({id:'agency-a-private-record',status:'quarantine_pending_simulation',version:1,policyVersion:1,externalServices:false,containsFileBytes:false,fileName:'policy-demo.pdf',category:'policy_documents',mediaType:'application/pdf',sizeBytes:10});
    await submit;
    assert.equal(list.textContentDeep.includes('policy-demo.pdf'),false);
    assert.equal(list.textContentDeep.includes('agency-a-private-record'),false);
    assert.match(form.textContentDeep,/Su respuesta se ocultó porque cambió la agencia/i);
  }finally{
    if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;
  }
});

test('quarantine reports discarded claim choices as a context error, not a successful empty result',async()=>{
  const previousDocument=globalThis.document;
  const pending=deferred();
  let scope='agency-a|Admin|manage';
  const container=new FakeElement('main');
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>String(text)};
  try{
    mountAttachmentQuarantineWorkspace({
      container,tenantId:'agency-a',canManage:()=>true,scopeKey:()=>scope,
      listQuarantineRecords:async()=>({items:[{id:'synthetic-approved-record',status:'classification_approved_local',version:2,policyVersion:1,externalServices:false,containsFileBytes:false,fileName:'policy-demo.pdf',category:'policy_documents',mediaType:'application/pdf',sizeBytes:10}],nextCursor:null,externalServices:false}),
      createQuarantineRecord:async()=>null,transitionQuarantineRecord:async()=>null,
      listClaims:()=>pending.promise,storage:emptyStorage,
    });
    await new Promise(resolve=>setImmediate(resolve));
    const workspace=container.children[0];
    const list=workspace.children.find(child=>child.dataset.attachmentQuarantineList!==undefined);
    const form=workspace.children.find(child=>child.dataset.attachmentQuarantineForm!==undefined);
    const feedback=form.children.find(child=>child.attributes?.role==='status');
    const loadClaims={dataset:{attachmentQuarantineAction:'load-claims',recordId:'synthetic-approved-record'}};
    const load=list.listeners.click({target:{closest:()=>loadClaims}});
    scope='agency-b|Admin|manage';
    pending.resolve({items:[{id:'claim-from-agency-a',claimNumber:'OCS-DEMO-1'}],nextCursor:null});
    await load;
    assert.match(feedback.textContent,/Cambió|descartaron|no se cargaron/i);
    assert.doesNotMatch(feedback.textContent,/Cargados 0 claims autorizados/);
    assert.equal(list.textContentDeep.includes('claim-from-agency-a'),false);
  }finally{
    if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;
  }
});
