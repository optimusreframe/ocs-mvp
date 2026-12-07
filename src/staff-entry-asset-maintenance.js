import {clientAssetFields} from './staff-client-asset-sdk.js';
import {clientAssetDigest} from './staff-client-asset-journal.js';

const editable={property:['addressLine1','city','region','postalCode'],policy:['effectiveDate','expirationDate']};
const changed=()=>Object.assign(Error('Asset version changed.'),{status:412});
const denied=()=>Object.assign(Error('Asset unavailable.'),{status:403});
export function openStaffAssetMaintenance({entity,id,row,marker,run,el,t,button,parentRead,journal,authz,back,openPolicy}){
  const targetId=row.id,propertyMode=entity==='property',fields=editable[entity];
  const type=propertyMode?t('Propiedad','Property'):t('Póliza','Policy'),version=t('Versión','Version');
  const labels={addressLine1:t('Dirección','Street address'),city:t('Ciudad','City'),region:t('Región','Region'),postalCode:t('Código postal','ZIP code'),
    effectiveDate:t('Inicio de vigencia','Effective date'),expirationDate:t('Vencimiento','Expiration date'),status:t('Estado','Status'),
    propertyId:t('Propiedad','Property'),carrierName:t('Aseguradora registrada','Recorded carrier'),carrierId:t('Referencia de aseguradora','Carrier reference'),carrierVersion:t('Versión de aseguradora','Carrier version')};
  const status=s=>s==='active'?t('Activo','Active'):t('Archivado','Archived');
  const display=(k,v)=>k==='status'?status(v):v??t('Sin fecha','No date');
  const historyPath=[null],policiesPath=[null];let policyStatus='active',notice='';
  const canWrite=c=>c.capabilities.includes('clients.write');
  const pending=()=>{const m=journal.read().marker;return m?.entity===entity&&m.kind==='update'&&m.targetId===targetId?m:null;};
  const same=(a,b)=>a.parent.version===b.parent.version&&a.property.id===b.property.id&&a.property.version===b.property.version&&a.record.version===b.record.version;
  async function read(api,assets,guard){
    const record=await assets.read(id,entity,targetId);guard();
    if(record.id!==targetId||record.clientId!==id||!propertyMode&&row.propertyId&&row.propertyId!==record.propertyId)throw denied();
    const property=propertyMode?record:await assets.read(id,'property',record.propertyId);guard();
    if(property.clientId!==id||!propertyMode&&property.id!==record.propertyId)throw denied();
    const binding=propertyMode?null:await assets.carrierLink(id,targetId);guard();
    if(binding&&(binding.clientId!==id||binding.policyId!==targetId||binding.policyVersion!==record.version||binding.carrierName!==record.carrierName))throw changed();
    const parent=await parentRead(api,id,guard);
    const verified=await assets.read(id,entity,targetId);guard();
    if(verified.id!==targetId||verified.clientId!==id||!propertyMode&&verified.propertyId!==property.id)throw denied();
    if(verified.version!==record.version)throw changed();
    return {record:verified,property,parent,binding};
  }
  function action(mode='detail',prior=null,changes=null,original=null){
    return run('asset',async(api,{caps},guard)=>{
      const assets=api.clientAssets();
      const writing=['edit','review','confirm','intent','fence'].includes(mode);
      if(writing&&!canWrite(caps)||mode==='history'&&!caps.capabilities.includes('activity.read'))throw denied();
      const extras={};
      if(mode==='history'){
        const page=await assets.history(id,entity,targetId,{limit:25,cursor:historyPath.at(-1)});guard();
        if(page.clientId!==id||page.entity!==entity||page.assetId!==targetId||page.nextCursor&&historyPath.includes(page.nextCursor))throw changed();
        extras.history=page;
      }
      if(mode==='policies'){
        const page=await api.readPolicies(id,policiesPath.at(-1),{status:policyStatus,propertyId:targetId,limit:25});guard();
        if(page.items.some(p=>p.clientId!==id||p.propertyId!==targetId||p.status!==policyStatus)||page.nextCursor&&policiesPath.includes(page.nextCursor))throw changed();
        extras.policies=page;
      }
      if(mode==='intent'||mode==='fence'){
        if(!original||!journal.matches(original)||original.targetId!==targetId||original.kind!=='update'||original.entity!==entity)throw changed();
        const outcome=await assets.intent(id,entity,'update',targetId,original.expectedVersion,original.key,mode==='fence'?'fence':'read');guard();
        if(!journal.matches(original))throw changed();
        extras.outcome=outcome;extras.marker=original;
      }
      const data=await read(api,assets,guard);
      if(prior&&!same(prior,data))throw changed();
      if(extras.outcome?.state==='committed'&&(extras.outcome.recordId!==targetId||data.record.version<=original.expectedVersion))throw changed();
      if(mode==='review'||mode==='confirm'){
        changes=clientAssetFields(entity,'update',changes);
        if(Object.entries(changes).every(([k,v])=>data.record[k]===v))throw changed();
      }
      if(mode!=='confirm')return {...data,...extras};
      const digest=await clientAssetDigest(entity,'update',id,targetId,data.record.version,changes);guard();
      const latest=await authz(api);guard();if(!canWrite(latest.caps))throw denied();
      const m=journal.retain({entity,kind:'update',targetId,expectedVersion:data.record.version,key:crypto.randomUUID(),digest});
      let ack;
      try{ack=await assets.write(id,entity,'update',targetId,data.record.version,changes,m.key);}
      catch(e){guard();if([409,412].includes(e.status)&&journal.matches(m))journal.retire(m);throw e;}
      guard();
      const compareFields=[...fields,'status',...(propertyMode?[]:['propertyId','carrierName'])];
      if(ack.id!==targetId||ack.clientId!==id||ack.version!==m.expectedVersion+1||
        compareFields.some(k=>ack[k]!== (Object.hasOwn(changes,k)?changes[k]:data.record[k])))throw Error('Asset confirmation mismatch.');
      const fresh=await read(api,assets,guard);
      if(fresh.record.version<ack.version||fresh.record.version===ack.version&&(compareFields.some(k=>fresh.record[k]!==ack[k])||
        !propertyMode&&['carrierId','carrierVersion','carrierName'].some(k=>fresh.binding[k]!==data.binding[k])))throw changed();
      return {...fresh,marker:m,outcome:{state:'committed',recordId:targetId}};
    },(where,data,{caps})=>{
      if(data.outcome&&['committed','cancelled'].includes(data.outcome.state)){
        if(!journal.matches(data.marker)){void back();return;}
        journal.retire(data.marker);
        notice=data.outcome.state==='committed'?t('Actualización confirmada','Update confirmed')+' · '+version+' '+(data.marker.expectedVersion+1):
          t('Envío pendiente bloqueado.','Pending submission blocked.');
      }
      const section=el('section');section.dataset.staffAssetDetail=targetId;where.append(section);
      const h=el('h3',propertyMode?data.record.addressLine1:data.record.carrierName);h.tabIndex=-1;section.append(h);
      const identity=el('p',type+' · '+targetId+' · '+version+' '+data.record.version+' · '+status(data.record.status));identity.id='asset-'+targetId;section.append(identity);
      if(!propertyMode){
        section.append(el('p',data.property.addressLine1+' · '+data.property.id));
        if(data.binding.carrierId)section.append(el('p',data.binding.carrierName+' · '+data.binding.carrierId+' · '+version+' '+data.binding.carrierVersion));
      }
      if(notice){const n=el('p',notice);n.setAttribute('role','status');section.append(n);}
      const dl=el('dl');for(const k of fields)dl.append(el('dt',labels[k]),el('dd',display(k,data.record[k])));section.append(dl);
      const add=(label,key,fn,value='')=>{const btn=button(label,key,fn,value);section.append(btn);return btn;};
      if(mode==='edit'){
        const form=el('form'),inputs={};section.append(form);
        for(const k of fields){
          const label=el('label',labels[k]),input=el('input');input.name=k;input.type=propertyMode?'text':'date';
          input.required=k!=='expirationDate';if(propertyMode)input.maxLength={addressLine1:200,city:100,region:2,postalCode:16}[k];
          input.value=data.record[k]??'';inputs[k]=input;label.append(input);form.append(label);
        }
        const review=el('button',t('Revisar cambios','Review changes'));review.type='submit';review.dataset.staffAssetReview='';form.append(review);
        const error=el('p');error.setAttribute('role','status');form.append(error);
        form.addEventListener('submit',event=>{event.preventDefault();if(!form.isConnected||!section.contains(form))return;
          for(const input of Object.values(inputs)){input.removeAttribute?.('aria-invalid');input.removeAttribute?.('aria-describedby');}
          const delta={};for(const k of fields){let v=inputs[k].value.trim();if(k==='region')v=v.toUpperCase();if(k==='expirationDate'&&!v)v=null;if(v!==data.record[k])delta[k]=v;}
          if(!Object.keys(delta).length){error.textContent=t('No hay cambios para revisar.','There are no changes to review.');return;}
          if(!propertyMode&&inputs.expirationDate.value&&inputs.expirationDate.value<inputs.effectiveDate.value){
            const invalid=Object.hasOwn(delta,'expirationDate')?inputs.expirationDate:inputs.effectiveDate;
            error.textContent=t('El vencimiento debe ser igual o posterior al inicio de vigencia.','Expiration must be on or after the effective date.');
            error.id='asset-date-error-'+targetId;invalid.setAttribute('aria-invalid','true');invalid.setAttribute('aria-describedby',error.id);invalid.focus();return;
          }
          try{clientAssetFields(entity,'update',delta);}catch{error.textContent=t('Revisa los valores introducidos.','Check the entered values.');return;}
          void action('review',data,delta);
        });inputs[fields[0]].focus();
      }else if(mode==='review'){
        const diff=el('dl');diff.id='asset-changes-'+targetId;for(const [k,v] of Object.entries(changes))diff.append(el('dt',labels[k]),el('dd',display(k,data.record[k])+' → '+display(k,v)));section.append(diff);
        const descriptions=[identity.id,diff.id];
        if(propertyMode&&(changes.status||changes.postalCode)){
          const impact=el('p',t('Portal comprueba el ZIP y las propiedades activas al identificar al titular. Este cambio puede modificar qué datos permiten su identificación.','Portal checks ZIP codes and active properties when identifying a policyholder. This change can affect which details establish identity.'));
          impact.id='asset-portal-impact-'+targetId;section.append(impact);descriptions.push(impact.id);
        }
        const confirm=add(t('Confirmar cambio','Confirm change'),'staffAssetConfirm',()=>action('confirm',data,changes));confirm.setAttribute('aria-describedby',descriptions.join(' '));confirm.focus();
      }else if(data.history){
        const rows=el('ul');for(const entry of data.history.items){
          const li=el('li');li.append(el('p',entry.eventType+' · '+entry.result),el('time',entry.occurredAt),el('p',entry.changedFields.map(k=>labels[k]??k).join(' · ')));rows.append(li);
        }section.append(rows);if(!data.history.items.length)section.append(el('p',t('Sin cambios registrados.','No recorded changes.')));
        if(historyPath.length>1)add(t('Página anterior','Previous page'),'staffAssetHistoryPrevious',()=>{historyPath.pop();return action('history');});
        if(data.history.nextCursor)add(t('Página siguiente','Next page'),'staffAssetHistoryNext',()=>{historyPath.push(data.history.nextCursor);return action('history');});
        h.focus();
      }else if(data.policies){
        const select=el('select'),label=el('label',labels.status);select.dataset.staffAssetPolicyStatus='';
        for(const value of ['active','archived']){const option=el('option',status(value));option.value=value;select.append(option);}
        select.value=policyStatus;label.append(select);section.append(label);select.addEventListener('change',()=>{if(!section.isConnected||!['active','archived'].includes(select.value))return;policyStatus=select.value;policiesPath.splice(1);void action('policies');});
        for(const p of data.policies.items)add(p.carrierName+' · '+p.id,'staffAssetPolicy',()=>openPolicy(p,()=>action('policies')),p.id);
        if(!data.policies.items.length)section.append(el('p',t('No hay pólizas para esta selección.','No policies match this selection.')));
        if(policiesPath.length>1)add(t('Página anterior','Previous page'),'staffAssetPolicyPrevious',()=>{policiesPath.pop();return action('policies');});
        if(data.policies.nextCursor)add(t('Página siguiente','Next page'),'staffAssetPolicyNext',()=>{policiesPath.push(data.policies.nextCursor);return action('policies');});
        h.focus();
      }else if(['unknown','legacy'].includes(data.outcome?.state)){
        section.append(el('p',data.outcome.state==='legacy'?t('El intento histórico requiere la solicitud original.','The historical attempt requires the original request.'):t('El envío sigue sin confirmación.','The submission is still unconfirmed.')));
        if(data.outcome.state==='unknown'){const fence=add(t('Bloquear envío pendiente','Block pending submission'),'staffAssetFence',()=>{
          fence.remove();add(t('Confirmar bloqueo','Confirm blocking submission'),'staffAssetConfirmFence',()=>action('fence',null,null,data.marker)).focus();});}
        h.focus();
      }else{
        const local=journal.read();
        if(canWrite(caps)&&pending())add(t('Consultar actualización pendiente','Check pending update'),'staffAssetRecover',()=>action('intent',null,null,pending()));
        else if(canWrite(caps)&&!local.marker&&!local.error){
          add(t('Corregir datos','Edit details'),'staffAssetEdit',()=>action('edit',data));
          add(data.record.status==='active'?t('Archivar','Archive'):t('Reactivar','Reactivate'),'staffAssetStatus',()=>action('review',data,{status:data.record.status==='active'?'archived':'active'}));
        }
        if(caps.capabilities.includes('activity.read'))add(t('Ver historial','View history'),'staffAssetHistory',()=>{historyPath.splice(1);return action('history');});
        if(propertyMode)add(t('Ver pólizas de la propiedad','View property policies'),'staffAssetPolicies',()=>{policiesPath.splice(1);policyStatus='active';return action('policies');});
        h.focus();
      }
      if(['history','policies','review','edit'].includes(mode))add(t('Volver al registro','Back to record'),'staffAssetRecord',()=>action());
      add(t('Volver al listado','Back to list'),'staffAssetBack',()=>back());
    },null,()=>mode==='detail'?back():action(),async e=>{
      if([403,404].includes(e.status)){if(mode==='detail')void back();else void action();return true;}
      const note=e.status===409?t('Una dependencia o una operación vigente impide el cambio. Consulta el registro.','A dependency or pending operation prevents this change. Read the record again.'):
        e.status===412?t('El registro cambió. Consulta su versión y prepara una revisión nueva.','The record changed. Read its current version and prepare a new review.'):
        t('No se pudo verificar el resultado. Consulta el registro de nuevo.','The result could not be verified. Read the record again.');
      void back(note);return true;
    });
  }
  return marker?action('intent',null,null,marker):action();
}
