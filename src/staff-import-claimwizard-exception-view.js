export function renderClaimWizardException({state,actions,openCorrection,close,root,node,button,en,date}){
  if(!state.exceptionRef)return false;
  const t=(es,english)=>en?english:es,focus='cw-exception-result';
  const cmd=(label,key,action,to=focus)=>button(label,'cw-exception-'+key,action,to);
  const back=()=>cmd(t('Volver','Back'),'back',close,key=>key||'result');
  if(state.busy){root.append(back());return true;}
  const view=state.exception;if(!view)return false;
  const {origin,row,receipt:r,stage,note}=view,section=node('section');
  const h=node('h3',row?t('Revisión de la fila','Row review'):t('Historial de excepciones registradas','Recorded exception history'));
  h.tabIndex=-1;h.dataset.importReadFocus=focus;section.append(h,node('p',t('Propuesta','Proposal')+' · '+origin.id));
  const category=status=>status==='invalid'?t('Datos no válidos','Invalid data'):t('Conflicto','Conflict');
  const term=(dl,name,value)=>dl.append(node('dt',name),node('dd',String(value)));
  function details(v){
    const dl=node('dl');
    term(dl,t('Clasificación al registrar','Classification when recorded'),category(v.classification));
    term(dl,t('Generación de origen','Source generation'),v.snapshotGeneration);
    term(dl,t('Versión del punto de control','Checkpoint version'),v.checkpointVersion);
    term(dl,t('Versión del mapeo','Mapping version'),v.mappingVersion);
    term(dl,t('Registrado por','Recorded by'),v.recordedBy);
    term(dl,t('Fecha de registro · UTC','Recorded at · UTC'),date(v.recordedAt));return dl;
  }
  if(stage==='history'){
    section.dataset.claimwizardExceptionHistory=origin.id;
    if(view.history?.items.length){
      section.append(node('p',t('Clasificaciones registradas en el momento de la revisión.','Classifications recorded at the time of review.')));
      const list=node('ul');
      for(const v of view.history.items){
        const li=node('li');li.dataset.claimwizardExceptionRecord=String(v.rowNumber);
        li.append(node('h4',t('Fila ','Row ')+v.rowNumber),details(v),
          button(t('Verificar corrección','Check correction'),'cw-correction-row-'+v.rowNumber,()=>openCorrection(v),'cw-correction-result'));
        list.append(li);
      }
      section.append(list);
    }else section.append(node('p',t('Esta propuesta no tiene excepciones registradas.','This proposal has no recorded exceptions.')));
  }else{
    section.dataset.claimwizardExceptionState=r?.state??'unrecorded';
    section.append(node('p',t('Fila ','Row ')+row.rowNumber));
    if(r?.state==='recorded'){
      h.textContent=t('Excepción registrada','Recorded exception');
      section.append(details(r));
      if(note==='other')section.append(node('p',t('La fila ya tenía un registro de otra revisión.','This row already had a record from a different review.')));
    }else if(stage==='review'){
      h.textContent=t('Confirmar que la fila requiere revisión','Confirm that the row requires review');
      const p=state.providerPreview,dl=node('dl');
      term(dl,t('Clasificación revisada','Reviewed classification'),category(row.status));
      term(dl,t('Generación de origen','Source generation'),p.snapshotGeneration);
      term(dl,t('Versión del punto de control','Checkpoint version'),p.checkpointVersion);
      term(dl,t('Versión del mapeo','Mapping version'),p.mappingVersion);
      section.append(dl,node('p',t('El registro conservará esta clasificación, tu identidad y la fecha de revisión.',
        'The record will retain this classification, your identity and the review date.')),
        cmd(t('Volver a la fila','Back to row'),'edit',actions.edit),
        cmd(t('Confirmar registro','Confirm record'),'confirm',actions.confirm));
    }else{
      section.append(node('p',stage==='unconfirmed'?(note==='changed'?t('La propuesta cambió. Vuelve a abrir la previsualización.','The proposal changed. Reopen the preview.')
        :t('Todavía no hay acuse. Puedes consultar el registro de esta fila.','There is no receipt yet. Check the record for this row.')):
        t('No hay una excepción registrada para esta fila.','No exception has been recorded for this row.')));
      if(view.canWrite&&stage==='receipt')section.append(cmd(t('Revisar registro de excepción','Review exception record'),'review',actions.review));
    }
    if(stage!=='review')section.append(cmd(t('Consultar acuse','Check receipt'),'refresh',actions.refresh));
  }
  section.append(back());root.append(section);return true;
}
