import {createClaimCommandFlow} from './claim-command-flow.js';
import {prepareClaimCommand} from './claim-command-journal.js';
import {createClaimUpdateFlow} from './claim-update-flow.js';
import {prepareClaimUpdate} from './claim-update-journal.js';
const sessions=new WeakMap();
const blocked=()=>Object.assign(Error('Resolve the pending Claim command before editing again.'),{code:'CLAIM_COMMAND_PENDING',status:409});
export function staffClaimCommandSession(context){
 if(!context.claimCommandOptions)return null;
 const auth=context.staffAuthSession.snapshot;if(auth.mode!=='workspace-unavailable')return null;
 const claimId=context.staffClaimsDetail?.id??null;
 let entry=sessions.get(auth);if(entry&&entry.claimId===claimId)return entry;
 if(entry){entry.observer?.disconnect();entry.flow.dispose();entry.updateFlow.dispose();}
 const agency=auth.selectedAgency,values={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};
 const actorCurrent=()=>context.staffAuthSession.snapshot===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&Object.entries(values).every(([k,v])=>agency[k]===v);
 const current=()=>actorCurrent()&&(context.staffClaimsDetail?.id??null)===claimId&&sessions.get(auth)===entry;
 const options={...context.claimCommandOptions,getContext:()=>context.staffAuthSession.snapshot,current,claimId};
 entry={claimId,actorCurrent,current,flow:createClaimCommandFlow(options),updateFlow:createClaimUpdateFlow(options),clients:new WeakMap(),review:null,updateReview:null,waiting:false,confirm:null};
 entry.active=()=>entry.flow.pending()?{family:'command',flow:entry.flow}:entry.updateFlow.pending()?{family:'update',flow:entry.updateFlow}:null;
 sessions.set(auth,entry);return entry;
}
export const staffClaimCommandPending=context=>Boolean(staffClaimCommandSession(context)?.active());
export function bindStaffClaimCommandClient(context,client){
 const entry=staffClaimCommandSession(context);if(!entry||!entry.current())throw blocked();
 // The historical host caches one facade across navigation. Resolve its claim scope at invocation.
 const original=entry;
 function selected(method,args){
  if(!original.actorCurrent())throw blocked();
  const active=staffClaimCommandSession(context);if(!active?.current())throw blocked();
  return selectedClient(context,client,active)[method](...args);
 }
 return Object.freeze(Object.fromEntries(Object.entries(client).map(([method,value])=>[method,typeof value!=='function'?value:
   ['assign','transition','update'].includes(method)?async(...args)=>selected(method,args):(...args)=>selected(method,args)])));
}
function selectedClient(context,client,entry){
 const cached=entry.clients.get(client);if(cached)return cached;
 const nonce=key=>{if(key!==undefined)return key;if(entry.active())throw blocked();return globalThis.crypto.randomUUID()};
 async function write(kind,claimId,version,value,key,reason){
  if(entry.updateFlow.pending())throw blocked();key=nonce(key);
  const detail=context.staffClaimsDetail,core=context.staffClaimDetailReadIdentity,generation=context.staffClaimsGeneration,assignmentEpoch=core?.assignmentAccessEpoch??0;
  if(!entry.current()||!context.staffCapabilitiesVerified||detail?.id!==claimId||detail.version!==version||!detail.clientId)throw blocked();
  const current=()=>entry.current()&&context.staffClaimsGeneration===generation&&context.staffClaimsDetail?.id===claimId&&context.staffClaimsDetail?.clientId===detail.clientId&&context.staffClaimsDetail?.version===version&&context.staffClaimDetailReadIdentity===core&&(!core||core.current())&&(kind!=='assign'||(core?.assignmentAccessEpoch??0)===assignmentEpoch)&&context.staffCapabilitiesVerified&&(kind==='assign'?context.staffCanAssign:context.staffClaimsCanWrite&&context.staffCanReadWorkflow&&!context.staffWorkflowReadDenied)&&(!command.reopen||context.staffClaimsCanReopen);
  const prepared=prepareClaimCommand({kind,claimId,clientId:detail.clientId,version,reopen:reason!==undefined,fields:kind==='assign'?{assigneeMembershipId:value}:{transitionKey:value,...(reason===undefined?{}:{reason})}});
  let command=prepared;
  if(entry.flow.pending()){
   const prior=entry.review;if(!prior||prior.key!==key||!prior.current()||JSON.stringify(prior.command)!==JSON.stringify(prepared))throw blocked();command=prior.command;
  }
  if(!current())throw blocked();
  entry.review={command,key,current,kind,value,reason,claimId,version};
  const transport={assign:(...args)=>{context.renderStaffAuthGate();return client.assign(...args)},transition:(...args)=>{context.renderStaffAuthGate();return client.transition(...args)}};
  try{return await entry.flow.write(transport,command,key,current)}
  finally{if(!entry.flow.pending())entry.review=null}
 }
 async function update(claimId,version,fields,key){
  if(entry.flow.pending())throw blocked();key=nonce(key);
  const detail=context.staffClaimsDetail,core=context.staffClaimDetailReadIdentity,generation=context.staffClaimsGeneration;
  if(!entry.current()||!context.staffCapabilitiesVerified||detail?.id!==claimId||detail.version!==version||!detail.clientId)throw blocked();
  const current=()=>entry.current()&&context.staffClaimsGeneration===generation&&context.staffClaimsDetail?.id===claimId&&context.staffClaimsDetail?.clientId===detail.clientId&&context.staffClaimsDetail?.version===version&&context.staffClaimDetailReadIdentity===core&&(!core||core.current())&&context.staffCapabilitiesVerified&&context.staffClaimsCanWrite&&!core?.retiredWriteCapabilities?.has('claims.write');
  const prepared=prepareClaimUpdate({claimId,clientId:detail.clientId,version,fields});let command=prepared;
  if(entry.updateFlow.pending()){const prior=entry.updateReview;if(!prior||prior.key!==key||!prior.current()||JSON.stringify(prior.command)!==JSON.stringify(prepared))throw blocked();command=prior.command}
  if(!current())throw blocked();
  const review={command,key,current,claimId,version};review.retry=()=>update(claimId,version,command.fields,key);entry.updateReview=review;
  try{return await entry.updateFlow.write({update:(...args)=>{context.renderStaffAuthGate();return client.update(...args)}},command,key,current)}
  finally{if(!entry.updateFlow.pending())entry.updateReview=null}
 }
 const wrapped=Object.freeze(Object.fromEntries(Object.entries(client).map(([key,value])=>[key,key==='assign'?(claimId,version,assignee,nonce)=>write('assign',claimId,version,assignee,nonce):key==='transition'?(claimId,version,transition,nonce,reason)=>write('transition',claimId,version,transition,nonce,reason):key==='update'?(claimId,version,fields,nonce)=>update(claimId,version,fields,nonce):typeof value==='function'?(...args)=>{if(!entry.current())throw blocked();if(entry.active()&&!key.startsWith('read')&&!['list','capabilities','accessPolicy','claimCommands','claimUpdates'].includes(key))throw blocked();return value.apply(client,args)}:value])));
 entry.clients.set(client,wrapped);return wrapped;
}
