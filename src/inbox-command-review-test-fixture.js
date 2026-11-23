// Legacy DOM regressions explicitly perform the newly required review. Their
// synthetic writers model legacy snapshots; durable outcomes are tested by H.
import{createStaffTaskInbox}from'./staff-task-inbox.js';
const walk=n=>[n,...(n.children||[]).flatMap(walk)];let active=null;
export function commandInboxFixture(options){
 const map=new Map(),storage={get length(){return map.size},key:i=>[...map.keys()][i]??null,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},auth={mode:'workspace-unavailable',selectedAgency:{agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'71111111-1111-4111-8111-111111111111',role:'agency_admin'}},host={root:null,started:null};
 const raw=options.client,writers=['createTask','updateTask','reopenTask','createTaskChecklistItem','updateTaskChecklistItem'];
 const client=new Proxy(raw,{get(target,key){if(writers.includes(key)&&typeof target[key]==='function')return(...args)=>{host.started?.();return target[key](...args)};if(['readTaskCreationIntent','readTaskChecklistCreationIntent'].includes(key)&&!target[key])return async parent=>({state:'unknown',claimId:key==='readTaskCreationIntent'?parent:undefined,taskId:key==='readTaskChecklistCreationIntent'?parent:null,itemId:null});if(key==='clientTasks'&&!target[key])return()=>({intent:async()=>({state:'unknown',recordId:null})});if(key==='readTaskWriteIntent'&&!target[key])return async(taskId,input)=>({taskId,...input,state:'legacy',recordId:null});return target[key]}});

 const api=createStaffTaskInbox({...options,client,getContext:options.getContext||(()=>auth),commandStorage:()=>storage});
 return Object.freeze({...api,async mount(root){host.root=root;active=host;return api.mount(root)},dispose(){api.dispose();if(active===host)active=null}});
}
export async function settleAndConfirmTaskReview(until=null){
 const host=active,button=host?.root&&walk(host.root).find(n=>n.tagName==='BUTTON'&&n.textContent==='Confirmar cambio'&&!n.disabled);
 if(button){const started=new Promise(resolve=>{host.started=resolve});try{await Promise.race([Promise.resolve(button.listeners.click()),started])}finally{host.started=null}}
 for(let i=0;i<3;i++)await new Promise(resolve=>setImmediate(resolve));
 if(typeof until==='function'){const deadline=Date.now()+2000;while(!until()){if(Date.now()>=deadline)throw Error('Synthetic Inbox result did not settle');await new Promise(resolve=>setTimeout(resolve,5))}}
}
