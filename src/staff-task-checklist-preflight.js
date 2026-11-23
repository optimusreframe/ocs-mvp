const incomplete='Completa al menos un paso requerido y todos los pasos requeridos antes de cerrar la tarea.';
const invalid='La página de checklist repite pasos. Reinicia la lectura.';
export async function verifyStaffTaskRequiredChecklist(client,{taskId,taskVersion,current}){
 let cursor=null,required=false;const cursors=new Set(),ids=new Set();
 for(let pageIndex=0;pageIndex<100;pageIndex++){
  if(!current())return false;
  const page=await client.readTaskChecklistPage(taskId,{status:'active',cursor,limit:100});
  if(!current())return false;
  if(page?.taskId!==taskId||page.status!=='active'||!Array.isArray(page.items)||page.items.length>100)throw Error(invalid);
  if(page.taskVersion!==taskVersion)throw Object.assign(Error('La tarea cambió. Actualiza las tareas antes de abrir el checklist.'),{status:409});
  for(const item of page.items){
   if(item.taskId!==taskId||item.status!=='active'||ids.has(item.id))throw Error(invalid);ids.add(item.id);
   if(item.isRequired){required=true;if(!item.isCompleted)throw Error(incomplete);}
  }
  if(page.nextCursor===null){if(!required)throw Error(incomplete);return true;}
  if(typeof page.nextCursor!=='string'||!page.nextCursor||page.nextCursor.length>500||cursors.has(page.nextCursor))throw Error(invalid);
  cursors.add(page.nextCursor);cursor=page.nextCursor;
 }
 throw Error('El checklist supera la revisión de 10000 pasos. No se envió el cierre.');
}
