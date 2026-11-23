import test from 'node:test';
import assert from 'node:assert/strict';
import {persistTaskReopen,renderTaskReopenForm} from './local-task-reopen.js';
const task={id:'synthetic-task',claimId:null,clientId:'synthetic-client',status:'done',version:4,title:'Synthetic completed task'};
function harness(request){
 let current=true,authorized=true;const calls=[],events=[];const state={busy:false,pendingFormMutation:null,reopenDraft:{task,reason:'Synthetic reason'},error:'',message:''};
 const operation={kind:'task.reopen',taskId:task.id,version:task.version,parents:{claimId:null,clientId:task.clientId},payload:{reason:'Synthetic reason'},key:'synthetic-reopen-key',scope:{actor:'synthetic'},context:{isCurrent:()=>current},client:{reopenTask:async(...args)=>{calls.push(args);return request?.(...args)}}};
 const deps={state,allowed:()=>authorized,render:()=>events.push('render'),clearAttempt:()=>events.push('clear'),reconcile:()=>{events.push('invalidate');return{status:'applied'}},refresh:async()=>events.push('refresh'),conflict:async()=>events.push('conflict'),deny:()=>events.push('deny')};
 return{state,operation,deps,calls,events,run:()=>persistTaskReopen(operation,deps),revoke:()=>{authorized=false},stale:()=>{current=false;state.busy=false;state.pendingFormMutation=null;state.reopenDraft=null}};
}
test('local reopen uses captured SDK operation and reconciles caches after confirmed success',async()=>{
 const h=harness();h.deps.refresh=async()=>{h.events.push('refresh');h.state.message='Synthetic refreshed row summary';};await h.run();assert.deepEqual(h.calls,[[{claimId:null,clientId:task.clientId},task.id,4,'Synthetic reason','synthetic-reopen-key']]);assert.equal(h.state.pendingFormMutation,null);assert.equal(h.state.reopenDraft,null);assert.equal(h.state.message,'Reapertura confirmada.');assert.deepEqual(h.events.filter(x=>['invalidate','refresh'].includes(x)),['invalidate','refresh']);
});
test('local reopen ambiguous retry retains reason key version and one committed effect',async()=>{
 let effects=0;const outcomes=new Map();const h=harness(async(...args)=>{const key=args[4];if(outcomes.has(key))return outcomes.get(key);effects++;const value={...task,status:'open',version:5};outcomes.set(key,value);throw new Error('Synthetic lost response')});
 await h.run();assert.equal(h.state.pendingFormMutation,h.operation);assert.equal(h.state.reopenDraft.reason,'Synthetic reason');assert.equal(h.events.includes('invalidate'),false);await h.run();assert.equal(effects,1);assert.deepEqual(h.calls[0],h.calls[1]);assert.equal(h.state.pendingFormMutation,null);assert.equal(h.events.filter(x=>x==='invalidate').length,1);
});
test('local reopen denial and conflicts clear private draft and do not create ambiguous retry',async()=>{
 for(const status of [400,401,403,404,409,412,422]){const h=harness(()=>{throw Object.assign(new Error('Synthetic failure'),{status})});await h.run();assert.equal(h.state.reopenDraft,null);assert.equal(h.state.pendingFormMutation,null);assert.equal(h.events.includes('deny'),[401,403,404].includes(status));assert.equal(h.events.includes('conflict'),status===412);assert.equal(h.events.includes('invalidate'),false);}
});
test('local reopen late responses invalidate committed data but cannot resurrect stale or revoked UI',async()=>{
 for(const lost of [false,true])for(const stale of [false,true]){let finish;const pending=new Promise((resolve,reject)=>{finish=()=>lost?reject(new Error('Synthetic lost response')):resolve({})}),h=harness(()=>pending);const running=h.run();if(stale)h.stale();else h.revoke();finish();await running;assert.equal(h.state.pendingFormMutation,null);assert.equal(h.state.reopenDraft,null);assert.equal(h.state.message,'');assert.equal(h.events.includes('refresh'),false);assert.equal(h.events.includes('invalidate'),!lost);}
});
test('local reopen confirmed refresh failure stays confirmed rather than retryable',async()=>{
 const h=harness();h.deps.refresh=async()=>{h.state.message='Synthetic refreshed row summary';throw new Error('Synthetic unavailable read')};await h.run();assert.equal(h.state.pendingFormMutation,null);assert.equal(h.state.reopenDraft,null);assert.equal(h.state.message,'Reapertura confirmada.');assert.match(h.state.error,/guardó/);assert.doesNotMatch(h.state.error,/pudo perderse/);
});
class Element{constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.listeners={};this.classList={add(){}};}append(...nodes){this.children.push(...nodes)}setAttribute(){}addEventListener(name,fn){this.listeners[name]=fn}reportValidity(){return !this.validationMessage}setCustomValidity(message){this.validationMessage=message}}
const nodes=root=>[root,...root.children.flatMap(nodes)];
test('local reopen form requires reason confirmation supports English and blocks ambiguous edits',()=>{
 const prior=globalThis.document;globalThis.document={createElement:tag=>new Element(tag),createTextNode:text=>Object.assign(new Element('#text'),{textContent:text})};
 try{for(const en of [false,true]){const draft={task:{...task,title:'Identificador'},reason:'',confirmed:false},submitted=[],form=renderTaskReopenForm({draft,en,onSubmit:value=>submitted.push(value),onCancel(){}}),all=nodes(form),reason=all.find(n=>n.name==='reason'),check=all.find(n=>n.name==='confirmReopen');assert.equal(all.find(n=>n.textContent==='Identificador').dataset.portalTranslate,'off');assert.equal(reason.maxLength,500);assert.equal(reason.dataset.volatileInput,'');assert.equal(check.dataset.volatileInput,'');assert.equal(reason.required,true);assert.equal(check.required,true);reason.value='  ';check.checked=true;form.listeners.submit({preventDefault(){},stopPropagation(){}});assert.equal(submitted.length,0);assert.ok(reason.validationMessage);reason.value='Synthetic input';form.listeners.input();form.listeners.submit({preventDefault(){},stopPropagation(){}});assert.deepEqual(submitted,['Synthetic input']);assert.equal(draft.reason,'Synthetic input');assert.ok(all.some(n=>n.textContent===(en?'Confirm reopening':'Confirmar reapertura')));const locked=renderTaskReopenForm({draft,blocked:true,onSubmit(){},onCancel(){}});assert.ok(nodes(locked).filter(n=>['button','textarea','input'].includes(n.tag)).every(n=>n.disabled));}}
 finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});

test('demo reopen wiring reconciles exact parent cache invalidations outside the originating route',async()=>{
 const {readFileSync}=await import('node:fs');const {reconcileTaskMutation}=await import('./task-mutation-scope.js');const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');const start=source.indexOf('function persistLocalTaskReopen('),end=source.indexOf('function submitLocalTaskReopen(',start),code=source.slice(start,end).trim();
 for(const parents of [{claimId:null,clientId:null},{claimId:'synthetic-claim',clientId:null},{claimId:null,clientId:'synthetic-client'}]){
  const h=harness(),invalidations=[];h.operation.parents=parents;h.operation.agencyId='synthetic-agency';let refreshed=0;
  const deps={localTaskReopenModule:{persistTaskReopen},localTasksIndex:h.state,canReopenLocalTask:()=>true,renderLocalTasksIndex(){},localTaskFormAttempts:{clear(){}},reconcileTaskMutation,activeCommunicationMatchAgencyId:()=>h.operation.agencyId,document:{querySelector:()=>({id:'customer'})},invalidateLocalTaskMutationReadModels:(agency,args)=>invalidations.push({agency,...args}),refreshLocalTaskMutationReadModels:async()=>{refreshed++},refreshLocalTaskConflict(){},clearLocalTasksForAuthorizationChange(){}};
  const run=new Function(...Object.keys(deps),`return (${code})`)(...Object.values(deps));await run(h.operation);assert.deepEqual(invalidations,[{agency:'synthetic-agency',...parents,taskId:task.id,reloadCurrentView:true}]);assert.equal(refreshed,0,'the hidden task route is not reloaded over Customer360');
 }
});

test('static demo preference persistence never stores fields owned by task reopening',async()=>{
 const {readFileSync}=await import('node:fs');const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');const marker="document.addEventListener('change',e=>{const el=e.target;",start=html.indexOf(marker),end=html.indexOf("\nconst applySearch",start);assert.ok(start>=0&&end>start);let listener;const writes=[],toasts=[];
 new Function('document','localStorage','demoToast',html.slice(start,end))({addEventListener:(_event,fn)=>{listener=fn}},{getItem:()=>{throw new Error('Owned field must not read stored preferences')},setItem:(...args)=>writes.push(args)},value=>toasts.push(value));
 for(const type of ['text','checkbox'])listener({target:{id:'assigned-accessible-id',type,value:'Synthetic private reason',checked:true,closest:selector=>selector.includes('[data-local-task-reopen-control]')?{}:null,hasAttribute:()=>false,matches:()=>true}});
 assert.deepEqual(writes,[]);assert.deepEqual(toasts,[]);
});
