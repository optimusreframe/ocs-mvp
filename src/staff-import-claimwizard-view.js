import {renderAbsences} from './staff-import-claimwizard-absences.js';
import {claimWizardProposalPreviewable} from './staff-import-claimwizard-preview-scope.js';
const labels={
  pendingExceptions:['Con excepciones pendientes','With pending exceptions'],correctedExceptions:['Con correcciones verificadas','With verified corrections'],
  exceptionProposals:['Con excepciones registradas','With recorded exceptions'],
  selection:['Filtrar propuestas','Filter proposals'],allProposals:['Todas las propuestas','All proposals'],partialProposals:['Con filas fuera del lote','With rows left out of the batch'],
  reconciliation:['Conciliación de la propuesta','Proposal reconciliation'],readReconciliation:['Ver conciliación del lote','View batch reconciliation'],
  historical:['Clasificación al crear el lote','Classification when the batch was created'],
  countsOnly:['Esta conversión histórica conserva los totales. El detalle por fila no está disponible.',
    'This historical conversion retained totals. Individual row details are unavailable.'],
  filter:['Mostrar filas','Show rows'],all:['Todas','All'],included:['Incluidas','Included'],omitted:['Omitidas','Omitted'],
  includedRow:['Incluida','Included'],omittedRow:['Omitida','Omitted'],none:['No hay filas en esta selección.','No rows match this selection.'],
  batchVersion:['Versión del lote','Batch version'],
  previewTitle:['Previsualización de la propuesta','Proposal preview'], classified:['Clasificación de filas','Row classification'],
  total:['Filas analizadas','Rows checked'], importable:['Candidatas a importar','Candidates for import'],
  reviewCount:['Requieren revisión','Require review'], importedCount:['Ya importadas','Already imported'],
  row:['Fila','Row'],new_candidate:['Candidato nuevo','New candidate'],existing_match:['Coincidencia con expediente existente','Existing claim match'],
  conflict:['Conflicto','Conflict'],invalid:['Datos no válidos','Invalid data'],already_imported:['Origen ya importado','Source already imported'],
  same:['La versión declarada coincide','Declared version matches'],changed:['La versión declarada cambió','Declared version changed'],
  unknown:['Versión de origen desconocida','Unknown source version'],
  priorApplied:['Lote anterior aplicado','Prior batch applied'],priorReversed:['Lote anterior revertido','Prior batch reversed'],
  source:['Estado de ClaimWizard','ClaimWizard status'], proposals:['Propuestas de ClaimWizard','ClaimWizard proposals'],
  ready:['Origen listo','Source ready'], source_changed:['El origen cambió','Source changed'],
  unrecorded:['Sin estado de origen registrado','No recorded source status'],
  attempt:['Última ejecución','Last run'], count:['Ejecuciones registradas','Recorded runs'],
  never_run:['Sin ejecuciones registradas','No recorded runs'], running:['En curso','Running'],
  succeeded:['Completada','Succeeded'], failed:['Fallida','Failed'], updated:['Actualizado · UTC','Updated · UTC'],
  changedAt:['Cambio de origen · UTC','Source changed · UTC'], finished:['Fin de ejecución · UTC','Run finished · UTC'],
  started:['Inicio de ejecución · UTC','Run started · UTC'], generation:['Generación de origen','Source generation'],
  checkpoint:['Versión del punto de control','Checkpoint version'], restart:['Reinicio registrado','Recorded restart'],
  pending:['Pendiente','Pending'], completed:['Completado','Completed'], superseded:['Sustituido','Superseded'],
  pending_review:['Pendiente de revisión','Pending review'], stale:['Propuesta obsoleta','Stale proposal'],converted:['Propuesta convertida','Converted proposal'],
  proposal:['Propuesta','Proposal'], rows:['Filas propuestas','Proposed rows'], created:['Creada · UTC','Created · UTC'],
  linked:['Lote vinculado','Linked batch'], batchState:['Estado del lote','Batch status'],
  includedRows:['Filas incluidas en el lote','Rows included in the batch'],omittedRows:['Filas que quedaron fuera del lote','Rows left out of the batch'],
  draft:['Borrador','Draft'], applied:['Aplicado','Applied'], rejected:['Rechazado','Rejected'],
  cancelled:['Cancelado','Cancelled'], reversed:['Revertido','Reversed'], pendingBatch:['En revisión','Under review'],
};
export function renderClaimWizardRead({state,controller,root,node,button,en,date,previous,next,showLinkedRecords,previewProposal,closePreview,startConversion,readReconciliation,closeReconciliation,selectWorklist,openResolution,exceptions}) {
  const back=()=>button('backToProposals','claimwizard-preview-close',closePreview,
    state.providerPreview?'claimwizard-preview-'+state.providerPreview.proposalId:'result');
  const origin=state.reconciling??state.reconciliation?.row.id;
  const close=()=>button('backToProposals','claimwizard-reconciliation-close',closeReconciliation,'claimwizard-reconciliation-'+origin);
  if(state.busy&&state.reconciling){root.append(close());return;}
  if(state.busy && state.previewingProvider){root.append(back());return;}
  if(state.absences && renderAbsences({root,node,button,en,state,controller}))return;
  const text=k=>labels[k][en?1:0];
  if(!state.providerPreview&&!state.reconciliation
    && (state.phase==='loading'||state.phase==='ready'&&!state.busy&&state.canRead||['readError','changed'].includes(state.error))){
    const controls=node('div');controls.className='ocs-import-read-navigation';controls.setAttribute('role','group');controls.setAttribute('aria-label',text('selection'));
    for(const [key,label] of [['all','allProposals'],['partial','partialProposals'],['exceptions','exceptionProposals'],['pending_exceptions','pendingExceptions'],['corrected_exceptions','correctedExceptions']]){
      const id='claimwizard-selection-'+key,b=button(text(label),id,()=>selectWorklist(key),id);
      b.setAttribute('aria-pressed',String(state.providerSelection===key));controls.append(b);
    }
    root.append(controls);
    if(['pending_exceptions','corrected_exceptions'].includes(state.providerSelection))
      root.append(node('p',en?'A proposal can have both pending exceptions and verified corrections.':'Una propuesta puede tener tanto excepciones pendientes como correcciones verificadas.'));
  }
  if(state.busy || !state.canRead || state.phase!=='ready') return;
  const def=(dl,key,value)=>dl.append(node('dt',text(key)),node('dd',String(value)));
  if(state.reconciliation){
    const {row,value,filter}=state.reconciliation,section=node('section'),heading=node('h3',text('reconciliation')),dl=node('dl');
    section.dataset.claimwizardReconciliation=value.proposalId;heading.tabIndex=-1;heading.dataset.importReadFocus='claimwizard-reconciliation-result';
    def(dl,'proposal',value.proposalId);def(dl,'linked',value.batchId);def(dl,'batchState',text(value.batchStatus==='pending'?'pendingBatch':value.batchStatus));
    def(dl,'batchVersion',value.batchVersion);def(dl,'rows',value.proposalItemCount);def(dl,'includedRows',value.includedCount);def(dl,'omittedRows',value.omittedCount);
    section.append(heading,dl);
    if(value.evidence==='counts_only')section.append(node('p',text('countsOnly')));
    else{
      const controls=node('div');controls.className='ocs-import-read-navigation';controls.setAttribute('role','group');controls.setAttribute('aria-label',text('filter'));
      for(const key of ['all','included','omitted']){
        const id='claimwizard-reconciliation-'+key;
        const control=button(text(key),id,()=>readReconciliation(row,key),id);
        control.setAttribute('aria-pressed',String(key===filter));controls.append(control);
      }
      section.append(node('h4',text('historical')),controls);
      const list=node('ul');
      for(const item of value.rows.filter(r=>filter==='all'||r.included===(filter==='included'))){
        const li=node('li',text('row')+' '+item.rowNumber+' · '+text(item.included?'includedRow':'omittedRow')+' · '+text(item.status));
        li.dataset.claimwizardReconciliationRow=String(item.rowNumber);
        if(!item.included)li.append(button(en?'View row resolution':'Consultar resolución de fila','claimwizard-resolution-'+item.rowNumber,
          ()=>openResolution(item),'cw-resolution-result'));
        list.append(li);
      }
      section.append(list.childNodes.length?list:node('p',text('none')));
    }
    section.append(close());root.append(section);return;
  }
  if(state.providerPreview){
    const value=state.providerPreview,section=node('section'),heading=node('h3',text('previewTitle'));
    section.dataset.claimwizardProposalPreview=value.proposalId;
    heading.tabIndex=-1;heading.dataset.importReadFocus='claimwizard-preview-result';
    const metrics=node('dl');
    def(metrics,'total',value.itemCount);def(metrics,'importable',value.importableCount);
    def(metrics,'reviewCount',value.requiresReview);def(metrics,'importedCount',value.counts.already_imported);
    const list=node('ol');
    for(const row of value.rows) {
      const li=node('li'),label=node('span',text('row')+' '+row.rowNumber+' · '+text(row.status));
      label.dataset.claimwizardPreviewRow=String(row.rowNumber);li.append(label);
      if(row.versionComparison){
        const {relation,batchStatus}=row.versionComparison;
        li.append(node('p',text(relation)+' · '+text(batchStatus==='applied'?'priorApplied':'priorReversed')));
      }
      if(row.status==='invalid'||row.status==='conflict')li.append(button(en?'Check row exception':'Consultar excepción de fila','cw-exception-row-'+row.rowNumber,
        ()=>exceptions.open(row),'cw-exception-result'));
      list.append(li);
    }
    section.append(heading,metrics,node('h4',text('classified')),list);
    if(state.conversion?.canStart)section.append(button(en?'Choose rows for a batch':'Elegir filas para un lote','cw-convert-start',startConversion,'cw-result'));
    if(state.conversion?.storageError)section.append(node('p',en?'Conversion requires storage for the original receipt.':'La conversión requiere almacenamiento para el acuse original.'));
    section.append(back());
    root.append(section);return;
  }
  const status=state.providerStatus,section=node('section');
  section.dataset.claimwizardStatus=status?.status??'unrecorded';
  section.append(node('h3',text('source')),node('p',text(status?.status??'unrecorded')));
  if(status){
    const dl=node('dl'), result=node('dd',text(status.attempt.result));
    result.dataset.claimwizardAttempt=status.attempt.result;
    dl.append(node('dt',text('attempt')),result);
    def(dl,'count',status.attempt.count);
    if(status.attempt.startedAt)def(dl,'started',date(status.attempt.startedAt));
    if(status.attempt.finishedAt)def(dl,'finished',date(status.attempt.finishedAt));
    if(status.sourceChangedAt)def(dl,'changedAt',date(status.sourceChangedAt));
    def(dl,'generation',status.snapshotGeneration);
    def(dl,'checkpoint',status.checkpointVersion);
    if(status.restartState)def(dl,'restart',text(status.restartState));
    def(dl,'updated',date(status.updatedAt));
    section.append(dl);
    if(status.exportClosed && status.restartState!=='pending'){
      const action=(es,english,id,fn,focus)=>button(en?english:es,'cw-generation-'+id,fn,'cw-generation-'+focus);
      if(state.generation?.phase==='requested'){
        const receipt=node('p',en?'Next generation requested. Waiting for the worker.':'Siguiente generación solicitada. Pendiente de ejecución.');
        receipt.tabIndex=-1;receipt.dataset.importReadFocus='cw-generation-receipt';receipt.setAttribute('role','status');section.append(receipt);
      }else if(state.generation?.phase==='prepared'){
        section.append(node('p',en?`Request the next export after generation ${status.snapshotGeneration} at checkpoint ${status.checkpointVersion}?`:
          `¿Solicitar la siguiente exportación tras la generación ${status.snapshotGeneration} en el punto de control ${status.checkpointVersion}?`),
          action('Confirmar solicitud','Confirm request','confirm',controller.confirmGeneration,'receipt'),
          action('Cancelar','Cancel','cancel',controller.cancelGeneration,'prepare'));
      }else section.append(action('Preparar siguiente generación','Prepare next generation','prepare',controller.prepareGeneration,'confirm'));
    }
  }
  root.append(section);
  if(!state.generation)renderAbsences({root,node,button,en,state,controller});
  if(state.items.length){
    const proposals=node('section'),list=node('ul');
    proposals.append(node('h3',text('proposals')),list);
    for(const row of state.items){
      const li=node('li'),dl=node('dl'),statusText=node('p',text(row.conversion?'converted':row.status));
      li.dataset.claimwizardProposal=row.id;statusText.dataset.claimwizardProposalState=row.status;
      li.append(node('h4',text('proposal')+' '+row.id),statusText,dl);
      if(row.conversion&&row.status==='stale')li.append(node('p',text('stale')));
      def(dl,'rows',row.itemCount);def(dl,'created',date(row.createdAt));def(dl,'generation',row.snapshotGeneration);
      def(dl,'checkpoint',row.checkpointVersion);
      if(claimWizardProposalPreviewable(row,status))li.append(button('previewProposal','claimwizard-preview-'+row.id,
        ()=>previewProposal(row),'claimwizard-preview-result'));
      li.append(button(en?'View recorded exception history':'Ver historial de excepciones registradas','cw-exception-history-'+row.id,
        ()=>exceptions.list(row),'cw-exception-result'));
      if(row.conversion){
        const id=node('dd',row.conversion.batchId);id.dataset.claimwizardLinkedBatch=row.conversion.batchId;
        dl.append(node('dt',text('linked')),id);
        def(dl,'batchState',text(row.conversion.status==='pending'?'pendingBatch':row.conversion.status));
        def(dl,'includedRows',row.conversion.itemCount);def(dl,'omittedRows',row.itemCount-row.conversion.itemCount);
        li.append(button(text('readReconciliation'),'claimwizard-reconciliation-'+row.id,()=>readReconciliation(row),'claimwizard-reconciliation-result'));
        li.append(button('showRecords','claimwizard-records-'+row.id,()=>showLinkedRecords(row)));
      }
      list.append(li);
    }
    root.append(proposals);
  }
  const nav=node('div');
  nav.className='ocs-import-read-navigation';
  if(state.providerPage>1)nav.append(button('previousPage','claimwizard-previous',previous));
  if(state.cursor)nav.append(button('nextPage','claimwizard-more',next));
  if(nav.childNodes.length)root.append(nav);
}
