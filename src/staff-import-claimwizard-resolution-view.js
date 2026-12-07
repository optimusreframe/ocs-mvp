export function renderClaimWizardResolution({state,actions,close,closeTarget,root,node,button,en,date,correction=false}){
  const row=correction?state.correctionRow:state.resolutionRow;
  if(!row)return false;
  const t=(es,english)=>en?english:es,prefix=correction?'cw-correction-':'cw-resolution-',id=prefix+'result';
  const command=(label,key,action,focus=id)=>button(label,prefix+key,action,focus);
  const back=()=>command(correction?t('Volver al historial','Back to history'):t('Volver a la conciliación','Back to reconciliation'),
    'back',close,(correction?'cw-correction-row-':'claimwizard-resolution-')+row);
  const statusId='cw-correction-target-status-result';
  const backToReceipt=()=>command(t('Volver al acuse de corrección','Back to correction receipt'),'target-status-back',closeTarget,'cw-correction-target-status');
  if(state.busy){root.append(correction&&state.loadingCorrectionTarget?backToReceipt():back());return true;}
  const view=correction?state.correction:state.resolution;if(!view)return false;
  const {ref,receipt:r,target,stage}=view,section=node('section'),dl=node('dl'),heading=node('h3',correction?t('Verificación de la corrección','Verify exception correction'):t('Resolución de la fila omitida','Omitted row resolution'));
  const complete=r.state===(correction?'corrected':'resolved');
  const add=(label,value)=>dl.append(node('dt',label),node('dd',String(value)));
  if(correction&&['targetStatus','targetError'].includes(stage)){
    heading.textContent=t('Estado actual del lote de destino','Current target batch status');
    heading.tabIndex=-1;heading.dataset.importReadFocus=statusId;section.append(heading);
    if(stage==='targetStatus'){
      const status=view.targetStatus;section.dataset.claimwizardCorrectionTargetStatus=status.currentBatchStatus;
      add(t('Propuesta posterior','Later proposal'),status.targetProposalId);add(t('Lote de destino','Target batch'),status.targetBatchId);
      add(t('Fila verificada en el destino','Verified row in target'),status.targetRowNumber);
      add(t('Versión aplicada al verificar','Applied version at verification'),status.verifiedBatchVersion);
      add(t('Estado actual del lote','Current batch status'),status.currentBatchStatus==='applied'?t('Aplicado','Applied'):t('Revertido','Reversed'));
      add(t('Versión actual del lote','Current batch version'),status.currentBatchVersion);
      section.append(dl);
    }else{
      const error=node('p',t('No se pudo verificar el estado actual del lote. Vuelve al acuse o consulta de nuevo.',
        'The current batch status could not be verified. Return to the receipt or check again.'));
      error.setAttribute('role','alert');section.append(error);
    }
    section.append(command(t('Actualizar estado del lote','Refresh batch status'),'target-status-refresh',actions.inspectTarget,statusId),backToReceipt());
    root.append(section);return true;
  }
  heading.tabIndex=-1;heading.dataset.importReadFocus=id;section.dataset[correction?'claimwizardCorrectionState':'claimwizardResolutionState']=r.state;
  section.append(heading,dl);add(t('Propuesta de origen','Original proposal'),ref.proposalId);
  if(!correction)add(t('Lote de origen','Original batch'),ref.batchId);
  add(correction?t('Fila con excepción','Exception row'):t('Fila omitida','Omitted row'),row);
  if(correction){
    const original=state.exception.history.items.find(item=>item.rowNumber===row);
    add(t('Clasificación registrada','Recorded classification'),original.classification==='invalid'?t('Datos no válidos','Invalid data'):t('Conflicto','Conflict'));
  }
  function destination(p,b,version,gen,checkpoint){
    add(t('Propuesta posterior','Later proposal'),p);add(t('Lote de destino','Target batch'),b);
    add(complete?t('Versión aplicada al registrar el vínculo','Applied version when the link was recorded'):t('Versión del lote de destino','Target batch version'),version);
    add(t('Generación del destino','Target generation'),gen);add(t('Versión del punto de control de destino','Target checkpoint version'),checkpoint);
  }
  if(complete){
    heading.textContent=correction?t('Corrección verificada','Verified correction'):t('Resolución registrada','Recorded resolution');
    destination(r.targetProposalId,r.targetBatchId,r.targetBatchVersion,r.targetSnapshotGeneration,r.targetCheckpointVersion);
    add(t('Fila incluida en el destino','Included row in target'),r.targetRowNumber);
    add(correction?t('Verificado por','Verified by'):t('Registrado por','Recorded by'),correction?r.correctedBy:r.resolvedBy);
    add(correction?t('Fecha de verificación · UTC','Verified at · UTC'):t('Fecha de registro · UTC','Recorded at · UTC'),date(correction?r.correctedAt:r.resolvedAt));
    if(correction)section.append(command(t('Consultar estado del lote','Check batch status'),'target-status',actions.inspectTarget,statusId));
    if(view.note==='other')section.append(node('p',t('Ya se había registrado otro destino para esta fila.','Another target had already been recorded for this row.')));
  }else if(stage==='review'){
    destination(target.id,target.conversion.batchId,target.conversion.version,target.snapshotGeneration,target.checkpointVersion);
    section.append(node('h4',correction?t('Revisar verificación de corrección','Review correction verification'):t('Revisar vínculo','Review link')),
      node('p',t('Al confirmar, esta fila quedará vinculada a la fila correspondiente del lote aplicado. El vínculo es permanente.',
        'Confirming permanently links this row to the matching row in the applied batch.')),
      command(t('Cambiar destino','Change target'),'edit',actions.edit),
      command(correction?t('Confirmar verificación','Confirm verification'):t('Confirmar vínculo','Confirm link'),'confirm',actions.confirm));
  }else if(stage==='targets'){
    section.append(node('h4',t('Elegir lote aplicado posterior','Choose a later applied batch')));
    const list=node('ul');
    for(const choice of view.candidates){
      const li=node('li'),label=t('Propuesta','Proposal')+' '+choice.id+' · '+t('Lote','Batch')+' '+choice.conversion.batchId+
        ' · '+t('Versión','Version')+' '+choice.conversion.version;
      li.append(command(label,'target-'+choice.id,()=>actions.prepare(choice)));list.append(li);
    }
    section.append(view.candidates.length?list:node('p',t('Esta página no contiene lotes aplicados posteriores.','There are no later applied batches on this page.')));
    if(view.previous)section.append(command(t('Página anterior','Previous page'),'previous',()=>actions.targets('previous')));
    if(view.more)section.append(command(t('Página siguiente','Next page'),'more',()=>actions.targets('next')));
  }else{
    if(correction){
      const reasons={
        unusable_source_identity:t('La fila original carece de una referencia estable utilizable. Consulta el origen para revisar su identificación.',
          'The original row lacks a usable stable reference. Check its identification in the source.'),
        ambiguous_source_identity:t('La referencia original aparece en varias filas. Revisa las filas duplicadas en el origen.',
          'The original reference appears on multiple rows. Review the duplicate rows in the source.'),
        awaiting_verification:t('Para verificar la corrección, elige un lote aplicado posterior que incluya una fila con la misma referencia única.',
          'To verify the correction, choose a later applied batch containing a row with the same unique reference.')
      };
      const guidance=node('p',reasons[r.pendingReason]);guidance.dataset.claimwizardCorrectionReason=r.pendingReason;section.append(guidance);
      if(view.note==='rejected')section.append(node('p',t('El destino elegido no acreditó la corrección. La excepción sigue pendiente.',
        'The selected target did not verify the correction. The exception remains pending.')));
      if(view.note==='uncertain')section.append(node('p',t('Todavía no hay acuse. Consulta de nuevo la verificación.','There is no receipt yet. Check the verification again.')));
    }else section.append(node('p',view.note==='uncertain'?t('Aún no hay acuse. Consulta de nuevo el vínculo original.',
      'There is no receipt yet. Check the original link again.'):view.note==='rejected'?t('El vínculo no se pudo registrar. Revisa el destino.',
      'The link could not be recorded. Review the target.'):t('Esta fila aún no tiene un vínculo registrado.','This row has no recorded link yet.')));
    if(view.canWrite&&stage!=='uncertain')section.append(command(t('Elegir lote de destino','Choose target batch'),'targets',()=>actions.targets()));
  }
  if(stage!=='review')section.append(command(correction?t('Consultar verificación','Check verification'):t('Consultar vínculo original','Check original link'),'refresh',actions.refresh));
  section.append(back());root.append(section);return true;
}
