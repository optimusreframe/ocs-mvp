import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {prepareWorkflowDraftCommand,projectWorkflowWriteIntent} from './staff-workflow-sdk.js';
import {createStaffClaimsWorkspace} from './staff-claims-workspace.js';
import {createWorkflowWriteJournal,createWorkflowWriteBarrier,workflowCommandDigest} from './staff-workflow-write-journal.js';
import {workflowAuth,workflowDraft,wfId,wfDeferred} from './staff-workflow-test-fixture.js';
const graph=()=>{const {name,initialStage,stages,transitions}=workflowDraft();return structuredClone({name,initialStage,stages,transitions})};
const command=(patch={})=>({kind:'create',targetId:null,version:null,key:randomUUID(),fields:graph(),...patch});
const ref=c=>({kind:c.kind,targetId:c.targetId,version:c.version,key:c.key});
const outcome=(c,state='unknown',recordId=null)=>({kind:c.kind,targetId:c.targetId,version:c.version,state,recordId});
function fixture(){let auth=workflowAuth(),store=new Map(),currentStorage;const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},opts={getContext:()=>auth,getStorage:()=>currentStorage};currentStorage=storage;return{setStorage:v=>currentStorage=v,opts,storage,store,journal:createWorkflowWriteJournal(opts),auth,setAuth:v=>auth=v}}
test('Workflow reviewed fields are deeply copied/frozen; digest canonicalizes field property order without persisting payload',async()=>{
 const c=command(),p=prepareWorkflowDraftCommand(c),first=await workflowCommandDigest(c);c.fields.name='changed';c.fields.stages[0].label='changed';assert.notEqual(p.fields.name,c.fields.name);assert.notEqual(p.fields.stages[0].label,c.fields.stages[0].label);assert.ok(Object.isFrozen(p.fields.transitions[0].requiredDocumentTypes));
 const reordered={...p,fields:{transitions:p.fields.transitions,stages:p.fields.stages,initialStage:p.fields.initialStage,name:p.fields.name}};assert.equal(await workflowCommandDigest(reordered),first);assert.notEqual(await workflowCommandDigest(c),first);assert.notEqual(await workflowCommandDigest({...p,key:randomUUID()}),first);
});
for(const patch of [{kind:'publish'},{targetId:wfId},{version:1},{key:'short'},{fields:{status:'archived'}},{fields:{...graph(),status:'draft'}},{fields:{...graph(),name:' padded '}},{fields:{...graph(),initialStage:'missing'}},{fields:{...graph(),stages:[{key:'intake',label:'Intake',secret:'no'}]}}])test('Workflow invalid command is rejected before transport '+Object.keys(patch).join(','),async()=>{
 let calls=0;const sdk=await createStaffClaimsWorkspace({agencyId:workflowAuth().selectedAgency.agencyId,fetchImpl:async()=>{calls++;throw Error('should not send')}}).workflows();await assert.rejects(sdk.writeDraft(command(patch)));assert.equal(calls,0);
});
test('Workflow transport preserves exact command, nonce, If-Match and private request options for CRUD/GET/fence',async()=>{
 const c=command({kind:'update',targetId:wfId,version:1,fields:{status:'archived'}}),calls=[];
 const sdk=await createStaffClaimsWorkspace({agencyId:workflowAuth().selectedAgency.agencyId,fetchImpl:async(path,options)=>{calls.push({path,options});const body=path.includes('write-intent')?outcome(c,path.endsWith('/cancel')?'cancelled':'unknown'):workflowDraft({status:'archived',version:2});return new Response(JSON.stringify(body),{status:200})}}).workflows();
 await sdk.writeDraft(c);await sdk.writeDraft(c);await sdk.writeIntent(ref(c));await sdk.cancelWriteIntent(ref(c));assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].options.method,'PATCH');assert.equal(calls[0].options.headers['if-match'],'"1"');assert.equal(calls[0].options.body,'{"status":"archived"}');assert.equal(calls[2].options.method,undefined);assert.equal(calls[2].options.body,undefined);assert.match(calls[2].path,/kind=update&targetId=.*&version=1$/);assert.equal(calls[3].options.headers['if-match'],undefined);assert.deepEqual(JSON.parse(calls[3].options.body),{kind:'update',targetId:wfId,version:1});
 for(const {options:o}of calls){assert.equal(o.headers['idempotency-key'],c.key);assert.equal(o.headers['x-ocs-agency-id'],workflowAuth().selectedAgency.agencyId);assert.equal(o.credentials,'same-origin');assert.equal(o.cache,'no-store');assert.equal(o.redirect,'error')}
});
test('Workflow create GET omits nullable refs and SDK never automatically replays after a lost acknowledgement',async()=>{
 const c=command(),calls=[];const sdk=await createStaffClaimsWorkspace({agencyId:workflowAuth().selectedAgency.agencyId,fetchImpl:async(path,options)=>{calls.push({path,options});if(options.method==='POST')throw Error('PRIVATE lost ACK');return new Response(JSON.stringify(outcome(c)),{status:200})}}).workflows();
 await assert.rejects(sdk.writeDraft(c),e=>!e.message.includes('PRIVATE'));assert.equal(calls.length,1);assert.equal((await sdk.writeIntent(ref(c))).state,'unknown');assert.match(calls[1].path,/write-intent\?kind=create$/);assert.equal(calls.length,2);
});
test('Workflow write response checks target/version, accepts no-op and current replay without claiming a historical snapshot',async()=>{
 const c=command({kind:'update',targetId:wfId,version:3});let response=workflowDraft({version:3}),calls=0;
 const sdk=await createStaffClaimsWorkspace({agencyId:workflowAuth().selectedAgency.agencyId,fetchImpl:async()=>{calls++;return new Response(JSON.stringify(response),{status:200})}}).workflows();
 assert.equal((await sdk.writeDraft(c)).version,3);response=workflowDraft({version:5,status:'published'});assert.equal((await sdk.writeDraft(c)).version,5);response=workflowDraft({version:2});await assert.rejects(sdk.writeDraft(c));response=workflowDraft({id:randomUUID(),version:5});await assert.rejects(sdk.writeDraft(c));assert.equal(calls,4);
});
test('Workflow intent DTO is closed, immutable and bound to original kind/target/version; fence cannot return unknown/legacy',()=>{
 for(const kind of ['create','update']){const c=command(kind==='update'?{kind,targetId:wfId,version:2}:{}),r=ref(c);
  for(const state of ['unknown','legacy','cancelled','committed']){const body=outcome(c,state,state==='committed'?(kind==='create'?randomUUID():wfId):null);assert.ok(Object.isFrozen(projectWorkflowWriteIntent(body,r)));if(['unknown','legacy'].includes(state))assert.throws(()=>projectWorkflowWriteIntent(body,r,{cancel:true}))}
  for(const patch of [{extra:1},{targetId:randomUUID()},{version:99},{kind:'rollback'},{state:'success'},{recordId:randomUUID()},{state:'committed',recordId:null}])assert.throws(()=>projectWorkflowWriteIntent({...outcome(c),...patch},r));
 }
});
test('Workflow SDK masks upstream errors but retains authentication, precondition and conflict statuses',async()=>{
 for(const status of [401,403,404,409,412,500]){const c=command(),sdk=await createStaffClaimsWorkspace({agencyId:workflowAuth().selectedAgency.agencyId,fetchImpl:async()=>new Response(JSON.stringify({message:'PRIVATE',fields:graph()}),{status})}).workflows();for(const run of [()=>sdk.writeDraft(c),()=>sdk.writeIntent(ref(c)),()=>sdk.cancelWriteIntent(ref(c))])await assert.rejects(run(),e=>e.status===status&&!e.message.includes('PRIVATE'))}
});
test('Workflow journal reload retains only minimal exact correlation and blocks a different target/nonce until explicit retirement',async()=>{
 const f=fixture(),c=command(),digest=await workflowCommandDigest(c),input={...ref(c),digest},marker=f.journal.retain(input);assert.ok(Object.isFrozen(marker));assert.deepEqual(f.journal.retain(input),marker);assert.equal(f.store.size,1);assert.doesNotMatch([...f.store.values()].join(''),/PRIVATE|stages|transitions|initialStage|name|fields/);assert.deepEqual(Object.keys(marker).sort(),['createdAt','digest','key','kind','role','targetId','v','version'].sort());
 const reloaded=createWorkflowWriteJournal(f.opts);assert.deepEqual(reloaded.read().marker,marker);assert.equal(reloaded.pending(),true);assert.throws(()=>reloaded.retain({...input,key:randomUUID()}));assert.throws(()=>reloaded.retire({...marker,digest:'0'.repeat(64)}));assert.equal(reloaded.matches(marker),true);reloaded.retire(marker);assert.equal(reloaded.pending(),false);
});
test('Workflow malformed, foreign-role, future and payload-bearing markers fail closed without automatic deletion or overwrite',()=>{
 const f=fixture(),base={v:1,...ref(command()),digest:'a'.repeat(64),role:'agency_admin',createdAt:Date.now()},key=f.journal.scope().storageKey;
 for(const value of ['{',JSON.stringify({...base,fields:graph()}),JSON.stringify({...base,role:'assistant'}),JSON.stringify({...base,createdAt:Date.now()+600000}),JSON.stringify({...base,kind:'rollback'}),JSON.stringify({...base,version:1}),JSON.stringify({...base,digest:'x'}),'x'.repeat(1025)]){f.store.set(key,value);assert.ok(f.journal.read().error);assert.equal(f.journal.pending(),true);assert.throws(()=>f.journal.retain({...ref(command()),digest:'a'.repeat(64)}));assert.equal(f.store.get(key),value)}
});
test('Workflow journal is bound to its original session, membership, role and storage; it cannot silently rebind',()=>{
 for(const mode of ['session','agency','membership','role','storage']){const f=fixture();if(mode==='session')f.setAuth({...f.auth});if(mode==='agency')f.auth.selectedAgency={...f.auth.selectedAgency};if(mode==='membership')f.auth.selectedAgency.membershipId=randomUUID();if(mode==='role')f.auth.selectedAgency.role='assistant';if(mode==='storage')f.setStorage({...f.storage});assert.ok(f.journal.read().error);assert.equal(f.journal.pending(),true)}
});
test('Workflow storage failures and silent writes/retirements cannot authorize another command',()=>{
 const f=fixture(),input={...ref(command()),digest:'a'.repeat(64)};f.storage.setItem=()=>{};assert.throws(()=>f.journal.retain(input));f.storage.setItem=(k,v)=>f.store.set(k,v);const marker=f.journal.retain(input);f.storage.removeItem=()=>{};assert.throws(()=>f.journal.retire(marker));assert.equal(f.journal.pending(),true);f.storage.getItem=()=>{throw Error()};assert.equal(f.journal.pending(),true);
});
test('Workflow closed command and journal inputs reject accessors/symbols without reading payload getters',()=>{
 let invoked=0;const c=command();Object.defineProperty(c,'fields',{enumerable:true,get(){invoked++;return graph()}});assert.throws(()=>prepareWorkflowDraftCommand(c));assert.equal(invoked,0);
 const withSymbol=command();withSymbol[Symbol('secret')]=true;assert.throws(()=>prepareWorkflowDraftCommand(withSymbol));const f=fixture(),input={...ref(command()),digest:'a'.repeat(64)};Object.defineProperty(input,'digest',{enumerable:true,get(){invoked++;return 'a'.repeat(64)}});assert.throws(()=>f.journal.retain(input));assert.equal(invoked,0);assert.equal(f.store.size,0);
});
test('Workflow journal namespaces agency/member and never expires or adopts a marker from another role',()=>{
 const f=fixture(),old={v:1,...ref(command()),digest:'a'.repeat(64),role:f.auth.selectedAgency.role,createdAt:1};f.store.set(f.journal.scope().storageKey,JSON.stringify(old));assert.deepEqual(f.journal.read().marker,old);
 const otherAuth=workflowAuth();otherAuth.selectedAgency.membershipId=randomUUID();const other=createWorkflowWriteJournal({getContext:()=>otherAuth,getStorage:()=>f.storage});assert.equal(other.read().marker,null);otherAuth.selectedAgency.role='assistant';assert.equal(other.read().error,'WORKFLOW_WRITE_STORAGE_UNAVAILABLE');assert.equal(f.journal.matches(old),true);
});
test('Workflow shared lease excludes concurrent review before a marker exists and only exact pending recovery can acquire after reload',async()=>{
 const f=fixture(),a=createWorkflowWriteBarrier(f.journal),b=createWorkflowWriteBarrier(createWorkflowWriteJournal(f.opts));let live=true;assert.equal(a.acquire(()=>live),true);assert.equal(b.canWrite(),false);assert.equal(b.acquire(()=>true),false);a.release();assert.equal(b.acquire(()=>true),true);b.release();
 const c=command(),marker=f.journal.retain({...ref(c),digest:await workflowCommandDigest(c)});assert.equal(a.canWrite(),false);assert.equal(a.acquire(()=>true),false);assert.equal(a.acquire(()=>true,{marker:{...marker,key:randomUUID()}}),false);assert.equal(a.acquire(()=>live,{marker}),true);assert.equal(b.acquire(()=>true,{marker}),false);live=false;assert.equal(b.acquire(()=>true,{marker}),true);assert.equal(a.owned(),false);a.release();assert.equal(b.owned(),true);b.release();
});
test('Workflow digest rejects context drift while crypto is pending and snapshots fields before awaiting',async()=>{
 const c=command(),held=wfDeferred(),old=globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);let current=true,bytes;const digest=globalThis.crypto.subtle.digest;
 globalThis.crypto.subtle.digest=async(...args)=>{bytes=args[1];await held.promise;return old(...args)};
 try{const pending=workflowCommandDigest(c,{current:()=>current});c.fields.name='changed';assert.doesNotMatch(new TextDecoder().decode(bytes),/changed/);current=false;held.resolve();await assert.rejects(pending,e=>e.code==='WORKFLOW_WRITE_CONTEXT_CHANGED')}finally{globalThis.crypto.subtle.digest=digest}
});
