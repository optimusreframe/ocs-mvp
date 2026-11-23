const GROUPS=Object.freeze([
  {title:'Operación y acceso',fields:[['activeMemberships','Miembros activos'],['suspendedMemberships','Miembros suspendidos'],['activeClients','Clientes activos'],['openClaims','Claims en curso'],['activeTasks','Tareas abiertas'],['documents','Documentos']]},
  {title:'Trabajo pendiente',fields:[['pendingApprovals','Aprobaciones pendientes'],['activeRetentionHolds','Legal holds activos'],['activePolicyJobs','Extracciones de póliza activas'],['activeExportJobs','Exports en proceso'],['openPortalRequests','Solicitudes pendientes del portal'],['openMitigationRequests','Solicitudes Mitigation'],['pendingImports','Importaciones por revisar'],['openFinanceAnnotations','Anotaciones financieras'],['openSupportAccessGrants','Solicitudes de acceso de soporte']]},
  {title:'Evidencia y lineage',fields:[['auditEvents','Eventos de auditoría'],['membershipHistory','Historial de memberships'],['relationshipHistory','Historial de relaciones'],['configurationHistory','Historial de configuración']]},
]);
const REVIEW_LABELS=Object.freeze({identity_bindings:'Vínculos de identidad',encrypted_delivery_outbox:'Outbox de entregas cifradas',external_service_accounts:'Cuentas de servicios externos'});
function el(tag,className='',text=''){const node=document.createElement(tag);if(className)node.className=className;if(text)node.textContent=text;return node;}

export function createStaffAgencyClosureAssessment({client,onAuthError=()=>{}}={}){
  if(typeof client?.readAgencyClosureAssessment!=='function')throw new TypeError('The authenticated closure assessment client is required.');
  const state={container:null,assessment:null,loading:false,error:'',generation:0};
  async function load(){
    const generation=++state.generation;state.loading=true;state.error='';render();
    try{const assessment=await client.readAgencyClosureAssessment();if(generation===state.generation)state.assessment=assessment;}
    catch(error){if(generation===state.generation){state.error='No se pudo cargar la evaluación.';if(error?.status===401)void onAuthError(error);}}
    finally{if(generation===state.generation){state.loading=false;render();}}
  }
  function render(){
    const container=state.container;if(!container)return;
    const root=el('section','agency-closure-assessment');root.dataset.agencyClosureAssessment='';
    root.append(el('p','agency-closure-assessment__notice','Evaluación de solo lectura. No cierra la agencia, no elimina datos y no contacta servicios externos.'));
    if(state.loading&&!state.assessment){const loading=el('p','agency-closure-assessment__state','Cargando dependencias de esta agencia…');loading.setAttribute('role','status');root.append(loading);container.replaceChildren(root);return;}
    if(state.error){const error=el('p','agency-closure-assessment__error',state.error);error.setAttribute('role','alert');root.append(error);const retry=el('button','btn','Reintentar evaluación');retry.type='button';retry.disabled=state.loading;retry.addEventListener('click',()=>void load());root.append(retry);container.replaceChildren(root);return;}
    if(!state.assessment){const empty=el('p','agency-closure-assessment__state','No hay una evaluación cargada.');root.append(empty);container.replaceChildren(root);return;}
    const status=el('div','agency-closure-assessment__status');status.append(el('strong','','Cierre no disponible'),el('span','','Esta evaluación no autoriza ningún cambio de estado.'));root.append(status);
    const assessedAt=new Date(state.assessment.assessedAt);const timestamp=el('p','agency-closure-assessment__timestamp');timestamp.append(el('span','','Evaluado '));const time=el('time','',Number.isFinite(assessedAt.getTime())?assessedAt.toLocaleString():state.assessment.assessedAt);time.dateTime=state.assessment.assessedAt;timestamp.append(time,el('span','',` · ${state.assessment.agencyId}`));root.append(timestamp);
    for(const group of GROUPS){
      const section=el('section','agency-closure-assessment__group');section.append(el('h2','',group.title));
      const grid=el('dl','agency-closure-assessment__grid');
      for(const [field,label] of group.fields){const item=el('div','agency-closure-assessment__item');item.append(el('dt','',label),el('dd','',String(state.assessment.counts[field])));grid.append(item);}
      section.append(grid);root.append(section);
    }
    const review=el('section','agency-closure-assessment__group');review.append(el('h2','','Revisión manual requerida'));
    const list=el('ul','agency-closure-assessment__review');for(const item of state.assessment.manualReviewRequired){list.append(el('li','',REVIEW_LABELS[item]||'Elemento por revisar'));}review.append(list);root.append(review);
    container.replaceChildren(root);
  }
  return Object.freeze({mount(container){if(!container?.replaceChildren)throw new TypeError('A screen mount container is required.');state.container=container;void load();},refresh(){return load();},snapshot(){return Object.freeze({loading:state.loading,error:state.error,assessment:state.assessment});}});
}
