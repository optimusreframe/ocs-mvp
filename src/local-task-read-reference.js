import {validateStaffTaskRecord,projectStaffTaskRecord} from './staff-claims-workspace.js';
import {projectTaskReadRecord,taskReadReferenceFollows} from './task-read-reference.js';
const invalid=()=>Error('La página o referencia de tareas no es válida. Actualiza la lectura.');
export function projectLocalTaskReadPage(page,{known=[],append=false,status='',taskId='',cursor=null}={}){
  if(!page||!Array.isArray(page.items)||page.items.length>25||new Set(page.items.map(task=>task?.id)).size!==page.items.length||!(page.nextCursor===null||typeof page.nextCursor==='string'&&page.nextCursor.trim()&&page.nextCursor.length<=500)||cursor&&page.nextCursor===cursor)throw invalid();
  const incoming=page.items.map(task=>{
    if(!validateStaffTaskRecord(task)||!Object.hasOwn(task,'assigneeReference')||status&&task.status!==status||taskId&&task.id!==taskId)throw invalid();
    return projectTaskReadRecord(task,projectStaffTaskRecord);
  });
  const items=new Map((append?known:[]).map(task=>[task.id,task]));
  for(const task of incoming){
    const previous=known.find(old=>old.id===task.id);
    if(previous){
      if(task.claimId!==previous.claimId||task.clientId!==previous.clientId)throw invalid();
      if(task.version<previous.version){if(append)continue;throw invalid();}
      if(task.version===previous.version&&JSON.stringify(projectStaffTaskRecord(task))!==JSON.stringify(projectStaffTaskRecord(previous))||!taskReadReferenceFollows(task,previous))throw invalid();
    }
    items.set(task.id,task);
  }
  return Object.freeze({items:Object.freeze([...items.values()]),nextCursor:page.nextCursor});
}
