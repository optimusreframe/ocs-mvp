import {portalRequestCategoryLabel,portalRequestStatusDisplayLabel} from './portal-request-labels.js';

export function calendarSourceFields({row,el,text,localize,formatDate}){
  const dl=el('dl'),field=(en,es,value)=>dl.append(text('dt',en,es),typeof value==='function'?localize(el('dd'),value):el('dd',value));
  field('Event type','Tipo de evento',language=>({appointment:language==='en'?'Appointment':'Cita',inspection:language==='en'?'Inspection':'Inspección',call:language==='en'?'Call':'Llamada',meeting:language==='en'?'Meeting':'Reunión',reminder:language==='en'?'Reminder':'Recordatorio'})[row.eventType]);
  field('Status','Estado',language=>({scheduled:language==='en'?'Scheduled':'Programado',completed:language==='en'?'Completed':'Completado',cancelled:language==='en'?'Cancelled':'Cancelado'})[row.status]);
  field('Starts','Inicio',language=>formatDate?formatDate(row.startsAt,language):new Date(row.startsAt).toLocaleString(language==='en'?'en-US':'es-US'));field('Ends','Fin',language=>formatDate?formatDate(row.endsAt,language):new Date(row.endsAt).toLocaleString(language==='en'?'en-US':'es-US'));field('Description','Descripción',row.description);field('Location','Lugar',row.location);field('Assignee reference','Referencia del responsable',row.assigneeMembershipId??(language=>language==='en'?'Unassigned':'Sin responsable'));field('Version','Versión',String(row.version));return dl;
}
export function appendNoteSourceFields({section,row,el,text,localize}){
  section.append(localize(el('small'),language=>(row.classification==='restricted'?(language==='en'?'Restricted':'Restringida'):(language==='en'?'Internal':'Interna'))+' · '+(row.status==='active'?(language==='en'?'Active':'Activa'):(language==='en'?'Archived':'Archivada'))+' · '+(language==='en'?'version ':'versión ')+row.version),el('p',row.body));const dl=el('dl');for(const[en,es,value]of[['Created','Creada',row.createdAt],['Updated','Actualizada',row.updatedAt]])dl.append(text('dt',en,es),localize(el('dd'),language=>new Date(value).toLocaleString(language==='en'?'en-US':'es-US')));section.append(dl);
}
export function appendPortalRequestSourceFields({section,row,el,text,localize}){
  section.append(localize(el('small'),language=>portalRequestCategoryLabel(row.category,language)+' · '+
    portalRequestStatusDisplayLabel(row.status,language)+' · '+(language==='en'?'version ':'versión ')+row.version));
  const body=el('p',row.body);body.dataset.portalRequestSourceBody='';
  section.append(body,text('h5','Response visible to the customer','Respuesta visible al cliente'));
  const response=row.response?el('p',row.response):text('p','No response recorded.','Sin respuesta registrada.');
  response.dataset.portalRequestSourceResponse='';section.append(response);
  const dl=el('dl');dl.append(text('dt','Policyholder reference','Referencia del policyholder'),el('dd',row.policyholderId));
  for(const [en,es,value] of [['Created','Creada',row.createdAt],['Updated','Actualizada',row.updatedAt]]){
    dl.append(text('dt',en,es),localize(el('dd'),language=>new Date(value).toLocaleString(language==='en'?'en-US':'es-US')));
  }
  section.append(dl);
}
