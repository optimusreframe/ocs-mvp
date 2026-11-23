import {setTaskAssigneeChoiceLabel} from './task-assignee-reference.js';
// Interface copy only. Stage/document identifiers and public member text are data.
const labels=[
 ['Las transiciones de reapertura requieren la revisión a continuación.','Reopening transitions require the review below.'],
 ['El permiso actual no permite asignar el expediente. Verifica el acceso de nuevo.','Current permission does not allow assigning this case file. Verify access again.'],
 ['Responsable actual fuera de esta página · ','Current assignee outside this page · '],
 ['Flujo del claim','Claim workflow'],
 ['El flujo está oculto hasta volver a verificar el acceso al expediente.','The workflow is hidden until access to the case file is verified again.'],
 ['Cargando flujo…','Loading workflow…'],
 ['El flujo y el detalle tienen versiones diferentes. Vuelve a abrir el expediente.','The workflow and claim detail have different versions. Reopen the case file.'],
 ['Reintentar flujo','Retry workflow'],
 ['Este rol puede consultar el flujo, pero no avanzar la etapa.','This role can view the workflow, but cannot advance the stage.'],
 ['No hay transiciones disponibles desde esta etapa.','There are no transitions available from this stage.'],
 ['La respuesta de la asignación pudo perderse. Reintenta para resolver la misma operación antes de hacer otro cambio.','The assignment response may have been lost. Retry to resolve the same operation before making another change.'],
 ['La respuesta del cambio de etapa pudo perderse. Reintenta para resolver la misma operación antes de hacer otro cambio.','The stage change response may have been lost. Retry to resolve the same operation before making another change.'],
 ['Reintentando…','Retrying…'],['Reintentar asignación','Retry assignment'],['Reintentar cambio de etapa','Retry stage change'],
 ['Responsable','Owner'],['Responsable del claim','Claim assignee'],['Selecciona un miembro activo','Select an active member'],['No hay responsables disponibles','No assignees available'],['Guardando…','Saving…'],['Asignar','Assign'],['Cargar más miembros','Load more members'],['Releer expediente','Reread case file'],
 ['El responsable leído cambió después de la confirmación. Relee el expediente antes de asignar de nuevo.','The assignee read changed after confirmation. Reread the case file before assigning again.'],
 ['Resuelve primero la operación pendiente usando su botón de reintento.','Resolve the pending operation first using its retry button.'],
 ['Guardando responsable…','Saving assignee…'],
 ['La asignación se confirmó; actualizando las lecturas…','The assignment was confirmed; refreshing the reads…'],
 ['La asignación se confirmó, pero no se pudo actualizar toda la vista. Relee el expediente; no repitas la asignación.','The assignment was confirmed, but the whole view could not be refreshed. Reread the case file; do not repeat the assignment.'],
 ['El claim se actualizó en otra sesión; revisa la versión vigente.','The claim was updated in another session; review the current version.'],
 ['La disponibilidad cambió; revisa la lista actualizada de responsables.','Availability changed; review the updated assignee list.'],
 ['La asignación fue rechazada; no se pudieron actualizar los responsables. Vuelve a cargar el claim.','The assignment was rejected; the assignees could not be refreshed. Reload the claim.'],
 ['Responsable actualizado en el claim.','Assignee updated on the claim.'],
 ['No se pudo verificar la sesión; el flujo permanece oculto.','The session could not be verified; the workflow remains hidden.'],
 ['El permiso del flujo cambió; vuelve a abrir el expediente.','Workflow permission changed; reopen the case file.'],
 ['Resuelve primero la transición pendiente usando su botón de reintento.','Resolve the pending transition first using its retry button.'],
 ['Actualizando etapa…','Updating stage…'],['La etapa se confirmó; actualizando las lecturas…','The stage was confirmed; refreshing the reads…'],
 ['La etapa se confirmó, pero no se pudo actualizar la vista. Actualiza la lectura; no repitas la transición.','The stage was confirmed, but the view could not be refreshed. Refresh the read; do not repeat the transition.'],
 ['El claim cambió; se cargó la versión más reciente.','The claim changed; the latest version was loaded.'],
 ['La asignación se confirmó, pero el flujo necesita una nueva lectura.','The assignment was confirmed, but the workflow needs a new read.'],
 ['La etapa se confirmó, pero el flujo necesita una nueva lectura.','The stage was confirmed, but the workflow needs a new read.'],
 ['La etapa se confirmó, pero no se pudo actualizar toda la vista. Actualiza la lectura; no repitas la transición.','The stage was confirmed, but the whole view could not be refreshed. Refresh the read; do not repeat the transition.'],
 ['Etapa actualizada en el expediente.','Stage updated in the case file.'],
 ['La sesión expiró. Vuelve a iniciar sesión.','The session expired. Sign in again.'],
 ['Tu rol no tiene permiso para leer claims en esta agencia.','Your role cannot read claims in this agency.'],
 ['Tu rol no tiene permiso para editar claims en esta agencia.','Your role cannot edit claims in this agency.'],
 ['El claim no existe o está fuera del alcance de tu rol.','The claim does not exist or is outside your role’s scope.'],
 ['La claim no existe o está fuera del alcance de tu rol.','The claim could not be found or is outside your role’s scope.'],
 ['La claim cambió desde que la abriste. Actualiza y vuelve a intentarlo.','The claim changed since you opened it. Refresh and try again.'],
 ['La respuesta de la mutación del claim no pasó la validación del cliente.','The claim mutation response failed client validation.'],
 ['El resumen del claim no pasó la validación del cliente.','The claim summary failed client validation.'],
 ['La respuesta de claims no pasó la validación del cliente.','The claims response failed client validation.'],
 ['La lista de responsables no pasó la validación del cliente.','The assignee list failed client validation.'],
 ['El flujo del claim no pasó la validación del cliente.','The claim workflow failed client validation.'],
];
const rules=[
 [/^Responsable actual fuera de esta página · ([0-9a-f-]+)$/i,/^Current assignee outside this page · ([0-9a-f-]+)$/i,m=>'Responsable actual fuera de esta página · '+m[1],m=>'Current assignee outside this page · '+m[1]],
 [/^No se pudo cargar el workspace \(HTTP (\d{3})\)\.$/,/^The workspace could not be loaded \(HTTP (\d{3})\)\.$/,m=>`No se pudo cargar el workspace (HTTP ${m[1]}).`,m=>`The workspace could not be loaded (HTTP ${m[1]}).`],
 [/^No se pudo guardar la claim \(HTTP (\d{3})\)\.$/,/^The claim could not be saved \(HTTP (\d{3})\)\.$/,m=>`No se pudo guardar la claim (HTTP ${m[1]}).`,m=>`The claim could not be saved (HTTP ${m[1]}).`],

 [/^Etapa actual: ([\s\S]+) · ([\s\S]+)$/,/^Current stage: ([\s\S]+) · ([\s\S]+)$/,m=>`Etapa actual: ${m[1]} · ${m[2]}`,m=>`Current stage: ${m[1]} · ${m[2]}`],
 [/^Continuar a ([\s\S]+)$/,/^Continue to ([\s\S]+)$/,m=>`Continuar a ${m[1]}`,m=>`Continue to ${m[1]}`],
 [/^Cambiar etapa a ([\s\S]+)$/,/^Change stage to ([\s\S]+)$/,m=>`Cambiar etapa a ${m[1]}`,m=>`Change stage to ${m[1]}`],
 [/^Faltan documentos limpios: ([\s\S]+)$/,/^Missing clean documents: ([\s\S]+)$/,m=>`Faltan documentos limpios: ${m[1]==='workflow requirements'?'requisitos del flujo':m[1]}`,m=>`Missing clean documents: ${m[1]==='requisitos del flujo'?'workflow requirements':m[1]}`],
 [/^Etapa ([\s\S]+) bloqueada: ([\s\S]*)$/,/^Stage ([\s\S]+) blocked: ([\s\S]*)$/,m=>`Etapa ${m[1]} bloqueada: ${m[2]}`,m=>`Stage ${m[1]} blocked: ${m[2]}`],
 [/^([\s\S]+): faltan ([\s\S]+)\.$/,/^([\s\S]+): missing ([\s\S]+)\.$/,m=>`${m[1]}: faltan ${m[2]==='workflow requirements'?'requisitos del flujo':m[2]}.`,m=>`${m[1]}: missing ${m[2]==='requisitos del flujo'?'workflow requirements':m[2]}.`],
 [/^La API local respondió con estado (\d{3}|desconocido)\.$/,/^The local API returned status (\d{3}|unknown)\.$/,m=>`La API local respondió con estado ${m[1]==='unknown'?'desconocido':m[1]}.`,m=>`The local API returned status ${m[1]==='desconocido'?'unknown':m[1]}.`],
];
export function translateStaffClaimWorkflowText(value,language){
 if(typeof value!=='string')return null;
 const i=/^en(?:-|$)/i.test(String(language))?1:0,exact=labels.find(pair=>pair.includes(value));if(exact)return exact[i];
 for(const[es,en,toEs,toEn]of rules){const match=value.match(es)||value.match(en);if(match)return(i?toEn:toEs)(match);}
 return null;
}
const choicesByOption=new WeakMap();
export function setStaffClaimWorkflowAssigneeLabel(option,member,choices,language){
 choicesByOption.set(option,{member,choices});option.setAttribute('data-staff-claim-assignee-label','');setTaskAssigneeChoiceLabel(option,member,choices,/^en(?:-|$)/i.test(String(language))?'en':'es');
}
export function refreshStaffClaimWorkflowAssigneeLabels(root,language){
 for(const option of [root,...(root?.querySelectorAll?.('[data-staff-claim-assignee-label]')||[])]){
  const binding=choicesByOption.get(option);if(!binding)continue;
  // Avoid observer churn. Values, selection, handlers and membership data are never changed.
  const probe={setAttribute(){}};setTaskAssigneeChoiceLabel(probe,binding.member,binding.choices,/^en(?:-|$)/i.test(String(language))?'en':'es');
  if(option.textContent!==probe.textContent)option.textContent=probe.textContent;
 }
}
