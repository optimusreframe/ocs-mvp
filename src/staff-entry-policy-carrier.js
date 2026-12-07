import {clientAssetDigest} from './staff-client-asset-journal.js';

export function openStaffPolicyCarrier({id,row,marker,run,el,t,button,parentRead,journal,authz,back,onMaintain}){
  const policyId=row.id,canWrite=caps=>caps.capabilities.includes('clients.write');
  const changed=()=>Object.assign(Error(),{status:412}),denied=()=>Object.assign(Error(),{status:403});
  const conflict=t('La póliza o la aseguradora cambió. Vuelve a abrir la póliza y revisa la selección.','The policy or carrier changed. Reopen the policy and review the selection.');
  const confirmSaved=t('Aseguradora de la póliza actualizada.','Policy carrier updated.');
  const path=[null],pages=new Map();let selected=null,savedMessage='';
  const stateName=value=>value==='active'?t('Activa','Active'):t('Archivada','Archived');
  const versionLabel=t('Versión','Version');
  const canChange=(data,caps)=>canWrite(caps)&&data.policy.status==='active'&&!journal.read().marker&&!journal.read().error;
  const compare=(a,b)=>a.parent.version===b.parent.version&&a.property.id===b.property.id&&a.property.version===b.property.version&&
    a.policy.version===b.policy.version&&a.policy.status===b.policy.status&&a.policy.carrierName===b.policy.carrierName&&
    a.link.carrierId===b.link.carrierId&&a.link.carrierVersion===b.link.carrierVersion;
  const exactCarrier=(a,b)=>a.id===b.id&&a.version===b.version&&a.displayName===b.displayName&&a.referenceCode===b.referenceCode&&b.status==='active';
  function carrierRef(c){return [c.displayName,c.referenceCode,c.id,versionLabel+' '+c.version].filter(Boolean).join(' · ');}
  async function load(api,assets,guard){
    // Read the link first. Its held response can only be shown after proving
    // the exact policy and both current parents within the selected membership.
    const link=await assets.carrierLink(id,policyId);guard();
    const policy=await assets.read(id,'policy',policyId);guard();
    if(policy.id!==policyId||policy.clientId!==id||row.propertyId&&policy.propertyId!==row.propertyId)throw denied();
    if(link.clientId!==id||link.policyId!==policyId||link.policyVersion!==policy.version||link.carrierName!==policy.carrierName)throw changed();
    const property=await assets.read(id,'property',policy.propertyId);guard();
    if(property.id!==policy.propertyId||property.clientId!==id)throw denied();
    const parent=await parentRead(api,id,guard);
    return {parent,property,policy,link};
  }
  function open(mode='detail',prior=null,original=null){
    return run('policy',async(api,{caps},guard)=>{
      if(mode!=='detail'&&!canWrite(caps))throw denied();
      const assets=api.clientAssets();
      if(mode==='intent'||mode==='fence'){
        if(!original||!journal.matches(original)||original.entity!=='policy'||original.kind!=='update'||original.targetId!==policyId)throw changed();
        if(mode==='fence'&&(!prior||!compare(prior,await load(api,assets,guard))))throw changed();
        const outcome=await assets.intent(id,'policy','update',policyId,original.expectedVersion,original.key,mode==='intent'?'read':'fence');guard();
        if(!journal.matches(original))throw changed();
        const fresh=await load(api,assets,guard);
        if(outcome.state==='committed'&&(outcome.recordId!==policyId||fresh.policy.version<=original.expectedVersion))throw changed();
        return {...fresh,outcome,original};
      }
      if(mode==='detail')return load(api,assets,guard);
      if(!prior||!canChange(prior,caps))throw denied();
      const catalog=api.carriers();
      if(mode==='choose'){
        const cursor=path.at(-1),page=await catalog.list({status:'active',limit:25,cursor});guard();
        const otherIds=new Set([...pages.entries()].filter(([key])=>key!==cursor).flatMap(([,ids])=>ids));
        if(page.items.some(c=>c.status!=='active'||otherIds.has(c.id))||page.nextCursor&&path.includes(page.nextCursor))throw changed();
        const fresh=await load(api,assets,guard);if(!compare(prior,fresh))throw changed();
        pages.set(cursor,page.items.map(c=>c.id));return {...fresh,page};
      }
      if(!selected)throw changed();
      const candidate=await catalog.read(selected.id);guard();
      if(!exactCarrier(selected,candidate)||candidate.id===prior.link.carrierId&&candidate.version===prior.link.carrierVersion)throw changed();
      const fresh=await load(api,assets,guard);if(!compare(prior,fresh))throw changed();
      if(mode==='review')return {...fresh,candidate};
      const fields={carrierId:candidate.id,carrierVersion:candidate.version,carrierName:candidate.displayName};
      const digest=await clientAssetDigest('policy','update',id,policyId,fresh.policy.version,fields);guard();
      const now=await authz(api);guard();if(!canChange(fresh,now.caps))throw denied();
      const m=journal.retain({entity:'policy',kind:'update',targetId:policyId,expectedVersion:fresh.policy.version,key:crypto.randomUUID(),digest});
      let result;
      try{result=await assets.write(id,'policy','update',policyId,fresh.policy.version,fields,m.key);}
      catch(e){if([409,412].includes(e.status)&&journal.matches(m))journal.retire(m);throw e;}
      guard();
      if(result.id!==policyId||result.clientId!==id||result.propertyId!==fresh.property.id||result.version!==fresh.policy.version+1||
        result.carrierName!==candidate.displayName||['effectiveDate','expirationDate','status'].some(k=>result[k]!==fresh.policy[k]))throw Error('Policy receipt mismatch.');
      const updated=await load(api,assets,guard);
      if(updated.policy.version!==result.version||updated.link.carrierId!==candidate.id||updated.link.carrierVersion!==candidate.version)throw changed();
      return {...updated,committed:m};
    },(where,data,{caps})=>{
      if(data.committed){journal.retire(data.committed);void back(confirmSaved);return;}
      if(data.outcome&&['cancelled','committed'].includes(data.outcome.state)){
        journal.retire(data.original);
        if(data.outcome.state==='cancelled'){void back(t('Envío pendiente bloqueado.','Pending submission blocked.'));return;}
        savedMessage=t('Actualización de póliza confirmada','Policy update confirmed')+' · '+versionLabel+' '+(data.original.expectedVersion+1);
        // The original journal does not identify which policy fields changed.
      }
      const {policy,property,link}=data;
      const section=el('section');section.dataset.staffPolicyCarrierDetail=policyId;where.append(section);
      if(savedMessage){const note=el('p',savedMessage);note.setAttribute('role','status');section.append(note);}
      const heading=el('h3',t('Póliza','Policy')+' · '+policy.id);heading.tabIndex=-1;section.append(heading);
      const target=el('p',property.addressLine1+' · '+property.id+' · '+policy.id+' · '+versionLabel+' '+policy.version);target.id='staff-policy-target-'+policyId;
      section.append(target,el('p',stateName(policy.status)+' · '+[policy.effectiveDate,policy.expirationDate].filter(Boolean).join(' – ')));
      section.append(el('p',t('Aseguradora registrada','Recorded carrier')+' · '+link.carrierName));
      if(link.carrierId){
        section.append(el('p',link.carrierId+' · '+t('Versión vinculada','Linked version')+' '+link.carrierVersion),
          el('p',t('Catálogo actual','Current catalog')+' · '+stateName(link.currentCarrierStatus)+' · '+versionLabel+' '+link.currentCarrierVersion));
      }else section.append(el('p',t('Sin vínculo de catálogo','No catalog link')));
      function btn(label,key,fn,value=''){const n=button(label,key,fn,value);section.append(n);return n;}
      if(data.page){
        const options=el('div');options.setAttribute('role','group');options.setAttribute('aria-label',t('Aseguradoras activas','Active carriers'));section.append(options);
        const notice=el('p');notice.setAttribute('role','status');section.append(notice);
        const buttons=[];
        const review=button(t('Revisar selección','Review selection'),'staffPolicyCarrierReview',()=>open('review',data));
        function showSelection(){
          notice.textContent=selected?t('Selección','Selection')+' · '+carrierRef(selected):'';
          review.disabled=!selected||selected.id===link.carrierId&&selected.version===link.carrierVersion;
          buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.staffPolicyCarrierOption===selected?.id)));
        }
        for(const c of data.page.items){
          const b=button(carrierRef(c),'staffPolicyCarrierOption',()=>{selected=c;showSelection();},c.id);options.append(b);buttons.push(b);
        }
        if(!buttons.length)section.append(el('p',t('No hay aseguradoras activas.','No active carriers.')));
        if(path.length>1)btn(t('Página anterior','Previous page'),'staffPolicyCarrierPrevious',()=>{path.pop();return open('choose',data);});
        if(data.page.nextCursor)btn(t('Página siguiente','Next page'),'staffPolicyCarrierNext',()=>{path.push(data.page.nextCursor);return open('choose',data);});
        section.append(review);showSelection();(buttons[0]||heading).focus();
      }else if(data.candidate){
        const choice=el('p',t('Nueva aseguradora','New carrier')+' · '+carrierRef(data.candidate));choice.id='staff-carrier-choice-'+policyId;section.append(choice);
        const confirm=btn(t('Confirmar vínculo','Confirm carrier link'),'staffPolicyCarrierConfirm',()=>open('confirm',data));
        confirm.setAttribute('aria-describedby',target.id+' '+choice.id);confirm.focus();
      }else if(data.outcome&&['unknown','legacy'].includes(data.outcome.state)){
        section.append(el('p',data.outcome.state==='unknown'?t('Envío pendiente de confirmación.','Submission awaiting confirmation.'):
          t('El intento histórico requiere la solicitud original.','This historical attempt requires its original request.')));
        if(data.outcome.state==='unknown')btn(t('Bloquear envío pendiente','Block pending submission'),'staffPolicyCarrierFence',()=>{
          const f=btn(t('Confirmar bloqueo','Confirm blocking submission'),'staffPolicyCarrierConfirmFence',()=>open('fence',data,data.original));f.focus();
          section.querySelector('[data-staff-policy-carrier-fence]')?.remove();
        });
        heading.focus();
      }else{
        if(onMaintain)btn(t('Datos e historial de póliza','Policy details and history'),'staffPolicyMaintenance',onMaintain);
        const m=journal.read().marker;
        if(canWrite(caps)&&m?.entity==='policy'&&m.kind==='update'&&m.targetId===policyId)btn(t('Comprobar actualización de póliza','Check policy update'),'staffPolicyCarrierRecover',()=>open('intent',null,m));
        else if(canChange(data,caps))btn(t('Elegir aseguradora','Choose carrier'),'staffPolicyCarrierEdit',()=>{selected=null;path.splice(1);pages.clear();return open('choose',data);});
        heading.focus();
      }
      btn(t('Volver a pólizas','Back to policies'),'staffPolicyCarrierBack',()=>back());
    },null,()=>back(),async e=>{
      const msg=[409,412].includes(e.status)?conflict:[403,404].includes(e.status)?'':t('No se pudo verificar el resultado. Vuelve a consultar la póliza.','The result could not be verified. Read the policy again.');
      void back(msg);return true;
    });
  }
  return marker?open('intent',null,marker):open();
}
