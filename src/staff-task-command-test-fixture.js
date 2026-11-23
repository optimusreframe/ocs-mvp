import{setup as taskSetup}from'./staff-task-mutation-test-fixture.js';
import{setup as checklistSetup}from'./staff-checklist-mutation-test-fixture.js';
import{staffTaskCommandRecovery,confirmStaffTaskCommand}from'./staff-task-command-recovery.js';
export function syntheticClaimCommand({kind='status'}={}){
 const h=(kind==='status'?taskSetup:checklistSetup)({autoConfirm:false}),c=h.c,api=h.api,ledger=new Map(),attempts=[],hooks={};let caps=['tasks.read','tasks.write'];
 api.capabilities=async()=>{await hooks.capabilities?.();return caps};
 for(const[name,type]of[['updateTask','update'],['updateTaskChecklistItem','checklist-update']]){const original=api[name];if(!original)continue;api[name]=async(...args)=>{const key=args.at(-1);attempts.push({type,args});await hooks.beforeWrite?.();const record=await original(...args);ledger.set(key,{state:'committed',recordId:record.id});await hooks.afterWrite?.();return record}}
 api.readTaskWriteIntent=async(taskId,input,key)=>{await hooks.lookup?.();return{taskId,...input,...ledger.get(key)??{state:'unknown',recordId:null}}};api.cancelTaskWriteIntent=async(taskId,input,key)=>{await hooks.fence?.();const found=ledger.get(key);if(!found)ledger.set(key,{state:'cancelled',recordId:null});return{taskId,...input,...ledger.get(key)}};
 c.staffClaimsClientForSession=async()=>api;
 const flow=()=>staffTaskCommandRecovery(c).flow,stage=()=>kind==='status'?h.update():h.mutate();
 function reload(){c.staffAuthSession={...c.staffAuthSession,snapshot:{...c.staffAuthSession.snapshot,selectedAgency:{...c.staffAuthSession.snapshot.selectedAgency}}};c.staffTaskMutationAttempt=null;c.staffTaskConfirmed=null;c.staffChecklistConfirmed=null;c.staffTaskSaving=false;c.staffTaskRecovery=null;c.staffTaskReadBlocked=false;return flow()}
 return{...h,c,api,kind,flow,stage,confirm:()=>confirmStaffTaskCommand(c),reload,ledger,attempts,hooks,setCaps:values=>{caps=values},marker:()=>flow().journal.read().marker,raw:()=>{const s=flow().journal.read();return s.storage?.getItem(s.storageKey)},storage:c.staffTaskCreationStorage};
}
