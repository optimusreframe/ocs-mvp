import {projectTaskAssigneeReference,taskAssigneeDisplayLabelValid} from './task-assignee-reference.js';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const version=value=>Number.isSafeInteger(value)&&value>0;

export function approvalSourceState(item){
  const source=item?.taskSource;
  if(source==null)return 'legacy';
  if(!uuid.test(source.taskId??'')||!version(source.version)||!version(source.currentVersion)
    ||!['agency','client','claim'].includes(source.parentType)
    ||(source.parentType==='claim'?(!uuid.test(item.claimId??'')||source.clientId!==null):item.claimId!=null||(source.parentType==='agency'?source.clientId!==null:!uuid.test(source.clientId??''))))return 'unavailable';
  if(source.state==='current'&&source.version===source.currentVersion)return 'current';
  if(source.state==='outdated'&&source.version!==source.currentVersion)return 'outdated';
  return 'unavailable';
}

export function approvalSourceMutationAllowed(item){return Boolean(item)&&['legacy','current'].includes(approvalSourceState(item));}

export function approvalAssigneePath(item,{cursor=null}={}){
  const state=approvalSourceState(item),query=new URLSearchParams();
  if(state==='legacy'&&typeof item?.claimId==='string'&&item.claimId)query.set('claimId',item.claimId);
  else if(state==='current'){
    if(item.taskSource.parentType==='claim')query.set('claimId',item.claimId);
    else if(item.taskSource.parentType==='client')query.set('clientId',item.taskSource.clientId);
  }else throw new TypeError('A current authorized approval source is required.');
  query.set('limit','100');if(cursor!==null){if(typeof cursor!=='string'||!cursor||cursor.length>500)throw new TypeError('A valid assignee cursor is required.');query.set('cursor',cursor)}return `/v1/tasks/assignees?${query}`;
}

export function approvalSourceLabel(item,{english=false,detail=false}={}){
  const state=approvalSourceState(item);
  if(state==='legacy')return item?.claimId?`Claim ${item.claimId.slice(0,8)}`:english?'Agency':'Agencia';
  if(state==='unavailable')return english?'Source unavailable':'Fuente no disponible';
  const s=item.taskSource,parent=s.parentType==='claim'?`Claim ${detail?item.claimId:item.claimId.slice(0,8)}`:s.parentType==='client'?`${english?'Client':'Cliente'} ${detail?s.clientId:s.clientId.slice(0,8)}`:english?'Agency':'Agencia';
  if(!detail)return `Task ${s.taskId.slice(0,8)} · ${parent}`;
  const versions=english?`proposal version ${s.version} · current version ${s.currentVersion}`:`versión propuesta ${s.version} · versión actual ${s.currentVersion}`;
  const notice=state==='outdated'?(english?'Source changed. Review and application are blocked; draft or pending proposals may be cancelled.':'La fuente cambió. Revisión y aplicación bloqueadas; puedes cancelar propuestas en borrador o pendientes.'):(english?'Current source':'Fuente vigente');
  return `${english?'Source Task':'Task de origen'} ${s.taskId} · ${parent} · ${versions}. ${notice}`;
}

export function canReviewPendingAiApproval(item,{role,actorId,canDecide=false}={}){
  return Boolean(item)&&item.status==='pending'&&item.actionType==='ai_proposal'&&role==='Admin'
    &&typeof actorId==='string'&&actorId.length>0&&item.createdBy!==actorId&&canDecide
    &&approvalSourceMutationAllowed(item);
}

export function mergeApprovalTaskAssigneePage(previous,body,item,cursor=null){
  if(!['legacy','current'].includes(approvalSourceState(item))||!body||!Object.hasOwn(body,'claimId')
    ||body.claimId!==(item.claimId??null)||(body.clientId??null)!==(item.taskSource?.clientId??null)
    ||!Array.isArray(body.items)||body.items.length>100||body.items.some(member=>!uuid.test(member?.membershipId??'')||!['agency_admin','adjuster','assistant','accounting'].includes(member.role)||!taskAssigneeDisplayLabelValid(member.displayLabel))
    ||!(body.nextCursor===null||typeof body.nextCursor==='string'&&body.nextCursor.length>0&&body.nextCursor.length<=500)
    ||(cursor!==null&&body.nextCursor===cursor))throw new TypeError('Assignee page does not match the authorized Task parent.');
  const items=[],seen=new Set();for(const member of [...(cursor===null?[]:previous),...body.items]){if(!seen.has(member.membershipId)){items.push(projectTaskAssigneeReference(member));seen.add(member.membershipId)}}
  return {items,nextCursor:body.nextCursor};
}
