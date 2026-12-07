import {createClaimUpdateRecovery} from './staff-entry-claim-update-recovery.js';
import {createClaimUpdateFlow} from './claim-update-flow.js';
import {createClaimCommandJournal} from './claim-command-journal.js';
import {prepareClaimUpdate} from './claim-update-journal.js';

const changed=()=>Object.assign(Error('Policy selection changed'),{status:412});
const denied=()=>Object.assign(Error('Policy access changed'),{status:403});
const sameLink=(a,b)=>['id','clientId','propertyId','policyId','version'].every(k=>a[k]===b[k]);
const samePolicy=(a,b)=>a===b||a&&b&&['id','clientId','propertyId','version','status','carrierName','effectiveDate','expirationDate'].every(k=>a[k]===b[k]);

export function mountStaffEntryClaimPolicy({target,client,claimId,clientId,role,getContext,getStorage,current,t,readSummary,onSummary,onSessionExpired,onReadAccessLost}){
  const identity=getContext(),agency=identity.selectedAgency,{agencyId,membershipId}=agency,doc=target.ownerDocument;
  let disposed=false,busy=false;
  const live=()=>!disposed&&current()&&getContext()===identity&&identity.selectedAgency===agency&&agency.role===role&&
    agency.agencyId===agencyId&&agency.membershipId===membershipId;
  const options={getContext,getStorage,claimId,current:live},flow=createClaimUpdateFlow({...options,retireRejectedUpdate:true}),
    peer=createClaimCommandJournal(options),sdk=client.claimUpdates(),assets=client.clientAssets();
  const own=m=>m?.role===role&&m.claimId===claimId&&m.clientId===clientId;
  const el=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const root=el('section');root.dataset.staffClaimPolicy='';target.append(root);
  function btn(title,key,fn,value=''){
    const b=el('button',title);b.type='button';b.dataset['staffClaimPolicy'+key]=value;
    b.addEventListener('click',()=>{if(live()&&!busy&&root.contains(b))void run(fn);});root.append(b);return b;
  }
  function note(text,error=false){const n=el('p',text);n.setAttribute('role',error?'alert':'status');n.tabIndex=-1;root.append(n);return n;}
  const refresh=()=>btn(t('Actualizar vínculo','Refresh policy link'),'Refresh',()=>load());
  function textPolicy(p){return p?p.carrierName+' · '+p.effectiveDate+(p.expirationDate?' – '+p.expirationDate:'')+' · '+
    (p.status==='active'?t('Activa','Active'):t('Archivada','Archived'))+' · '+p.id:t('Sin póliza vinculada','No linked policy');}
  async function auth(){
    const caps=await client.readCapabilitiesSnapshot();if(!live())throw denied();
    if(caps.role!==role)throw Object.assign(Error('Session changed'),{status:401});
    if(!caps.capabilities.includes('claims.read'))throw denied();
    const write=caps.capabilities.includes('claims.write'),customers=caps.capabilities.includes('clients.read'),activity=caps.capabilities.includes('activity.read');
    return {write,customers,activity,scope:JSON.stringify([caps.accessPolicyVersion,caps.accessPolicy,write,customers,activity])};
  }
  async function claim(){
    const before=await auth(),row=await readSummary(client),after=await auth();
    if(row.id!==claimId||row.clientId!==clientId||before.scope!==after.scope)throw denied();onSummary(row);return {...after,row};
  }
  async function head(preflight=null){
    const before=preflight??await claim();if(!before.customers)throw denied();
    const link=await client.readClaimPolicyLink(claimId,clientId);
    if(!live()||link.id!==claimId||link.clientId!==clientId||!Object.hasOwn(link,'policyId')||link.version!==before.row.version)throw changed();
    const [property,policy]=await Promise.all([assets.read(clientId,'property',link.propertyId),
      link.policyId?assets.read(clientId,'policy',link.policyId):null]);
    const after=await auth();if(after.scope!==before.scope)throw denied();
    if(property.id!==link.propertyId||property.clientId!==clientId||link.policyId&&(!policy||policy.id!==link.policyId||policy.propertyId!==link.propertyId||policy.clientId!==clientId))throw changed();
    return {...after,link,property,policy};
  }
  function exact(a,b){
    if(!live()||a.scope!==b.scope||!sameLink(a.link,b.link)||!samePolicy(a.policy,b.policy)||a.property.version!==b.property.version)throw changed();
  }
  async function run(fn){
    if(!live()||busy)return;busy=true;root.setAttribute('aria-busy','true');root.replaceChildren();note(t('Consultando…','Checking…'));
    try{await fn();}
    catch(e){
      if(!live())return;if(e.status===401){onSessionExpired();return;}
      if([403,404].includes(e.status)){
        try{const a=await claim();if(!live())return;root.replaceChildren();
          if(a.customers&&!a.write){try{await load();}catch{if(live()){root.replaceChildren();note(t('No se pudo consultar la póliza actual.','The current policy could not be read.')).focus();refresh();}}return;}
          if(!a.customers){if(own(flow.journal.read().marker)&&a.write){pending();return;}
            note(t('Cambió el acceso. Puedes consultar el resumen del expediente.','Access changed. You can read the claim summary.')).focus();refresh();return;}}
        catch(error){if(live()){if(error.status===401)onSessionExpired();else onReadAccessLost();}return;}
      }
      root.replaceChildren();const message=e.status===412?t('La versión o la póliza cambió. Actualiza antes de hacer otra revisión.','The version or policy changed. Refresh before reviewing again.'):
        t('No se pudo comprobar el vínculo de póliza.','The policy link could not be verified.');
      if(own(flow.journal.read().marker))pending(message);else{note(message,true).focus();refresh();}
    }finally{busy=false;if(live())root.setAttribute('aria-busy','false');}
  }
  const recovery=createClaimUpdateRecovery({root,note,btn,t,flow,sdk,client,own,claim,auth,live,onComplete:receipt=>load(null,receipt)});
  const {pending}=recovery;
  function saved(receipt,actualVersion){
    const text=receipt.outcome==='cancelled'?t('Intento bloqueado.','Attempt blocked.'):
      actualVersion>receipt.version+1?t('El intento original fue confirmado. La ficha muestra una versión posterior.','The original attempt was confirmed. The claim shows a later version.'):
      t('Cambio del expediente confirmado.','Claim change confirmed.');
    const n=note(text);n.dataset.staffClaimPolicySaved='';n.focus();
  }
  async function load(page=null,receipt=null){
    const before=await claim();root.replaceChildren();recovery.reset();
    const stored=flow.journal.read();
    if(before.write&&own(stored.marker)){pending();return;}
    if(!before.customers){if(receipt)saved(receipt,before.row.version);note(t('Se requiere acceso al cliente para consultar la póliza.','Client access is required to read the linked policy.'));refresh();return;}
    const h=await head(before);if(page)exact(page.head,h);
    if(receipt&&receipt.outcome==='committed'&&(h.link.version<receipt.version+1||Object.hasOwn(receipt,'policyId')&&h.link.version===receipt.version+1&&(h.link.policyId!==receipt.policyId||h.link.propertyId!==receipt.propertyId)))throw changed();
    const blocked=stored.error||stored.marker||peer.pending(),cursor=page?.cursor??null;
    const list=h.write&&!blocked?await client.readPolicies(clientId,cursor,{propertyId:h.link.propertyId,status:'active',limit:25}):null;
    const last=await claim();if(last.scope!==h.scope||last.row.version!==h.link.version)throw changed();
    if(list&&(new Set(list.items.map(p=>p.id)).size!==list.items.length||list.items.some(p=>p.status!=='active'||p.propertyId!==h.link.propertyId||p.clientId!==clientId)||
      list.nextCursor&&(!list.items.length||page?.seen.includes(list.nextCursor))))throw changed();
    root.replaceChildren();const title=el('h3',t('Póliza del expediente','Claim policy'));title.tabIndex=-1;root.append(title);
    const currentPolicy=el('p',t('Póliza actual','Current policy')+' · '+textPolicy(h.policy));currentPolicy.dataset.staffClaimPolicyCurrent=h.link.policyId??'';
    root.append(el('p',h.property.addressLine1+' · '+h.property.city+' · '+h.property.region),el('p',t('Versión del expediente','Claim version')+' '+h.link.version),currentPolicy);
    if(receipt)saved(receipt,h.link.version);else title.focus();
    if(list){const choices=list.items.filter(p=>p.id!==h.link.policyId);
      if(h.policy)btn(t('Desvincular póliza','Unlink policy'),'Unlink',()=>review(h,null));
      for(const p of choices)btn(textPolicy(p),'Choice',()=>review(h,p),p.id);
      if(!choices.length)note(t('Esta página no contiene otras pólizas activas.','This page has no other active policies.'));
      if(list.nextCursor)btn(t('Página siguiente','Next page'),'Next',()=>load({head:h,cursor:list.nextCursor,seen:[...(page?.seen??[]),list.nextCursor]}));
    }else if(blocked&&h.write)note(t('Hay otra operación pendiente en este expediente.','Another operation is pending on this claim.'));
    if(h.activity)btn(t('Historial del vínculo','Policy link history'),'History',()=>history(h,null,[]));refresh();
  }
  async function history(h,cursor,seen){
    const before=await head();exact(h,before);if(!before.activity)throw denied();
    const page=await client.readRelationshipHistory(claimId,cursor),after=await head();exact(before,after);
    if(page.claimId!==claimId||page.nextCursor&&seen.includes(page.nextCursor))throw changed();
    root.replaceChildren();const title=el('h3',t('Historial del vínculo','Policy link history'));title.tabIndex=-1;root.append(title);title.focus();
    const rows=page.items.filter(r=>r.relationType==='claim_policy');
    for(const r of rows)root.append(el('p',r.changedAt+' · '+(r.previousPolicyId??t('Sin póliza','No policy'))+' → '+(r.nextPolicyId??t('Sin póliza','No policy'))));
    if(!rows.length)note(t('Esta página no contiene cambios de póliza.','This page has no policy changes.'));
    if(page.nextCursor)btn(t('Página siguiente','Next page'),'HistoryNext',()=>history(h,page.nextCursor,[...seen,page.nextCursor]));
    btn(t('Volver al vínculo','Back to policy link'),'Back',()=>load());
  }
  async function candidate(h,p){
    const fresh=await head();if(!fresh.write)throw denied();exact(h,fresh);
    if(flow.pending()||peer.pending())throw changed();
    if(p===null){if(!fresh.policy)throw changed();return;}
    const selected=await assets.read(clientId,'policy',p.id),after=await auth();
    if(after.scope!==h.scope||!samePolicy(selected,p)||selected.status!=='active'||selected.id===h.link.policyId||flow.pending()||peer.pending())throw changed();
  }
  async function review(h,p){
    await candidate(h,p);if(!live())return;
    const cmd=prepareClaimUpdate({claimId,clientId,version:h.link.version,fields:{policyId:p===null?null:p.id}});
    root.replaceChildren();root.append(el('h3',p===null?t('Revisar desvinculación','Review policy unlinking'):t('Revisar cambio de póliza','Review policy change')),el('p',t('Versión','Version')+' '+cmd.version),
      el('p',t('Póliza actual','Current policy')+' · '+textPolicy(h.policy)),el('p',t('Póliza seleccionada','Selected policy')+' · '+textPolicy(p)));
    btn(p===null?t('Confirmar desvinculación','Confirm unlinking'):t('Confirmar cambio de póliza','Confirm policy change'),'Confirm',()=>confirm(h,p,cmd)).focus();btn(t('Descartar revisión','Discard review'),'Back',()=>load());
  }
  async function confirm(h,p,cmd){
    await candidate(h,p);
    const writer={update:async(...args)=>{
      try{const c=await auth();if(c.scope!==h.scope||!c.customers||!c.write)throw denied();}
      catch(e){e.definitiveClaimUpdateRejection=true;throw e;}
      let receipt;
      try{receipt=await client.update(...args);}
      catch(e){if(e.status===412)e.definitiveClaimUpdateRejection=true;throw e;}
      if(receipt.id!==claimId||receipt.clientId!==clientId||receipt.propertyId!==h.link.propertyId||!Object.hasOwn(receipt,'policyId')||receipt.policyId!==cmd.fields.policyId||receipt.version!==cmd.version+1)throw Error('Policy receipt mismatch');
      if((await auth()).scope!==h.scope)throw denied();return receipt;
    }};
    await flow.write(writer,cmd,crypto.randomUUID(),live);if(live())await load(null,{outcome:'committed',version:cmd.version,propertyId:h.link.propertyId,policyId:cmd.fields.policyId});
  }
  void run(()=>load());return {dispose(){disposed=true;flow.dispose();root.remove();}};
}
