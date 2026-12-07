import {canonicalClaimHolderIds} from './claim-holder-set.js';
import {createClaimCommandJournal} from './claim-command-journal.js';
import {createClaimUpdateFlow} from './claim-update-flow.js';
import {prepareClaimUpdate} from './claim-update-journal.js';
import {createClaimUpdateRecovery} from './staff-entry-claim-update-recovery.js';

const changed=()=>Object.assign(Error('Claim policyholder review changed'),{status:412});
const denied=()=>Object.assign(Error('Claim policyholder access changed'),{status:403});
const same=(ids,other)=>ids.length===other.length&&ids.every((id,i)=>other[i]===id);
const equalPerson=(a,b)=>a&&b&&a.id===b.id&&a.clientId===b.clientId&&a.status===b.status&&a.version===b.version&&a.displayName===b.displayName;

export function mountStaffEntryClaimHolders({target,client,claimId,clientId,role,getContext,getStorage,current,t,readSummary,onSummary,onReadAccessLost,onSessionExpired}){
  const identity=getContext(),agency=identity.selectedAgency,{agencyId,membershipId}=agency,doc=target.ownerDocument;
  let disposed=false,busy=false;
  const live=()=>!disposed&&current()&&getContext()===identity&&identity.selectedAgency===agency&&agency.role===role&&agency.agencyId===agencyId&&agency.membershipId===membershipId;
  const options={claimId,getContext,getStorage,current:live},flow=createClaimUpdateFlow({...options,retireRejectedUpdate:true}),peer=createClaimCommandJournal(options);
  const own=m=>m?.role===role&&m.claimId===claimId&&m.clientId===clientId;
  const el=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const root=el('section');root.dataset.staffClaimHolders='';target.append(root);
  function note(text,error=false){const p=el('p',text);p.tabIndex=-1;p.setAttribute('role',error?'alert':'status');root.append(p);return p;}
  function btn(text,key,fn,value='',target=root){const b=el('button',text);b.type='button';b.dataset['staffClaimHolders'+key]=value;
    b.addEventListener('click',()=>{if(live()&&!busy&&root.contains(b))void run(fn);});target.append(b);return b;}
  const refresh=()=>btn(t('Actualizar titulares','Refresh policyholders'),'Refresh',()=>load());
  async function auth(){
    const c=await client.readCapabilitiesSnapshot();if(!live())throw denied();
    if(c.role!==role)throw Object.assign(Error('Session changed'),{status:401});if(!c.capabilities.includes('claims.read'))throw denied();
    const customers=c.capabilities.includes('clients.read'),write=c.capabilities.includes('claims.write');
    return {write,customers,scope:JSON.stringify([c.accessPolicyVersion,c.accessPolicy,customers,write])};
  }
  async function claim(){
    const a=await auth(),row=await readSummary(client),b=await auth();if(row.id!==claimId||row.clientId!==clientId||a.scope!==b.scope)throw denied();
    onSummary(row);return {...b,row};
  }
  const recovery=createClaimUpdateRecovery({root,note,btn,t,flow,sdk:client.claimUpdates(),client,own,claim,auth,live,onComplete:receipt=>load(null,receipt)});
  async function check(scope){const a=await auth();if(!a.write||!a.customers||a.scope!==scope)throw denied();}
  async function context(a){
    if(!a.customers||!a.write)throw denied();
    const [customer,record]=await Promise.all([client.readClient(clientId),client.readClaimDocumentContext(claimId,clientId)]);
    await check(a.scope);
    if(customer.id!==clientId||record.claimId!==claimId||record.clientId!==clientId||record.version!==a.row.version)throw changed();
    return {scope:a.scope,version:record.version,ids:canonicalClaimHolderIds(record.policyholderIds,true)};
  }
  function exact(previous,next){if(previous.scope!==next.scope||previous.version!==next.version||!same(previous.ids,next.ids))throw changed();}
  async function page(status,cursor,state,scope){
    const p=await client.readPolicyholders(clientId,{status,cursor,limit:25});await check(scope);
    if(p.items.length>25||p.nextCursor&&(!p.items.length||state.cursors.has(p.nextCursor)))throw changed();
    const items=p.items.map(row=>{
      const [id]=canonicalClaimHolderIds([row.id]);
      if(row.clientId!==clientId||row.status!==status||state.ids.has(id))throw changed();state.ids.add(id);return {...row,id};
    });
    if(p.nextCursor)state.cursors.add(p.nextCursor);return {...p,items};
  }
  const sequence=()=>({ids:new Set(),cursors:new Set()});
  async function linked(h,candidate=null){
    const wanted=new Set(h.ids);if(candidate)wanted.add(candidate.id);
    const matched=new Map(),seen=sequence();
    for(const status of ['active','archived']){
      let cursor=null;seen.cursors.clear();
      while(matched.size<wanted.size){
        const p=await page(status,cursor,seen,h.scope);
        for(const person of p.items)if(wanted.has(person.id))matched.set(person.id,person);
        if(!p.nextCursor)break;cursor=p.nextCursor;
      }
    }
    if(matched.size!==wanted.size)throw Object.assign(Error('Incomplete claim policyholder set'),{incomplete:true});
    if(candidate&&(matched.get(candidate.id).status!=='active'||!equalPerson(candidate,matched.get(candidate.id))))throw changed();
    return h.ids.map(id=>matched.get(id));
  }
  function reference(row){
    const ref=el('small','ID '+row.id);ref.dataset.staffClaimHolderRef='';ref.dir='ltr';return ref;
  }
  async function verify(h){
    exact(h,await context({customers:true,write:true,scope:h.scope,row:{version:h.version}}));
  }
  function people(rows,remove=null){
    const list=el('ul');for(const p of rows){const item=el('li',p.displayName+' · '+(p.status==='active'?t('Activo','Active'):t('Archivado','Archived')));
      item.dataset.staffClaimHoldersLinked=p.id;item.append(reference(p));
      if(remove){
        const label=t('Retirar titular','Remove policyholder')+' · '+p.displayName;
        btn(label,'Remove',()=>remove(p),p.id,item).setAttribute('aria-label',label+' · ID '+p.id);
      }
      list.append(item);}root.append(list);
  }
  function receiptNote(receipt,version){
    const text=receipt.outcome==='cancelled'?t('Intento bloqueado.','Attempt blocked.'):version>receipt.version+1?
      t('El intento original fue confirmado. Se muestra la versión posterior vigente.','The original attempt was confirmed. The later current version is shown.'):
      t('Cambio del expediente confirmado.','Claim change confirmed.');
    const p=note(text);p.dataset.staffClaimHoldersSaved='';p.focus();
  }
  async function load(next=null,receipt=null){
    const a=await claim();root.replaceChildren();recovery.reset();
    const stored=flow.journal.read();if(a.write&&own(stored.marker)){recovery.pending();return;}
    if(!a.customers||!a.write){if(receipt)receiptNote(receipt,a.row.version);note(t('El acceso vigente permite consultar el resumen del expediente.','Current access allows you to read the claim summary.')).focus();refresh();return;}
    const h=await context(a);if(next)exact(next.h,h);
    if(receipt?.outcome==='committed'&&(h.version<receipt.version+1||receipt.ids&&h.version===receipt.version+1&&!same(receipt.ids,h.ids)))throw changed();
    const rows=await linked(h),blocked=stored.error||stored.marker||peer.pending(),state=next?.state??sequence();
    const candidates=!blocked&&h.ids.length<10?await page('active',next?.cursor??null,state,h.scope):null;
    await verify(h);if(!live())return;root.replaceChildren();
    const title=el('h3',t('Titulares vinculados','Linked policyholders'));title.tabIndex=-1;root.append(title,el('p',t('Versión','Version')+' '+h.version));
    if(rows.length)people(rows,!blocked&&h.ids.length>1?p=>review(h,rows,p,true):null);else note(t('Sin titulares vinculados.','No linked policyholders.'));
    if(receipt)receiptNote(receipt,h.version);else title.focus();
    if(blocked)note(t('Hay una operación pendiente en este expediente.','A claim operation is pending.'));
    else if(h.ids.length===10)note(t('El expediente ya tiene diez titulares.','The claim already has ten policyholders.'));
    if(candidates){root.append(el('h3',t('Añadir titular','Add a policyholder')));
      const choices=candidates.items.filter(p=>!h.ids.includes(p.id));for(const p of choices)btn(p.displayName,'Choice',()=>review(h,rows,p),p.id).append(reference(p));
      if(!choices.length)note(t('Esta página no contiene otros titulares activos.','This page has no other active policyholders.'));
      if(candidates.nextCursor)btn(t('Página siguiente','Next page'),'Next',()=>load({h,state,cursor:candidates.nextCursor}));}
    refresh();
  }
  async function inspect(h,oldRows,p,remove){
    const fresh=await context(await claim());exact(h,fresh);
    if(flow.pending()||peer.pending())throw changed();
    if(remove?fresh.ids.length<=1||!fresh.ids.includes(p.id):fresh.ids.length>=10||fresh.ids.includes(p.id))throw changed();
    const rows=await linked(fresh,remove?null:p);if(rows.some((row,i)=>!equalPerson(row,oldRows[i])))throw changed();
    await verify(fresh);return rows;
  }
  async function review(h,oldRows,p,remove=false){
    const rows=await inspect(h,oldRows,p,remove);if(!live())return;
    const cmd=prepareClaimUpdate({claimId,clientId,version:h.version,fields:{policyholderIds:remove?h.ids.filter(id=>id!==p.id):[...h.ids,p.id]}});
    root.replaceChildren();root.append(el('h3',remove?t('Revisar retiro del titular','Review policyholder removal'):t('Revisar alta de titular','Review policyholder addition')),el('p',t('Versión','Version')+' '+h.version));
    if(remove)root.append(el('h4',t('Titulares que seguirán vinculados','Policyholders who will remain linked')));
    people(remove?rows.filter(row=>row.id!==p.id):rows);
    const addition=el('p',(remove?t('Titular que se retira','Policyholder to remove'):t('Nuevo titular','New policyholder'))+' · '+p.displayName);addition.dataset.staffClaimHoldersSelected=p.id;addition.id='ocs-staff-claim-holder-selected-'+p.id;addition.append(reference(p));
    root.append(addition,
      el('p',remove?t('Si esta persona tiene acceso al expediente en el Portal por este vínculo, perderá ese acceso. Sus demás expedientes conservan sus propios vínculos.',
      'If this link gives this person access to the claim in the Portal, they will lose that access. Their other claims keep their own links.'):t('Si esta persona ya tiene una identidad válida en el Portal, podrá consultar el expediente según sus permisos. Los documentos conservan sus destinatarios.',
      'If this person already has an eligible Portal identity, they can view the claim according to their permissions. Documents keep their existing recipients.')));
    const confirmation=btn(remove?t('Confirmar retiro del titular','Confirm policyholder removal'):t('Confirmar alta de titular','Confirm policyholder addition'),'Confirm',()=>confirm(h,oldRows,p,cmd,remove));
    confirmation.setAttribute('aria-describedby',addition.id);confirmation.focus();btn(t('Descartar revisión','Discard review'),'Back',()=>load());
  }
  async function confirm(h,rows,p,cmd,remove){
    await inspect(h,rows,p,remove);
    const writer={update:async(...args)=>{
      try{await check(h.scope);}catch(e){e.definitiveClaimUpdateRejection=true;throw e;}
      let r;try{r=await client.update(...args);}catch(e){if(e.status===412||remove&&e.code==='CLAIM_HOLDER_LINK_PROTECTED')e.definitiveClaimUpdateRejection=true;throw e;}
      if(r.id!==claimId||r.clientId!==clientId||r.version!==cmd.version+1||!same(canonicalClaimHolderIds(r.policyholderIds),cmd.fields.policyholderIds))throw Error('Policyholder receipt mismatch.');
      await check(h.scope);return r;
    }};
    await flow.write(writer,cmd,crypto.randomUUID(),live);
    if(live())await load(null,{outcome:'committed',version:cmd.version,ids:cmd.fields.policyholderIds});
  }
  async function run(fn){
    if(!live()||busy)return;busy=true;root.replaceChildren();root.setAttribute('aria-busy','true');note(t('Consultando…','Checking…'));
    try{await fn();}
    catch(e){
      if(!live())return;if(e.status===401){onSessionExpired();return;}
      if([403,404].includes(e.status)){try{await claim();if(!live())return;}
        catch(err){if(live()){if(err.status===401)onSessionExpired();else onReadAccessLost();}return;}}
      root.replaceChildren();const msg=e.code==='CLAIM_HOLDER_LINK_PROTECTED'?t('El vínculo está protegido por una retención o por registros asociados.','A hold or associated records protect this link.'):e.incomplete?t('No se pudo verificar el conjunto completo de titulares vinculados.','The complete set of linked policyholders could not be verified.'):
        e.status===412?t('La versión o la selección cambió. Actualiza los titulares.','The version or selection changed. Refresh the policyholders.'):
        t('No se pudieron verificar los titulares del expediente.','The claim policyholders could not be verified.');
      if(own(flow.journal.read().marker)&&![403,404].includes(e.status))recovery.pending(msg);else{note(msg,true).focus();refresh();}
    }finally{busy=false;if(live())root.setAttribute('aria-busy','false');}
  }
  void run(()=>load());return {dispose(){disposed=true;flow.dispose();root.remove();}};
}
