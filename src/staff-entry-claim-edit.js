import {staffLossTypes} from './staff-entry-claim-summary.js';
import {createClaimUpdateFlow} from './claim-update-flow.js';
import {prepareClaimUpdate} from './claim-update-journal.js';
import {createClaimCommandJournal} from './claim-command-journal.js';

const conflict=()=>Object.assign(Error('Claim version changed'),{status:412});
const denied=()=>Object.assign(Error('Claim access changed'),{status:403});
const regionConflicts=['CLAIM_REGION_ASSIGNEE_LICENSE_REQUIRED','CLAIM_REGION_ASSIGNEE_INACTIVE'];
export function mountStaffEntryClaimEdit({target,client,claimId,clientId,role,getContext,getStorage,current,t,readSummary,onSummary,
  onSessionExpired,onReadAccessLost,onWriteAccessLost,requiredCapabilities=[]}){
  const doc=target.ownerDocument,identity=getContext(),agency=identity.selectedAgency,{agencyId,membershipId}=agency;
  let disposed=false,busy=false,head=null,review=null,unknown=null;
  const live=()=>!disposed&&current()&&getContext()===identity&&identity.selectedAgency===agency&&agency.role===role&&
    agency.agencyId===agencyId&&agency.membershipId===membershipId;
  const flow=createClaimUpdateFlow({getContext,getStorage,claimId,current:live,retireRejectedUpdate:true});
  const peer=createClaimCommandJournal({getContext,getStorage,claimId,current:live}),sdk=client.claimUpdates();
  const el=(tag,value)=>{const n=doc.createElement(tag);if(value!==undefined)n.textContent=value;return n;};
  const root=el('section');root.dataset.staffClaimEdit='';target.append(root);
  const kinds=staffLossTypes(t);
  const names={lossType:t('Tipo de pérdida','Loss type'),lossDate:t('Fecha de pérdida','Loss date'),region:t('Región','Region')};
  async function authority(){
    const caps=await client.readCapabilitiesSnapshot();
    if(!live())throw denied();if(caps.role!==role)throw Object.assign(Error('Session changed'),{status:401});
    if(!['claims.read',...requiredCapabilities].every(k=>caps.capabilities.includes(k)))throw denied();
    return {write:caps.capabilities.includes('claims.write'),scope:JSON.stringify([caps.accessPolicyVersion,caps.accessPolicy,[...caps.capabilities].sort()])};
  }
  async function read(){
    const before=await authority(),row=await readSummary(client);
    if(!live())throw denied();const after=await authority();
    if(before.scope!==after.scope||row.id!==claimId||row.clientId!==clientId)throw denied();
    onSummary(row);return {...after,row};
  }
  const marker=()=>flow.journal.read().marker;
  const ours=m=>m&&m.claimId===claimId&&m.clientId===clientId&&m.role===role;
  function button(label,key,fn,where=root){
    const b=el('button',label);b.type='button';b.dataset[key]='';b.addEventListener('click',()=>{if(live()&&!busy&&root.contains(b))void fn();});where.append(b);return b;
  }
  function notice(text,error=false){const p=el('p',text);p.tabIndex=-1;p.setAttribute('role',error?'alert':'status');root.append(p);return p;}
  const refresh=()=>button(t('Releer expediente','Reread claim'),'staffClaimEditRefresh',()=>run(load));
  function retry(text){review=null;root.replaceChildren();const p=notice(text,true);refresh();p.focus();}
  function readOnly(){review=null;unknown=null;onWriteAccessLost();root.replaceChildren();notice(t('Tu acceso actual permite consultar el expediente.','Your current access allows you to read this claim.')).focus();}
  async function run(action){
    if(busy||!live())return;busy=true;root.setAttribute('aria-busy','true');root.replaceChildren();notice(t('Consultando…','Checking…'));
    try{await action();}
    catch(e){
      if(!live())return;
      review=null;unknown=null;
      if(e.status===401){onSessionExpired();return;}
      if([403,404].includes(e.status)){
        try{head=await read();if(!live())return;if(!head.write){readOnly();return;}}
        catch(check){if(live()){if(check.status===401)onSessionExpired();else onReadAccessLost();}return;}
      }
      const msg=regionConflicts.includes(e.code)?(e.code===regionConflicts[0]?
        t('La región requiere una licencia activa del ajustador asignado. Relee el expediente.','The assigned adjuster needs an active license in that region. Reread the claim.'):
        t('El responsable asignado está inactivo. Relee el expediente.','The assigned member is inactive. Reread the claim.')):
        e.status===412?t('La versión del expediente cambió. Relee sus datos antes de revisar otra corrección.','The claim version changed. Reread its fields before reviewing another correction.'):
        t('No se pudo verificar la corrección. Relee el expediente.','The correction could not be verified. Reread the claim.');
      if(ours(marker()))pending(msg);else retry(msg);
    }finally{busy=false;if(live())root.setAttribute('aria-busy','false');}
  }
  function pending(message){
    root.replaceChildren();const p=notice(message||t('Hay un cambio del expediente pendiente de confirmación.','A claim change is awaiting confirmation.'));
    button(t('Consultar intento original','Check original attempt'),'staffClaimEditRecover',()=>run(()=>resolve(false)));
    if(unknown&&flow.journal.matches(unknown)&&flow.state.outcome==='unknown'){
      button(t('Revisar bloqueo del intento','Review blocking this attempt'),'staffClaimEditPrepareFence',()=>{
        root.replaceChildren();notice(t('Bloquear la clave impide que se envíe este intento en el futuro.','Blocking the key prevents future submission of this attempt.'));
        button(t('Confirmar bloqueo','Confirm blocking'),'staffClaimEditConfirmFence',()=>run(()=>resolve(true))).focus();
        button(t('Volver','Back'),'staffClaimEditBack',()=>pending());
      });
    }
    p.focus();
  }
  async function resolve(cancel){
    const m=marker();if(!ours(m)||cancel&&(!unknown||!flow.journal.matches(unknown)))throw conflict();
    head=await read();if(!head.write){readOnly();return;}
    const scope=head.scope;
    const safe={};let observed='';
    for(const method of ['readIntent','cancelIntent','current'])safe[method]=async(...args)=>{
      const before=await authority();if(!before.write||before.scope!==scope||!flow.journal.matches(m))throw denied();
      const result=await sdk[method](...args);const after=await authority();if(after.scope!==scope)throw denied();if(method!=='current')observed=result.state;return result;
    };
    const ok=await flow.resolve(client,safe,cancel,()=>live()&&flow.journal.matches(m));
    if(!live())return;
    if(ok){unknown=null;await load(observed==='cancelled'?'cancelled':'verified');return;}
    const state=flow.state;if(state.denialStatus)throw Object.assign(Error('Access changed'),{status:state.denialStatus});
    unknown=state.outcome==='unknown'?m:null;
    pending(state.outcome==='unknown'?t('El resultado todavía es desconocido.','The outcome is still unknown.'):
      state.outcome==='legacy'?t('La confirmación histórica requiere la solicitud original.','The historical confirmation requires the original request.'):
      t('No se pudo comprobar el intento original.','The original intent could not be checked.'));
  }
  function form(){
    root.replaceChildren();const f=el('form'),inputs={};
    f.append(el('h3',t('Corregir expediente','Edit claim')),el('p',t('Versión','Version')+' '+head.row.version));
    for(const key of Object.keys(names)){
      const label=el('label',names[key]),input=el(key==='lossType'?'select':'input');input.name=key;input.dataset.staffClaimEditField=key;input.required=true;
      if(key==='lossType'){for(const [v,title] of Object.entries(kinds)){const opt=el('option',title);opt.value=v;input.append(opt);}}
      else if(key==='lossDate')input.type='date';else{input.type='text';input.maxLength=2;input.pattern='[A-Za-z]{2}';}
      input.value=head.row[key];inputs[key]=input;label.append(input);f.append(label);
    }
    const submit=el('button',t('Revisar corrección','Review correction'));submit.type='submit';submit.dataset.staffClaimEditReview='';f.append(submit);
    let feedback;
    f.addEventListener('submit',event=>{
      event.preventDefault();if(!live()||busy||!root.contains(f))return;
      try{
        const fields={lossType:inputs.lossType.value,lossDate:inputs.lossDate.value,region:inputs.region.value.trim().toUpperCase()};
        const cmd=prepareClaimUpdate({claimId,clientId,version:head.row.version,fields});
        if(Object.keys(names).every(k=>cmd.fields[k]===head.row[k]))throw Error();
        const previous=head;
        void run(async()=>{head=await read();if(!head.write){readOnly();return;}
          if(head.scope!==previous.scope||head.row.version!==cmd.version||flow.pending()||peer.pending())throw conflict();
          review=cmd;root.replaceChildren();root.append(el('h3',t('Revisar corrección','Review correction')),el('p',t('Versión','Version')+' '+cmd.version));
          const dl=el('dl');for(const k of Object.keys(names))if(head.row[k]!==cmd.fields[k])dl.append(el('dt',names[k]),el('dd',
            (k==='lossType'?kinds[head.row[k]]:head.row[k])+' → '+(k==='lossType'?kinds[cmd.fields[k]]:cmd.fields[k])));root.append(dl);
          button(t('Confirmar corrección','Confirm correction'),'staffClaimEditConfirm',()=>run(confirm)).focus();
          button(t('Descartar revisión','Discard review'),'staffClaimEditBack',()=>run(load));});
      }catch{feedback?.remove();feedback=notice(t('Modifica un campo e introduce valores válidos.','Change a field and enter valid values.'),true);feedback.focus();}
    });root.append(f);inputs.lossType.focus();
  }
  async function load(outcome=null,confirmed=null){
    head=await read();review=null;unknown=null;root.replaceChildren();
    if(!head.write){readOnly();return;}
    if(confirmed&&(head.row.version<confirmed.version||head.row.version===confirmed.version&&Object.keys(names).some(k=>head.row[k]!==confirmed[k]))){
      retry(t('La corrección fue confirmada. Relee el resumen actual.','The correction was confirmed. Reread the current summary.'));return;
    }
    const saved=flow.journal.read();
    if(ours(saved.marker)){pending();return;}
    if(saved.error||saved.marker||peer.pending()){retry(t('Resuelve la operación de expediente pendiente o comprueba el almacenamiento antes de editar.',
      'Resolve the pending claim operation or verify storage before editing.'));return;}
    if(outcome){const p=notice(outcome==='saved'?t('Corrección confirmada.','Correction confirmed.'):outcome==='verified'?t('El intento original de cambio del expediente fue confirmado.','The original claim change was confirmed.'):t('Intento bloqueado.','Attempt blocked.'));p.dataset.staffClaimEditSaved='';refresh();p.focus();}
    else form();
  }
  async function confirm(){
    const cmd=review,expected=head.scope;
    if(!cmd)throw conflict();
    const fresh=await read();if(!fresh.write){readOnly();return;}
    if(fresh.row.version!==cmd.version||fresh.scope!==expected)throw conflict();
    const writer={update:async(...args)=>{
      try{const caps=await authority();if(!caps.write||caps.scope!==expected||peer.pending())throw denied();}
      catch(e){e.definitiveClaimUpdateRejection=true;throw e;}
      let row;
      try{row=await client.update(...args);}
      catch(e){if(e.status===412||regionConflicts.includes(e.code)||[403,404].includes(e.status))e.definitiveClaimUpdateRejection=true;throw e;}
      if(row.id!==claimId||row.version!==cmd.version+1||Object.keys(names).some(k=>row[k]!==cmd.fields[k]))throw Error('Claim receipt changed');
      if((await authority()).scope!==expected)throw denied();
      return row;
    }};
    const result=await flow.write(writer,cmd,crypto.randomUUID(),live);if(!live())return;
    try{await load('saved',result);}
    catch(e){if([401,403,404].includes(e.status))throw e;if(live())retry(t('La corrección fue confirmada. Relee el resumen actual.',
      'The correction was confirmed. Reread the current summary.'));}
  }
  void run(load);
  return {dispose(){disposed=true;flow.dispose();root.remove();head=review=unknown=null;}};
}
