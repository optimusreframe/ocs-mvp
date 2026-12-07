import {createClaimCommandFlow} from './claim-command-flow.js';
import {prepareClaimCommand} from './claim-command-journal.js';
import {taskAssigneeChoiceLabel} from './task-assignee-reference.js';

const changed=()=>Object.assign(Error('Assignment changed'),{status:412});
const denied=()=>Object.assign(Error('Assignment unavailable'),{status:403});

export function mountStaffEntryClaimAssign({target,client,claimId,clientId,role,getContext,getStorage,current,t,
  readSummary,onSummary,onSessionExpired,onReadAccessLost,onWriteAccessLost}){
  const identity=getContext(),agency=identity.selectedAgency,{agencyId,membershipId}=agency,doc=target.ownerDocument;
  let disposed=false,busy=false,unknown=null;
  const live=()=>!disposed&&current()&&getContext()===identity&&identity.selectedAgency===agency&&agency.role===role&&
    agency.agencyId===agencyId&&agency.membershipId===membershipId;
  const flow=createClaimCommandFlow({getContext,getStorage,claimId,current:live,retireRejectedAssignment:true}),sdk=client.claimCommands();
  const el=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const root=el('section');root.dataset.staffClaimAssign='';target.append(root);
  function button(text,key,fn,value=''){
    const b=el('button',text);b.type='button';b.dataset['staffClaimAssign'+key]=value;
    b.addEventListener('click',()=>{if(live()&&!busy&&root.contains(b))void run(fn);});root.append(b);return b;
  }
  function notice(text,error=false){const p=el('p',text);p.tabIndex=-1;p.setAttribute('role',error?'alert':'status');root.append(p);return p;}
  function refresh(){return button(t('Releer responsables','Reread assignees'),'Refresh',()=>load());}
  const own=m=>m?.kind==='assign'&&m.role===role&&m.claimId===claimId&&m.clientId===clientId;
  async function authority(){
    const c=await client.readCapabilitiesSnapshot();if(!live()||!c.capabilities.includes('claims.read'))throw denied();
    if(c.role!==role)throw Object.assign(Error('Session changed'),{status:401});
    return {assign:c.capabilities.includes('claims.assign'),scope:JSON.stringify([c.accessPolicyVersion,c.accessPolicy,c.role,c.capabilities.includes('claims.assign')])};
  }
  async function summary(){
    const before=await authority(),row=await readSummary(client),after=await authority();
    if(row.id!==claimId||row.clientId!==clientId||before.scope!==after.scope)throw denied();
    onSummary(row);return {...after,row};
  }
  function readonly(){
    onWriteAccessLost();root.replaceChildren();notice(t('Tu acceso permite consultar este expediente.','You can read this claim.')).focus();
  }
  async function run(action){
    if(busy||!live())return;busy=true;root.replaceChildren();root.setAttribute('aria-busy','true');notice(t('Consultando…','Checking…'));
    try{await action();}
    catch(e){
      if(!live())return;
      if(e.status===401){onSessionExpired();return;}
      if([403,404].includes(e.status)){
        try{await summary();if(!live())return;readonly();return;}
        catch(check){if(live()){if(check.status===401)onSessionExpired();else onReadAccessLost();}return;}
      }
      root.replaceChildren();
      const message=e.status===412?t('La versión o la selección cambió. Relee los responsables.','The version or selection changed. Reread the assignees.'):
        e.status===422?t('El miembro ya no es elegible para esta región.','The member is no longer eligible for this region.'):
        t('No se pudo comprobar la asignación.','The assignment could not be verified.');
      if(own(flow.journal.read().marker))pending(message);else{notice(message,true).focus();refresh();}
    }finally{busy=false;if(live())root.setAttribute('aria-busy','false');}
  }
  async function catalogue(cursor,expected){
    const before=await summary();if(!before.assign)throw denied();
    if(expected&&(expected.scope!==before.scope||expected.row.version!==before.row.version))throw changed();
    const page=await client.readAssignees(claimId,{cursor}),after=await summary();
    if(after.scope!==before.scope||after.row.version!==before.row.version||
      expected&&expected.page.assigneeMembershipId!==page.assigneeMembershipId||new Set(page.items.map(i=>i.membershipId)).size!==page.items.length)throw changed();
    return {...after,page,cursor};
  }
  const label=(m,items)=>taskAssigneeChoiceLabel(m,items,t('es','en'));
  function currentName(page){const id=page.assigneeMembershipId,m=page.items.find(i=>i.membershipId===id);
    return m?label(m,page.items):id||t('Sin asignar','Unassigned');}
  async function load(cursor=null,previous=null,outcome='',receipt=null){
    const access=await summary();if(!access.assign){readonly();return;}
    const saved=flow.journal.read();root.replaceChildren();
    if(own(saved.marker)){pending();return;}
    if(saved.error||saved.marker||flow.peerPending()){notice(t('Resuelve primero la operación pendiente.','Resolve the pending claim operation first.')).focus();refresh();return;}
    const head=await catalogue(cursor,previous);if(!live())return;root.replaceChildren();
    if(receipt&&(head.row.version<receipt.version||head.row.version===receipt.version&&head.page.assigneeMembershipId!==receipt.assigneeMembershipId))throw changed();
    let focus;
    if(outcome){focus=notice(outcome==='saved'?t('Asignación confirmada.','Assignment confirmed.'):t('Intento bloqueado.','Attempt blocked.'));focus.dataset.staffClaimAssignSaved='';}
    const h=el('h3',t('Responsable del expediente','Claim assignee'));h.tabIndex=-1;root.append(h);
    root.append(el('p',t('Responsable actual','Current assignee')+' · '+currentName(head.page)),
      el('p',t('Versión','Version')+' '+head.row.version+' · '+head.row.region));
    const choices=head.page.items.filter(i=>i.membershipId!==head.page.assigneeMembershipId);
    if(!choices.length)notice(t('Esta página no contiene otros responsables elegibles.','This page has no other eligible assignees.'));
    for(const member of choices)button(label(member,head.page.items),'Choice',()=>review(head,member),member.membershipId);
    if(head.page.nextCursor)button(t('Más responsables','More assignees'),'Next',()=>load(head.page.nextCursor,head));
    refresh();(focus||h).focus();
  }
  async function recheck(head,member){
    const fresh=await catalogue(head.cursor,head),candidate=fresh.page.items.find(i=>i.membershipId===member.membershipId);
    if(!candidate||candidate.role!==member.role||candidate.displayLabel!==member.displayLabel||fresh.page.assigneeMembershipId===member.membershipId||
      flow.pending()||flow.peerPending())throw changed();
    return fresh;
  }
  async function review(head,member){
    const fresh=await recheck(head,member);if(!live())return;
    const command=prepareClaimCommand({kind:'assign',claimId,clientId,reopen:false,version:fresh.row.version,fields:{assigneeMembershipId:member.membershipId}});
    root.replaceChildren();root.append(el('h3',t('Revisar reasignación','Review reassignment')),
      el('p',t('Versión','Version')+' '+command.version+' · '+fresh.row.region),el('p',currentName(fresh.page)+' → '+label(member,fresh.page.items)));
    button(t('Confirmar reasignación','Confirm reassignment'),'Confirm',()=>confirm(fresh,member,command)).focus();
    button(t('Descartar revisión','Discard review'),'Back',()=>load());
  }
  async function confirm(head,member,command){
    await recheck(head,member);
    const writer={assign:async(...args)=>{
      try{const a=await authority();if(!a.assign||a.scope!==head.scope)throw denied();}
      catch(e){e.definitiveAssignmentRejection=true;throw e;}
      let receipt;
      try{receipt=await client.assign(...args);}
      catch(e){if([403,404,412,422].includes(e.status))e.definitiveAssignmentRejection=true;throw e;}
      if(receipt.id!==claimId||receipt.version!==command.version+1||receipt.assigneeMembershipId!==member.membershipId)throw Error('Assignment receipt changed');
      if((await authority()).scope!==head.scope)throw denied();
      return receipt;
    }};
    const receipt=await flow.write(writer,command,crypto.randomUUID(),live);
    if(live())await load(null,null,'saved',receipt);
  }
  function pending(message){
    root.replaceChildren();notice(message||t('Hay una reasignación pendiente.','A reassignment is pending.')).focus();
    button(t('Consultar reasignación','Check original reassignment'),'Recover',()=>resolve(false));
    if(unknown&&flow.journal.matches(unknown)&&flow.state.outcome==='unknown')button(t('Revisar bloqueo del intento','Review blocking this attempt'),'PrepareFence',()=>{
      root.replaceChildren();notice(t('Bloquear la clave impide que se envíe este intento en el futuro.','Blocking this key prevents future submission of this attempt.'));
      button(t('Confirmar bloqueo','Confirm blocking'),'ConfirmFence',()=>resolve(true)).focus();
      button(t('Volver','Back'),'Back',()=>pending());
    });
  }
  async function resolve(cancel){
    const m=flow.journal.read().marker;if(!own(m)||cancel&&(!unknown||!flow.journal.matches(unknown)))throw changed();
    const a=await summary();if(!a.assign){readonly();return;}
    const safe={};let observed='';
    for(const method of ['readIntent','cancelIntent','current'])safe[method]=async(...args)=>{
      if((await authority()).scope!==a.scope||!flow.journal.matches(m))throw denied();
      const r=await sdk[method](...args);if((await authority()).scope!==a.scope)throw denied();if(method!=='current')observed=r.state;return r;
    };
    const ok=await flow.resolve(client,safe,cancel,()=>live()&&flow.journal.matches(m));if(!live())return;
    if(ok){unknown=null;await load(null,null,observed==='committed'?'saved':'cancelled');return;}
    const state=flow.state;if(state.denialStatus)throw Object.assign(Error('Access changed'),{status:state.denialStatus});
    unknown=state.outcome==='unknown'?m:null;
    pending(state.outcome==='legacy'?t('Se requiere el comprobante histórico original.','The original historical receipt is required.'):
      t('Todavía no se pudo confirmar el resultado.','The outcome could not yet be confirmed.'));
  }
  void run(()=>load());
  return {dispose(){disposed=true;flow.dispose();root.remove();}};
}
