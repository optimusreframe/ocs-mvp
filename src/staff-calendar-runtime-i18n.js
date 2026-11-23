import {translateStaffCalendarCreationText} from './staff-calendar-creation-recovery.js';
// Claim Calendar copy only. Wire enums and free text remain unchanged.
const labels = [
 ['Cita creada y vinculada al claim.','Appointment created and linked to the claim.'],
 ['Cita actualizada y vinculada al claim.','Appointment updated and linked to the claim.'],
 ['Cita cancelada; el registro se conserva en el calendario.','Appointment canceled; its record remains in the calendar.'],
 ['Recordatorio completado.','Reminder completed.'],
 ['La cita cambió en otra sesión; se cargó la versión vigente. Revisa antes de editar de nuevo.','The appointment changed in another session; the current version was loaded. Review it before editing again.'],
 ['Calendario del claim','Claim calendar'],['Cerrar formulario','Close form'],['＋ Programar cita','＋ Schedule appointment'],
 ['No se pudo verificar el acceso al calendario; los datos permanecen ocultos.','Calendar access could not be verified; the data remains hidden.'],
 ['Tu rol no tiene permiso para consultar el calendario del claim.','Your role cannot view this claim calendar.'],
 ['Todos los eventos','All events'],['Recordatorios internos','Internal reminders'],['Pendientes sin fecha inicial','Pending reminders without a start date'],
 ['Eventos incluidos','Included events'],['Sin fecha inicial; pendientes hasta el corte UTC mostrado.','No start date; pending reminders through the displayed UTC cutoff.'],
 ['El intervalo incluye el inicio y excluye el fin; no muestra vencidos anteriores.','The date range includes its start and excludes its end; earlier overdue items are not shown.'],
 ['Citas y vencimientos de este claim. Las citas de esta vista son locales y no envían notificaciones.','Claim appointments and due dates. Appointments in this view are local and no notifications are sent.'],
 ['Citas de este claim. Esta vista no envía notificaciones.','Appointments for this claim. This view does not send notifications.'],
 ['Los vencimientos de tareas no se incluyen porque tu rol no tiene permiso para leer tareas.','Task due dates are excluded because your role cannot read tasks.'],
 ['Cargando calendario autorizado…','Loading authorized calendar…'],['Reintentar calendario','Retry calendar'],
 ['No hay recordatorios en las páginas cargadas.','There are no reminders in the loaded pages.'],['No hay recordatorios pendientes hasta este corte.','There are no pending reminders through this cutoff.'],
 ['No hay recordatorios internos en este rango.','There are no internal reminders in this date range.'],
 ['No hay citas ni vencimientos asociados a este claim en el rango próximo.','There are no appointments or due dates for this claim in the upcoming range.'],
 ['No hay citas asociadas a este claim en el rango próximo.','There are no appointments for this claim in the upcoming range.'],
 ['Editar cita','Edit appointment'],['Cancelar cita','Cancel appointment'],['Completar recordatorio','Complete reminder'],
 ['Quedan páginas de pendientes por consultar.','There are more pending reminder pages to read.'],['No quedan páginas para este corte.','No more pages are available for this cutoff.'],
 ['Hay más páginas de calendario por cargar.','There are more calendar pages to load.'],['No hay más páginas para este rango.','No more pages are available for this date range.'],
 ['No se pudieron cargar más tareas.','More tasks could not be loaded.'],['No se pudieron cargar más citas.','More appointments could not be loaded.'],
 ['Cargando más tareas…','Loading more tasks…'],['Reintentar página de tareas','Retry task page'],['Cargar más tareas','Load more tasks'],
 ['Cargando más citas…','Loading more appointments…'],['Reintentar página de citas','Retry appointment page'],['Cargar más citas','Load more appointments'],
 ['Reintentar operación pendiente','Retry pending operation'],['Título','Title'],['Inicio','Start'],['Fin','End'],['Ubicación (opcional)','Location (optional)'],
 ['Tipo de cita','Appointment type'],['Cita','Appointment'],['Inspección','Inspection'],['Reunión','Meeting'],['Llamada','Call'],['Recordatorio','Reminder'],
 ['Descripción (opcional)','Description (optional)'],['Guardando…','Saving…'],['Guardar cambios','Save changes'],['Crear cita','Create appointment'],['Cerrar','Close'],
 ['Completado','Completed'],['Cancelado','Canceled'],['Fecha sin verificar','Date unverified'],['Pendiente','Pending'],['Próximo','Upcoming'],
];
const eventTypes={appointment:['Cita','Appointment'],inspection:['Inspección','Inspection'],meeting:['Reunión','Meeting'],call:['Llamada','Call'],reminder:['Recordatorio','Reminder']};
const eventStates={scheduled:['Programada','Scheduled'],completed:['Completada','Completed'],cancelled:['Cancelada','Canceled']};
const taskStates={open:['Abierta','Open'],'in progress':['En progreso','In progress'],blocked:['Bloqueada','Blocked'],done:['Completada','Completed'],cancelled:['Cancelada','Cancelled']};
const priorities={low:['Baja','Low'],normal:['Normal','Normal'],high:['Alta','High'],urgent:['Urgente','Urgent']};
const pair=(catalog,value)=>Object.hasOwn(catalog,value)?catalog[value]:Object.values(catalog).find(labels=>labels.includes(value));
export function translateStaffCalendarRuntimeText(text,language){
 const creation=translateStaffCalendarCreationText(text,language);if(creation!==null)return creation;
 const i=language==='es'?0:1,exact=labels.find(pair=>pair.includes(text));if(exact)return exact[i];
 // The tail includes formatted date and arbitrary location: never translate it.
 const event=text.match(/^([^·]+) · ([^·]+) · ([\s\S]+)$/);
 if(event){const type=pair(eventTypes,event[1]),state=pair(eventStates,event[2]);if(type&&state)return `${type[i]} · ${state[i]} · ${event[3]}`;}
 const task=text.match(/^(?:Vence|Due) · ([^·]+) · ([\s\S]+) · ([^·]+)$/);
 if(task){const state=pair(taskStates,task[1]),priority=pair(priorities,task[3]);if(state&&priority)return `${i?'Due':'Vence'} · ${state[i]} · ${task[2]} · ${priority[i]}`;}
 return null;
}
