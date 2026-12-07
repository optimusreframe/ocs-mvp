import {createStaffClaimCreateReview} from './staff-claim-create-review.js';
import {createClientAssetJournal} from './staff-client-asset-journal.js';

export function mountStaffManualClaim({root,client,getContext,current,t,onBack,openDetail,onSessionExpired,
  recoveryOnly=false,storage=()=>globalThis.sessionStorage}){
  const doc=root.ownerDocument,context=getContext(),agency=context.selectedAgency;
  let epoch=0,disposed=false,review=null,query='',path=[null],scope=null;
  const live=()=>!disposed&&current()&&getContext()===context;
  const el=(tag,text)=>{const node=doc.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
  const section=el('section');section.dataset.staffManualClaim='';
  const title=el('h3',recoveryOnly?t('Consultar alta pendiente','Check pending claim creation'):t('Crear expediente','Create claim')),body=el('div'),actions=el('div');
  actions.className='actions';section.append(title,body,actions);root.replaceChildren(section);
  function button(label,action){
    const node=el('button',label);node.type='button';
    node.addEventListener('click',()=>{if(live()&&section.contains(node)&&!node.disabled)void action();});
    return node;
  }
  function pending(id){
    return createClientAssetJournal({agencyId:agency.agencyId,membershipId:agency.membershipId,
      clientId:id,role:agency.role,current:live,storage}).read();
  }
  function reset(){
    epoch++;review?.dispose();review=null;body.replaceChildren();actions.replaceChildren();
    actions.append(button(t('Volver a la cartera','Back to portfolio'),onBack));
    return epoch;
  }
  function message(es,en,alert=false){
    const p=el('p',t(es,en));p.tabIndex=-1;p.setAttribute('role',alert?'alert':'status');
    body.replaceChildren(p);return p;
  }
  async function authority(){
    const caps=await client.readCapabilitiesSnapshot();
    if(!live())return null;
    if(caps.role!==agency.role||!['clients.read','claims.read',...(recoveryOnly?[]:['claims.write'])].every(k=>caps.capabilities.includes(k)))
      throw Object.assign(Error('Access changed'),{status:403});
    return JSON.stringify([caps.accessPolicyVersion,caps.accessPolicy?.clientScope,caps.accessPolicy?.claimScope,caps.accessPolicy?.mortgageVisibility]);
  }
  function fail(error,ticket){
    if(!live()||ticket!==epoch)return;
    reset();
    if(error?.status===401){void onSessionExpired();return;}
    message('No se pudo verificar el acceso al cliente. Vuelve a consultar la cartera.',
      'Client access could not be verified. Return to the portfolio to refresh.',true).focus();
  }
  async function choose(id){
    const ticket=reset(),owned=()=>live()&&ticket===epoch;
    message('Consultando cliente…','Loading client…');
    try{
      const before=await authority();if(!owned())return;
      const parent=await client.readClient(id);if(!owned())return;
      const after=await authority();if(!owned())return;
      if(before!==scope||after!==before||parent.id!==id||!recoveryOnly&&parent.status!=='active')throw Error('Client changed');
      const journal=pending(id);
      if(recoveryOnly&&journal.marker?.entity!=='claim')throw Error('Pending claim changed');
      if(journal.error||journal.marker&&journal.marker.entity!=='claim'){
        if(journal.error){
          message('No se pudo verificar el registro local del intento. Vuelve a abrir la cartera.',
            'The local attempt record could not be verified. Reopen the portfolio.',true).focus();return;
        }
        message('Resuelve el intento pendiente de este cliente en su registro antes de continuar.',
          'Resolve the pending operation in this client record before continuing.',true).focus();return;
      }
      body.replaceChildren();
      const target=el('div');body.append(target);
      const goBack=button(t('Elegir otro cliente','Choose another client'),()=>list());
      let detailButton;
      actions.append(goBack);
      function update(){
        if(!owned()||!review)return;
        const state=review.writer.state;
        goBack.disabled=state.busy;
        if(state.committed?.record&&!detailButton){
          const saved=state.committed.record;
          detailButton=button(t('Abrir expediente guardado','Open saved claim'),()=>openDetail(saved.id,id));
          detailButton.dataset.staffManualClaimDetail=saved.id;
          actions.append(detailButton);
        }
      }
      review=createStaffClaimCreateReview({client,clientId:id,getContext,current:owned,document:doc,storage,recoveryOnly,
        onChange:update,onDenied:error=>fail(error,ticket),
        onCommitted:async()=>{
          if(!recoveryOnly)return true;
          try{
            if(await authority()!==scope)throw Error('Read scope changed');
            return owned();
          }catch(error){fail(error,ticket);return false;}
        }});
      if(!recoveryOnly&&!journal.marker){
        await review.writer.begin('claim');
        if(!owned())return;
        if(await authority()!==scope)throw Error('Access changed');
      }
      if(!owned())return;
      review.mount(target);
      update();
    }catch(error){fail(error,ticket);}
  }
  async function list(){
    const ticket=reset(),owned=()=>live()&&ticket===epoch,cursor=path.at(-1);
    message('Consultando clientes…','Loading clients…');
    try{
      const before=await authority();if(!owned())return;
      const page=await client.readClients({q:query,status:recoveryOnly?'all':'active',cursor,limit:25});if(!owned())return;
      const after=await authority();if(!owned())return;
      if(before!==after||cursor&&before!==scope||!recoveryOnly&&page.items.some(row=>row.status!=='active')||
        page.nextCursor&&path.includes(page.nextCursor))throw Error('Client listing changed');
      scope=before;body.replaceChildren();
      const form=el('form'),label=el('label',recoveryOnly?t('Buscar cliente con alta pendiente','Search clients with pending claims'):t('Buscar cliente activo','Search active clients')),input=el('input'),submit=el('button',t('Buscar','Search'));
      form.dataset.staffClaimClientSearch='';input.type='search';input.name='q';input.maxLength=100;input.value=query;
      label.append(input);submit.type='submit';form.append(label,submit);body.append(form);
      form.addEventListener('submit',event=>{event.preventDefault();if(!owned()||!section.contains(form))return;query=input.value.trim();path=[null];void list();});
      const choices=el('ul');
      for(const row of page.items){
        const item=el('li');
        if(!recoveryOnly){
          const select=button(row.displayName,()=>choose(row.id));select.dataset.staffClaimClient=row.id;item.append(select);
        }
        if(pending(row.id).marker?.entity==='claim'){
          const resume=button(t('Consultar intento de ','Review pending claim for ')+row.displayName,()=>choose(row.id));
          resume.dataset.staffClaimResume=row.id;item.append(resume);
        }
        if(item.children.length)choices.append(item);
      }
      body.append(choices.children.length?choices:el('p',recoveryOnly?t('No hay intentos pendientes en esta página.','No pending claims on this page.'):t('No hay clientes activos para esta búsqueda.','No active clients match this search.')));
      if(path.length>1)body.append(button(t('Página anterior','Previous page'),()=>{path.pop();return list();}));
      if(page.nextCursor)body.append(button(t('Página siguiente','Next page'),()=>{path.push(page.nextCursor);return list();}));
      input.focus();
    }catch(error){fail(error,ticket);}
  }
  void list();
  return {dispose(){disposed=true;epoch++;review?.dispose();section.remove();}};
}
