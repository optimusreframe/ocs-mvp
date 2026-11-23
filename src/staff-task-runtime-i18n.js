const statuses={open:['Abierta','Open'],in_progress:['En progreso','In progress'],blocked:['Bloqueada','Blocked'],done:['Completada','Completed'],cancelled:['Cancelada','Cancelled']};
const priorities={low:['Baja','Low'],normal:['Normal','Normal'],high:['Alta','High'],urgent:['Urgente','Urgent']};
const pair=(catalog,value)=>(Object.hasOwn(catalog,value)?catalog[value]:null)||Object.values(catalog).find(labels=>labels.includes(value));
const labels=[
 ['Reabrir tarea completada','Reopen completed task'],
 ['Reabrir tarea','Reopen task'],
 ['Motivo de reapertura','Reason for reopening'],
 ['El historial registra la reapertura; el motivo no se conserva.','The history records the reopening; the reason is not retained.'],
 ['Confirmo que la tarea debe volver a estar abierta.','I confirm that the task should be open again.'],
 ['Confirmar reapertura','Confirm reopening'],
 ['Cancelar reapertura','Cancel reopening'],
 ['No se pudo verificar el intento de paso guardado. La creación permanece bloqueada.','The saved step intent could not be verified. Creation remains blocked.'],
 ['Los campos no coinciden con el paso pendiente. Reintroduce los mismos datos o cancela el intento.','The fields do not match the pending step. Enter the same data again or cancel the intent.'],
 ['Verificando el intento de paso…','Checking the step intent…'],
 ['No se pudo verificar el Task padre del paso pendiente.','The pending step parent Task could not be verified.'],
 ['No se pudo verificar el resultado del paso pendiente.','The pending step result could not be verified.'],
 ['El intento de paso quedó cancelado. Puedes iniciar otro.','The step intent is cancelled. You can start another.'],
 ['El paso sigue sin confirmar. Reintroduce los mismos campos o cancela el intento.','The step remains unconfirmed. Enter the same fields again or cancel the intent.'],
 ['La tarea cambió. Consulta o cancela el intento antes de guardar.','The task changed. Check or cancel the intent before saving.'],
 ['No se pudieron reconciliar el paso y su Task actual. Consulta el intento de nuevo.','The step and its current Task could not be reconciled. Check the intent again.'],
 ['El intento de paso sigue pendiente. Consulta su resultado antes de iniciar otro.','The step intent remains pending. Check its result before starting another.'],
 ['Hay una creación de paso sin resolver en esta pestaña. Consulta su resultado antes de iniciar otra.','This tab has an unresolved step creation. Check its result before starting another.'],
 ['Consultar paso pendiente','Check pending step'],['Cancelar intento de paso','Cancel step intent'],
 ['Reintroduce el paso pendiente','Enter the pending step again'],['Reintentar el paso con los mismos campos','Retry step with the same fields'],
 ['El checklist supera la revisión de 10000 pasos. No se envió el cierre.','The checklist exceeds the 10000-step review budget. Completion was not sent.'],
 ['＋ Agregar paso','＋ Add step'],
 ['Completa al menos un paso requerido y todos los pasos requeridos antes de cerrar la tarea.','Complete at least one required step and all required steps before completing the task.'],
 ['Iniciar','Start'],['Bloquear','Block'],['Reabrir','Reopen'],['Restaurar','Restore'],
 ["No se pudo verificar el intento guardado. La creación permanece bloqueada.", "The saved intent could not be verified. Creation remains blocked."],
 ["Los campos no coinciden con el intento pendiente. Reintroduce los mismos datos o cancela el intento.", "The fields do not match the pending intent. Enter the same data again or cancel the intent."],
 ["El intento quedó cancelado. Puedes iniciar otra creación.", "The intent is cancelled. You can start another creation."],
 ["El resultado sigue sin confirmar. Reintroduce los mismos campos para reintentar o cancela el intento.", "The result remains unconfirmed. Enter the same fields to retry or cancel the intent."],
 ["Hay una creación sin resolver en esta pestaña. Consulta su resultado antes de iniciar otra.", "This tab has an unresolved creation. Check its result before starting another."],
 ["Consultar creación pendiente", "Check pending creation"],
 ["Cancelar intento de creación", "Cancel creation intent"],
 ["Recuperar creación pendiente", "Recover pending creation"],
 ["Reintentar creación pendiente", "Retry pending creation"],
 ['Tareas del claim','Claim tasks'],['Estado de tarea','Task status'],['Filtrar tareas por estado','Filter tasks by status'],
 ['Puedes consultar tareas. Para crear o actualizar, necesitas permiso de edición.','You can view tasks. Creating or updating requires edit permission.'],
 ['No se pudo verificar el acceso a tareas; los datos permanecen ocultos.','Task access could not be verified; the data remains hidden.'],
 ['Tu rol no tiene permiso para consultar tareas del claim.','Your role cannot view tasks for this claim.'],
 ['El expediente o filtro de tareas cambió. Relee las tareas.','The claim or task filter changed. Read the tasks again.'],
 ['Cargando tareas autorizadas…','Loading authorized tasks…'],['No hay tareas para este claim y filtro.','No tasks match this claim and filter.'],
 ['Cerrar checklist','Close checklist'],['Ver archivados','View archived steps'],['Ver pasos activos','View active steps'],
 ['Checklist asociado a este claim; nada se envía a servicios externos.','Checklist linked to this claim; nothing is sent to external services.'],
 ['La tarea exige completar los pasos requeridos antes de cerrarse.','Complete the required steps before closing this task.'],
 ['Cargando checklist autorizado…','Loading authorized checklist…'],['Este checklist todavía no tiene pasos.','This checklist has no steps yet.'],['No hay pasos archivados.','There are no archived steps.'],
 ['El checklist cambió de contexto. Relee las tareas.','The checklist context changed. Read the tasks again.'],
 ['Reintentar tareas','Retry tasks'],['Reintentar checklist','Retry checklist'],['Cerrar formulario','Close form'],['Paso','Step'],['Requerido para completar','Required for completion'],['Agregar paso','Add step'],['Guardar paso','Save step']
];
export function translateStaffTaskRuntimeText(text,language,{proofKind=null}={}){
 const i=language==='es'?0:1;
 if(proofKind){const catalog=proofKind==='task'?statuses:proofKind==='checklist'?{active:['Activo','Active'],archived:['Archivado','Archived']}:null;const status=catalog&&pair(catalog,text);return status?status[i]:null;}
 const exact=labels.find(labels=>labels.includes(text));if(exact)return exact[i];
 const metadata=text.match(/^(open|in progress|blocked|done|cancelled|Abierta|Open|En progreso|In progress|Bloqueada|Blocked|Completada|Completed|Cancelada|Cancelled) · (low|normal|high|urgent|Baja|Low|Normal|Alta|High|Urgente|Urgent)(?: · (?:vence |due )(.+?))?( · (?:checklist requerido|required checklist))?$/);
 if(metadata){const status=pair(statuses,metadata[1]==='in progress'?'in_progress':metadata[1]),priority=pair(priorities,metadata[2]);return `${status[i]} · ${priority[i]}${metadata[3]?` · ${i?'due':'vence'} ${metadata[3]}`:''}${metadata[4]?` · ${i?'required checklist':'checklist requerido'}`:''}`;}
 const checklist=text.match(/^(Requerido|Required|Opcional|Optional) · (Completado|Completed|Pendiente|Pending)$/);if(checklist)return `${['Requerido','Required'].includes(checklist[1])?(i?'Required':'Requerido'):(i?'Optional':'Opcional')} · ${['Completado','Completed'].includes(checklist[2])?(i?'Completed':'Completado'):(i?'Pending':'Pendiente')}`;
 const aria=text.match(/^(Cerrar checklist de |Close checklist for |Checklist de |Checklist for )(.+)$/);if(aria)return `${aria[1].startsWith('Cerrar')||aria[1].startsWith('Close')?(i?'Close checklist for ':'Cerrar checklist de '):(i?'Checklist for ':'Checklist de ')}${aria[2]}`;
 return null;
}

export function staffTaskConfirmationPrompt(kind,title,language=globalThis.document?.documentElement?.lang){
 const en=language==='en';
 if(kind==='cancelTask')return en?`Cancel task “${title}”? The record will remain in history.`:`¿Cancelar la tarea “${title}”? El registro quedará en el historial.`;
 if(kind==='archiveStep')return en?`Archive step “${title}”? It can be restored from archived steps.`:`¿Archivar el paso “${title}”? Se podrá restaurar desde archivados.`;
 throw new TypeError('Unknown Task confirmation kind.');
}
