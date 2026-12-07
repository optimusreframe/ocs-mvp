export function renderClaimWizardConversion({state:c,actions,root,node,button,en,finish,close}) {
  if(!c)return false;
  const t=(es,english)=>en?english:es;
  const rowName=n=>t('Fila ','Row ')+n;
  const command=(label,key,fn,focus='cw-result')=>button(label,'cw-'+key,fn,focus);
  const heading=value=>{const h=node('h3',value);h.tabIndex=-1;h.dataset.importReadFocus='cw-result';return h;};
  if(c.pending){
    const section=node('section');section.append(heading(t('Acuse de conversión','Conversion receipt')));
    const v=c.receipt;section.dataset.claimwizardConversionState=v?.state??'pending';
    if(v?.state==='created'){
      const batch=node('p',t('Lote creado','Created batch')+' · '+v.batchId);
      batch.dataset.claimwizardConversionBatch=v.batchId;
      section.append(batch,node('p',t('Filas seleccionadas','Selected rows')+' · '+v.itemCount),
        command(t('Volver a las propuestas','Return to proposals'),'finish',finish,'result'));
    }else if(v?.state==='cancelled'){
      section.append(node('p',t('Intento cancelado.','Attempt cancelled.')),
        command(t('Volver a las propuestas','Return to proposals'),'finish',finish,'result'));
    }else if(c.cancelReview&&v?.state==='unknown'&&c.canWrite){
      section.append(node('p',t('Si todavía no se creó un lote, esta acción impedirá que este intento lo cree.',
        'If a batch has not been created yet, cancellation will prevent this attempt from creating one.')),
        command(t('Mantener el intento','Keep attempt'),'cancel-back',actions.backToReceipt),
        command(t('Confirmar cancelación del intento','Confirm cancellation of attempt'),'cancel-confirm',actions.confirmCancellation));
    }else{
      section.append(node('p',v?t('Todavía no hay acuse para este intento.','There is no receipt for this attempt yet.')
        :t('Hay un intento pendiente de verificar.','An attempt is waiting to be verified.')),
        command(t('Consultar acuse original','Check original receipt'),'recover',actions.recover));
      if(c.canWrite&&v?.state==='unknown')section.append(command(t('Revisar cancelación del intento','Review attempt cancellation'),
        'cancel-review',actions.reviewCancellation));
    }
    root.append(section);return true;
  }
  if(!c.stage)return false;
  const section=node('section'),list=node('ul'),decision=d=>d.clientDecision==='create_new'?t('Crear cliente nuevo','Create new client')
    :t('Cliente existente','Existing client')+' · '+d.client.displayName+' · '+d.client.id+' · '+t('Versión ','Version ')+d.client.version;
  section.dataset.claimwizardConversionState=c.stage;
  if(c.stage==='review'){
    section.append(heading(t('Revisar conversión a lote','Review batch conversion')),
      node('p',t('Propuesta','Proposal')+' · '+c.review.ref.proposalId),
      node('p',t('Filas seleccionadas','Selected rows')+' · '+c.review.rows.length),
      node('p',t('Filas elegibles que quedarán fuera del lote','Eligible rows left out of this batch')+' · '+(c.rows.length-c.review.rows.length)),
      node('p',t('Al confirmar, este será el único lote que podrá crearse a partir de esta propuesta.',
        'Once confirmed, this will be the only batch that can be created from this proposal.')),list);
    for(const row of c.review.rows){
      const candidate=c.rows.find(r=>r.rowNumber===row.rowNumber);
      list.append(node('li',rowName(row.rowNumber)+' · '+candidate.claimNumber+' · '+candidate.proposedClient+' → '+decision(c.choices.get(row.rowNumber))));
    }
    section.append(command(t('Editar selección','Edit selection'),'edit',actions.edit),
      command(t('Confirmar creación del lote','Confirm batch creation'),'confirm',actions.confirm));
  }else{
    section.append(heading(t('Elegir filas para el lote','Choose rows for the batch')),list);
    for(const {rowNumber:n,claimNumber,proposedClient} of c.rows){
      const li=node('li'),choice=c.choices.get(n);
      li.append(node('h4',rowName(n)+' · '+claimNumber),node('p',t('Cliente propuesto','Proposed client')+' · '+proposedClient));
      if(choice)li.append(node('p',decision(choice)));
      li.append(command(t('Crear cliente nuevo','Create new client'),'new-'+n,()=>actions.decide(n,'new'),'cw-new-'+n),
        command(t('Buscar cliente existente','Find existing client'),'match-'+n,()=>actions.decide(n,'match'),'cw-query'));
      if(choice)li.append(command(t('Quitar fila','Remove row'),'remove-'+n,()=>actions.decide(n,'remove'),'cw-new-'+n));
      list.append(li);
    }
    if(c.picker!==null){
      const label=node('label',t('Buscar cliente activo','Search active clients')+' · '+rowName(c.picker)),input=node('input');
      input.type='search';input.maxLength=100;input.autocomplete='off';input.value=c.query;input.dataset.importReadFocus='cw-query';label.append(input);
      const search=command(t('Buscar','Search'),'search',()=>actions.search(input.value),'cw-search');
      input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();search.click();}});
      section.append(label,search);
      if(c.searched&&!c.options.length)section.append(node('p',t('No hay clientes autorizados para esta búsqueda.','No authorized clients match this search.')));
      const results=node('ul');
      for(const option of c.options){
        const li=node('li');li.append(command(option.displayName+' · '+option.id,'client-'+option.id,()=>actions.match(option),'cw-match-'+c.picker));results.append(li);
      }
      section.append(results);
      if(c.cursor)section.append(command(t('Más clientes','More clients'),'more',()=>actions.search(c.query,true),'cw-more'));
      section.append(command(t('Cancelar búsqueda','Cancel search'),'cancel-search',()=>actions.decide(c.picker,'remove'),'cw-match-'+c.picker));
    }
    const review=command(t('Revisar filas seleccionadas','Review selected rows'),'review',actions.prepare);
    review.disabled=!c.choices.size||c.picker!==null;section.append(review);
  }
  section.append(command(t('Volver a las propuestas','Back to proposals'),'close',close,'result'));
  root.append(section);return true;
}
