import {approvalSourceState} from './approval-task-source.js';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const positive=value=>Number.isSafeInteger(value)&&value>0;
export const REPLACEMENT_CAPABILITIES=Object.freeze(['approvals.read','approvals.write','automations.manage','tasks.read','tasks.write']);
export function canReplaceApprovalSource(item,{hasCapability=()=>false,busy=false}={}){
  return !busy&&uuid.test(item?.id??'')&&positive(item?.version)&&approvalSourceState(item)==='outdated'
    &&item.taskSource.currentVersion>item.taskSource.version&&item.actionType==='ai_proposal'
    &&item.preview?.actionScope==='internalTask'&&['cancelled','approved','rejected'].includes(item.status)
    &&!item.appliedTaskId&&item.replacementApprovalId===null&&REPLACEMENT_CAPABILITIES.every(hasCapability)
    &&(item.taskSource.parentType!=='client'||hasCapability('clients.read'))
    &&(item.taskSource.parentType!=='claim'||hasCapability('claims.read'));
}
export function prepareApprovalSourceReplacementAttempt(item,{actor,context,makeId=()=>crypto.randomUUID()}={}){
  if(!canReplaceApprovalSource(item,{hasCapability:()=>true})||!actor||!context)throw new TypeError('A closed obsolete authorized Task proposal is required.');
  const idempotencyKey=makeId();if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>128)throw new TypeError('A stable idempotency key is required.');
  return Object.freeze({actor,context,approvalId:item.id,approvalVersion:item.version,sourceVersion:item.taskSource.currentVersion,
    claimId:item.claimId??null,taskId:item.taskSource.taskId,parentType:item.taskSource.parentType,clientId:item.taskSource.clientId,previousSourceVersion:item.taskSource.version,
    url:`/v1/approvals/${encodeURIComponent(item.id)}/replace-task-source`,
    init:Object.freeze({method:'POST',headers:Object.freeze({'content-type':'application/json','idempotency-key':idempotencyKey,'if-match':`"${item.version}"`}),body:JSON.stringify({sourceVersion:item.taskSource.currentVersion})})});
}
function sameSource(item,attempt){
  return ['current','outdated'].includes(approvalSourceState(item))&&item.taskSource.taskId===attempt.taskId
    &&(item.claimId??null)===attempt.claimId&&item.taskSource.parentType===attempt.parentType&&item.taskSource.clientId===attempt.clientId;
}
function successorMatches(item,attempt){
  return uuid.test(item?.id??'')&&item.id!==attempt.approvalId&&item.replacesApprovalId===attempt.approvalId
    &&sameSource(item,attempt)&&item.taskSource.version>attempt.previousSourceVersion;
}
export async function recoverApprovalSourceReplacement({attempt,request,isCurrent=()=>true}){
  if(!isCurrent())return {kind:'stale'};
  const read=await request(`/v1/approvals/${encodeURIComponent(attempt.approvalId)}`,{},attempt.actor);
  if(!isCurrent())return {kind:'stale'};
  const predecessor=read.body;
  if(predecessor?.id!==attempt.approvalId||!sameSource(predecessor,attempt)
      ||predecessor.taskSource.version!==attempt.previousSourceVersion
      ||!(predecessor.replacementApprovalId===null||uuid.test(predecessor.replacementApprovalId??'')))throw new Error('Replacement recovery is unavailable. Refresh authorized data.');
  if(predecessor.replacementApprovalId===null)return {kind:'none',predecessor};
  const child=await request(`/v1/approvals/${encodeURIComponent(predecessor.replacementApprovalId)}`,{},attempt.actor);
  if(!isCurrent())return {kind:'stale'};
  if(child.body?.id!==predecessor.replacementApprovalId||!successorMatches(child.body,attempt))throw new Error('The replacement lineage could not be verified.');
  return {kind:'found',predecessor,item:child.body};
}
export async function executeApprovalSourceReplacement({attempt,request,isCurrent=()=>true,hasCapability=()=>false}){
  let mutationStarted=false;
  try{
    const recovery=await recoverApprovalSourceReplacement({attempt,request,isCurrent});
    if(recovery.kind==='stale')return recovery;
    if(recovery.kind==='found')return {...recovery,recovered:true};
    if(recovery.predecessor.version!==attempt.approvalVersion||recovery.predecessor.taskSource.currentVersion!==attempt.sourceVersion
        ||!canReplaceApprovalSource(recovery.predecessor,{hasCapability}))return {kind:'changed',predecessor:recovery.predecessor};
    if(!isCurrent())return {kind:'stale'};
    mutationStarted=true;
    const result=await request(attempt.url,attempt.init,attempt.actor);
    if(!isCurrent())return {kind:'stale',mayHaveCommitted:true};
    if(!successorMatches(result.body,attempt)||result.body.taskSource.version!==attempt.sourceVersion)throw new Error('The replacement result could not be verified.');
    return {kind:'found',item:result.body,recovered:result.status===200};
  }catch(error){
    if(!isCurrent())return {kind:'stale',mayHaveCommitted:mutationStarted};
    if(mutationStarted){
      try{const recovered=await recoverApprovalSourceReplacement({attempt,request,isCurrent});
        if(recovered.kind==='found')return {...recovered,recovered:true};
        if(recovered.kind==='stale')return {...recovered,mayHaveCommitted:true};
        if(recovered.predecessor.version!==attempt.approvalVersion||recovered.predecessor.taskSource.currentVersion!==attempt.sourceVersion)return {kind:'changed',predecessor:recovered.predecessor};
      }catch(readError){return {kind:'uncertain',status:readError.status||error.status||0};}
    }
    return {kind:'uncertain',status:error.status||0};
  }
}
