import {validateStaffTaskRecord,projectStaffTaskRecord} from './staff-claims-workspace.js';
import {projectTaskReadRecord,taskReadReferenceFollows} from './task-read-reference.js';
const invalid=()=>Error('La página o referencia de tareas cambió. Relee las tareas.');
export function projectBoundTaskReadRecord(task,claimId,clientId){
  if(!validateStaffTaskRecord(task,{claimId,clientId})||task.claimId!==claimId||task.clientId!==clientId)throw invalid();
  return projectTaskReadRecord(task,projectStaffTaskRecord);
}
export function projectClaimTaskReadRecord(task,claimId){return projectBoundTaskReadRecord(task,claimId,null);}
export function projectClaimTaskReadPage(page,{claimId,status='',known=[],append=false}={}){
  if(!page||!Array.isArray(page.items)||page.items.length>25||new Set(page.items.map(task=>task?.id)).size!==page.items.length||!(page.nextCursor===null||typeof page.nextCursor==='string'&&page.nextCursor.trim()&&page.nextCursor.length<=500))throw invalid();
  const incoming=page.items.map(task=>projectClaimTaskReadRecord(task,claimId));
  if(incoming.some(task=>status&&task.status!==status))throw invalid();
  const items=new Map((append?known:[]).map(task=>[task.id,task]));
  for(const task of incoming){
    const previous=known.find(old=>old.id===task.id);
    if(previous){
      if(task.version<previous.version){if(append)continue;throw invalid();}
      if(task.version===previous.version&&JSON.stringify(projectStaffTaskRecord(task))!==JSON.stringify(projectStaffTaskRecord(previous))||!taskReadReferenceFollows(task,previous))throw invalid();
    }
    items.set(task.id,task);
  }
  return Object.freeze({items:Object.freeze([...items.values()]),nextCursor:page.nextCursor});
}
