import {clientMortgageFields,mortgageLoanStates,mortgageEscrowStates} from './staff-client-mortgage-sdk.js';
import {clientAssetDigest} from './staff-client-asset-journal.js';

export function mortgageLabel(value,t){
  return ({active:t('Activo','Active'),archived:t('Archivado','Archived'),paid_off:t('Pagado','Paid off'),
    unknown:t('Sin confirmar','Unconfirmed'),escrowed:t('Incluido','Included'),not_escrowed:t('No incluido','Not included')})[value]??value;
}

export function openStaffMortgageDetail({id,row,recover,notice,run,el,t,button,canRead,parentRead,journal,authz,back}){
  const changed=()=>Object.assign(Error(),{status:412});
  const denied=()=>Object.assign(Error(),{status:403});
  const saved=t('Corrección hipotecaria confirmada.','Mortgage correction confirmed.');
  const archived=t('Hipoteca archivada.','Mortgage archived.');
  const restored=t('Hipoteca reactivada.','Mortgage reactivated.');
  const changedText=t('El registro cambió. Revisa su versión actual antes de confirmar.','The record changed. Review its current version before confirming.');
  const keys=['loanStatus','escrowStatus','lastVerifiedOn'];
  const labels={loanStatus:t('Estado del préstamo','Loan status'),escrowStatus:t('Escrow','Escrow'),lastVerifiedOn:t('Última verificación','Last verified')};
  const format=(key,v)=>key==='lastVerifiedOn'?v||t('Sin fecha','No date'):mortgageLabel(v,t);
  const canWrite=caps=>canRead(caps)&&caps.capabilities.includes('clients.write');
  const sameRecord=(a,b)=>a.id===b.id&&a.propertyId===b.propertyId&&a.version===b.version&&a.status===b.status&&a.lenderName===b.lenderName&&keys.every(k=>a[k]===b[k]);
  const addBack=where=>where.append(button(t('Volver a hipotecas','Back to mortgages'),'staffMortgageBack',()=>back()));
  const pending=()=>{const m=journal.read().marker;return m?.entity==='mortgage'&&m.kind===(row.id===null?'create':'update')&&m.targetId===row.id&&m.propertyId===row.propertyId?m:null;};
  function action(mode='detail',previous=null,fields=null,expectedMarker=null){
    return run('mortgage',async(api,{caps},guard)=>{
      if(!canRead(caps)||mode!=='detail'&&!canWrite(caps))throw denied();
      const parent=await parentRead(api,id,guard);
      const property=await api.clientAssets().read(id,'property',row.propertyId);guard();
      if(property.id!==row.propertyId||property.clientId!==id)throw denied();
      const mortgages=api.clientMortgages(),current=()=>{try{guard();return true;}catch{return false;}};
      async function proveParents(result){
        const freshProperty=await api.clientAssets().read(id,'property',property.id);guard();
        const freshParent=await parentRead(api,id,guard);
        if(freshParent.version!==parent.version||freshProperty.clientId!==id||freshProperty.id!==property.id||freshProperty.version!==property.version)throw changed();
        return result;
      }
      if(mode==='intent'||mode==='fence'){
        const m=pending();
        if(!m||expectedMarker&&!journal.matches(expectedMarker))throw changed();
        const outcome=await mortgages.intent(id,property.id,m.kind,m.targetId,m.expectedVersion,m.key,mode==='intent'?'read':'fence',()=>current()&&journal.matches(m));guard();
        if(!journal.matches(m))throw changed();
        let record=null;
        if(outcome.state==='committed'){
          record=await mortgages.read(id,property.id,outcome.recordId,current);guard();
          if(record.id!==outcome.recordId||record.propertyId!==property.id||m.kind==='update'&&record.id!==m.targetId)throw denied();
        }
        return proveParents({parent,property,record,outcome,marker:m});
      }
      const record=await mortgages.read(id,property.id,row.id,current);guard();
      if(record.id!==row.id||record.propertyId!==property.id)throw denied();
      if(previous&&(!sameRecord(previous.record,record)||previous.property.version!==property.version||previous.parent.version!==parent.version))throw changed();
      if(!previous&&mode==='detail'&&row.status&&row.status!==record.status)throw changed();
      const data={parent,property,record};
      if(mode==='review')clientMortgageFields('update',{lenderName:record.lenderName,status:record.status,...fields});
      if(mode!=='confirm')return proveParents(data);
      const body=clientMortgageFields('update',{lenderName:record.lenderName,status:record.status,...fields});
      const digest=await clientAssetDigest('mortgage','update',id,row.id,record.version,body,property.id);guard();
      const latest=await authz(api);guard();if(!canWrite(latest.caps))throw denied();
      const marker=journal.retain({entity:'mortgage',kind:'update',targetId:row.id,propertyId:property.id,
        expectedVersion:record.version,key:crypto.randomUUID(),digest});
      let updated;
      try{updated=await mortgages.write(id,property.id,'update',row.id,record.version,body,marker.key,()=>current()&&journal.matches(marker));}
      catch(e){if(current()&&e.status===412&&journal.matches(marker))journal.retire(marker);throw e;}
      guard();
      if(updated.id!==row.id||updated.propertyId!==property.id||updated.version!==record.version+1||
        Object.keys(body).some(key=>body[key]!==updated[key]))throw Error('Mortgage confirmation mismatch.');
      const fresh=await mortgages.read(id,property.id,row.id,current);guard();
      if(!sameRecord(updated,fresh))throw changed();
      return proveParents({...data,record:fresh,marker});
    },(where,data,{caps})=>{
      const {record,property}=data;
      if(mode==='confirm'){
        if(!journal.matches(data.marker)){void back();return;}
        journal.retire(data.marker);
        const changedStatus=previous?.record?.status!==record.status;
        void back(changedStatus?(record.status==='archived'?archived:restored):saved,record);return;
      }
      if(data.outcome&&['committed','cancelled'].includes(data.outcome.state)){
        if(!journal.matches(data.marker)||data.outcome.state==='committed'&&data.marker.kind==='update'&&record.version<=data.marker.expectedVersion){void back();return;}
        journal.retire(data.marker);void back(data.outcome.state==='committed'?(data.marker.kind==='create'?t('Alta hipotecaria confirmada.','Mortgage creation confirmed.'):saved):t('Envío pendiente bloqueado.','Pending submission blocked.'),record);return;
      }
      if(data.outcome){
        const section=el('section'),heading=el('h3',t('Resultado del envío hipotecario','Mortgage submission result'));heading.tabIndex=-1;
        section.append(heading);where.append(section);
        const text=data.outcome.state==='unknown'?t('Aún no se ha confirmado este envío.','This submission has not been confirmed yet.'):
          t('En la pestaña original de Cliente360, abre este cliente y busca «Resultado pendiente de registro relacionado». Si conserva la solicitud, ofrece «Reintentar la misma escritura revisada».','In the original Client360 tab, open this client and find “Pending related record result”. If it still has the original request, it offers “Retry the same reviewed write”.');
        const note=el('p',text);note.setAttribute('role','status');section.append(note);
        if(data.outcome.state==='unknown'){
          const fence=button(t('Bloquear envío pendiente','Block pending submission'),'staffMortgageFence',()=>{
            const confirm=button(t('Confirmar bloqueo','Confirm blocking submission'),'staffMortgageConfirmFence',()=>action('fence',null,null,data.marker));
            fence.remove();section.append(confirm);confirm.focus();
          });section.append(fence);
        }
        heading.focus();addBack(section);return;
      }
      const section=el('section');section.dataset.staffMortgageDetail=record.id;where.append(section);
      if(notice){const message=el('p',notice);message.setAttribute('role','status');section.append(message);}
      const heading=el('h3',record.lenderName);heading.tabIndex=-1;
      const identity=el('p',property.addressLine1+' · '+property.id+' · '+record.id);
      identity.id='staff-mortgage-identity-'+record.id;
      section.append(heading,identity,el('p',mortgageLabel(record.status,t)+' · '+t('Versión ','Version ')+record.version));
      const values=el('dl');
      for(const k of keys){values.append(el('dt',labels[k]),el('dd',format(k,record[k])));}
      section.append(values);
      if(mode==='editor'){
        const form=el('form'),inputs={};
        for(const k of keys){
          const label=el('label',labels[k]),input=el(k==='lastVerifiedOn'?'input':'select');
          if(k==='lastVerifiedOn')input.type='date';
          else for(const v of k==='loanStatus'?mortgageLoanStates:mortgageEscrowStates){const opt=el('option',format(k,v));opt.value=v;input.append(opt);}
          input.name=k;input.value=record[k]??'';inputs[k]=input;label.append(input);form.append(label);
        }
        const review=el('button',t('Revisar corrección','Review correction'));review.type='submit';review.dataset.staffMortgageReview='';form.append(review);section.append(form);
        form.addEventListener('submit',event=>{event.preventDefault();if(!where.contains(form)||!form.isConnected)return;
          const next=Object.fromEntries(keys.map(k=>[k,inputs[k].value||null]));void action('review',data,next);
        });inputs.loanStatus.focus();
      }else if(mode==='review'){
        const effectiveStatus=fields.status??record.status;
        const changedStatus=effectiveStatus!==record.status;
        const dl=el('dl');
        for(const k of keys)dl.append(el('dt',labels[k]),el('dd',format(k,record[k])+' → '+format(k,fields[k])));
        if(changedStatus)dl.append(el('dt',t('Estado','Status')),
          el('dd',mortgageLabel(record.status,t)+' → '+mortgageLabel(effectiveStatus,t)));
        section.append(dl);
        const confirmLabel=changedStatus?(effectiveStatus==='archived'?t('Confirmar archivo','Confirm archive'):t('Confirmar reactivación','Confirm reactivation')):t('Confirmar corrección','Confirm correction');
        const confirm=button(confirmLabel,'staffMortgageConfirm',()=>action('confirm',data,fields));
        confirm.setAttribute('aria-describedby',identity.id);
        confirm.disabled=keys.every(k=>record[k]===fields[k])&&!changedStatus;section.append(confirm);confirm.focus();
      }else{
        const state=journal.read();
        if(canWrite(caps)&&pending())section.append(button(t('Comprobar corrección pendiente','Check pending correction'),'staffMortgageRecover',()=>action('intent')));
        else if(canWrite(caps)&&!state.marker&&!state.error){
          section.append(button(t('Corregir hipoteca','Edit mortgage'),'staffMortgageEdit',()=>action('editor',data)));
          if(record.status==='active')section.append(button(t('Archivar hipoteca','Archive mortgage'),'staffMortgageArchive',()=>action('review',data,{lenderName:record.lenderName,
            loanStatus:record.loanStatus,escrowStatus:record.escrowStatus,lastVerifiedOn:record.lastVerifiedOn,status:'archived'})));
          else if(property.status==='active')section.append(button(t('Reactivar hipoteca','Reactivate mortgage'),'staffMortgageReactivate',()=>action('review',data,{lenderName:record.lenderName,
            loanStatus:record.loanStatus,escrowStatus:record.escrowStatus,lastVerifiedOn:record.lastVerifiedOn,status:'active'})));
        }
        heading.focus();
      }
      addBack(section);
    },null,()=>back(),async e=>{
      if([403,404].includes(e.status)){void back();return true;}
      const notice=e.status===412||e.status===409?changedText:pending()?t('Comprueba la confirmación pendiente antes de volver a corregir.','Check the pending confirmation before editing again.'):
        t('No se pudo consultar la hipoteca.','The mortgage could not be read.');
      void back(notice);return true;
    });
  }
  return action(recover?'intent':'detail',null,null,recover?pending():null);
}
