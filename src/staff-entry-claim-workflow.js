import {createClaimCommandFlow} from './claim-command-flow.js';
import {prepareClaimCommand} from './claim-command-journal.js';

const changed=()=>Object.assign(Error('The reviewed workflow changed.'),{status:412});
function prerequisites(row){
  const valid=values=>Array.isArray(values)&&values.length<=50&&values.every(v=>typeof v==='string'&&v.trim()&&v.length<=100)
    &&new Set(values).size===values.length;
  return valid(row.requiredDocumentTypes)&&valid(row.missingDocumentTypes)&&row.missingDocumentTypes.every(v=>row.requiredDocumentTypes.includes(v))
    &&row.ready===(row.missingDocumentTypes.length===0);
}

export function mountStaffClaimWorkflow({target,client,claimId,clientId,role,current,t,getContext,getStorage,
  readSummary=api=>api.read(claimId,clientId),onSummary=()=>{},onSessionExpired,onClaimAccessLost,requiredCapabilities=[]}){
  const doc=target.ownerDocument,context=getContext();
  let disposed=false,busy=false,head=null,review=null,unknownMarker=null,fenceReview=false,note='',alert=false;
  const live=()=>!disposed&&current()&&getContext()===context;
  const flow=createClaimCommandFlow({getContext,getStorage,claimId,current:live,retireRejectedTransition:true}),sdk=client.claimCommands();
  const node=(tag,value)=>{const n=doc.createElement(tag);if(value!==undefined)n.textContent=value;return n;};
  const root=node('section');root.dataset.staffClaimWorkflow='';
  const heading=node('h3',t('Flujo del expediente','Claim workflow')),result=node('p'),body=node('div');
  heading.tabIndex=-1;heading.dataset.staffWorkflowHeading='';
  result.tabIndex=-1;result.dataset.staffWorkflowResult='';root.append(heading,result,body);target.append(root);
  function button(title,key,action,disabled=false){
    const b=node('button',title);b.type='button';b.dataset[key]='';b.disabled=disabled;
    b.addEventListener('click',()=>{if(live()&&!busy&&!b.disabled&&root.contains(b))void action();});
    return b;
  }
  function markerMatches(marker){return marker?.kind==='transition'&&marker.claimId===claimId&&marker.clientId===clientId;}
  async function capabilities(){
    if(!live())throw Error('Panel closed');
    const caps=await client.readCapabilitiesSnapshot();
    if(!live())throw Error('Panel closed');
    if(caps.role!==role||!['claims.read',...requiredCapabilities].every(k=>caps.capabilities.includes(k)))
      throw Object.assign(Error('Claim unavailable'),{status:403,claim:true});
    return {write:caps.capabilities.includes('claims.write'),reopen:caps.capabilities.includes('claims.reopen'),scope:JSON.stringify([caps.accessPolicyVersion,caps.accessPolicy])};
  }
  async function read(){
    const before=await capabilities(),[summary,workflow]=await Promise.all([readSummary(client),client.readWorkflow(claimId)]);
    const caps=await capabilities();
    if(before.scope!==caps.scope||before.write!==caps.write||before.reopen!==caps.reopen)throw changed();
    if(summary.id!==claimId||summary.clientId!==clientId||workflow.id!==claimId||workflow.version!==summary.version
      ||workflow.stage!==summary.stage||workflow.status!==summary.status||new Set(workflow.transitions.map(r=>r.key)).size!==workflow.transitions.length
      ||workflow.transitions.some(row=>row.from!==workflow.stage||!prerequisites(row)))throw changed();
    onSummary(summary);return {...caps,workflow};
  }
  function exact(fresh,old,row){
    const w=fresh.workflow,previous=old.workflow,selected=w.transitions.find(x=>x.key===row.key);
    if(!fresh.write||previous.status==='closed'&&!fresh.reopen)throw Object.assign(Error('Command access changed'),{status:403,commandDenied:true});
    if(!old.write||fresh.scope!==old.scope||w.version!==previous.version||w.workflowVersion!==previous.workflowVersion
      ||w.workflowId!==previous.workflowId||w.stage!==previous.stage||w.status!==previous.status||!selected?.ready||w.status==='closed'&&selected.to==='closed'
      ||selected.to!==row.to||JSON.stringify(selected.requiredDocumentTypes)!==JSON.stringify(row.requiredDocumentTypes))throw changed();
  }
  function paint(){
    if(!live())return;
    body.replaceChildren();root.setAttribute('aria-busy',String(busy));result.setAttribute('role',alert?'alert':'status');
    result.textContent=busy?t('Consultando…','Loading…'):note;
    if(busy)return;
    if(head){
      const w=head.workflow,saved=flow.journal.read(),updatePending=flow.peerPending();
      body.append(node('p',(t('Flujo fijado','Pinned workflow')+' '+w.workflowId+' · '+t('Versión','Version')+' '+w.workflowVersion)),
        node('p',t('Etapa actual','Current stage')+' · '+w.stage+' · '+t('Versión del expediente','Claim version')+' '+w.version));
      if(fenceReview){
        body.append(node('p',t('¿Bloquear el envío pendiente para este expediente? Si ya se guardó, se consultará el resultado.',
          'Block the pending submission for this claim? If it already committed, its result will be retrieved.')),
          button(t('Confirmar bloqueo','Confirm block'),'staffWorkflowConfirmFence',fence),
          button(t('Volver sin bloquear','Back without blocking'),'staffWorkflowCancelFence',()=>{
            fenceReview=false;paint();body.querySelector('[data-staff-workflow-prepare-fence]')?.focus();
          }));
        return;
      }
      if(review){
        const {row}=review;
        body.append(node('p',t('Revisa el cambio de etapa','Review stage change')+' · '+row.from+' → '+row.to));
        if(review.command.reopen)body.append(node('p',t('Motivo de reapertura','Reopening reason')+' · '+review.command.fields.reason));
        const confirmLabel=review.command.reopen?t('Confirmar reapertura','Confirm reopening'):row.to==='closed'?t('Confirmar cierre','Confirm closure'):t('Confirmar cambio de etapa','Confirm stage change');
        body.append(button(confirmLabel,'staffWorkflowConfirm',confirm),
          button(t('Volver al flujo','Back to workflow'),'staffWorkflowCancel',()=>{review=null;note='';paint();focusChoice(row.key);}));
        return;
      }
      if(saved.marker||saved.error||updatePending){
        if(markerMatches(saved.marker)&&head.write&&(!saved.marker.reopen||head.reopen)){
          body.append(button(t('Consultar cambio pendiente','Check pending stage change'),'staffWorkflowRecover',recover));
          if(unknownMarker&&flow.journal.matches(unknownMarker)&&flow.state.outcome==='unknown'){
            body.append(button(t('Revisar bloqueo del envío pendiente','Review blocking pending submission'),'staffWorkflowPrepareFence',()=>{
              if(!flow.journal.matches(unknownMarker))return;
              fenceReview=true;paint();body.querySelector('[data-staff-workflow-confirm-fence]')?.focus();
            }));
          }
        }else body.append(node('p',t('Hay una operación pendiente o el registro local no está disponible.','An operation is pending or the local record is unavailable.')));
      }
      if(!head.write)body.append(node('p',t('Puedes consultar las etapas y sus requisitos.','You can view stages and their requirements.')));
      const reopening=w.status==='closed',rows=w.transitions.filter(row=>!reopening||row.to!=='closed');
      if(!rows.length)body.append(node('p',t('No hay cambios disponibles desde esta etapa.','No transitions are available from this stage.')));
      if(reopening&&rows.length&&!head.reopen)body.append(node('p',t('Tu rol puede consultar este expediente cerrado. Se requiere permiso para reabrirlo.',
        'You can view this closed claim. Reopening requires permission.')));
      for(const row of rows){
        const section=node('div'),closing=row.to==='closed',blocked=!head.write||Boolean(saved.error||saved.marker||updatePending)||!row.ready;
        if(reopening&&(!head.reopen||!head.write)){
          section.append(node('p',t('Etapa de reapertura','Reopening stage')+' · '+row.to));
        }else{
          const label=reopening?t('Revisar reapertura a ','Review reopening to ')+row.to:closing?t('Revisar cierre del expediente','Review claim closure'):t('Revisar paso a ','Review move to ')+row.to;
          const key=reopening?'staffWorkflowReopen':closing?'staffWorkflowClose':'staffWorkflowTransition';
          let reason;
          const b=button(label,key,()=>prepare(row,reason?.value.trim()),blocked||reopening);b.dataset[key]=row.key;
          if(reopening&&!blocked){
            const field=node('label',t('Motivo de reapertura (obligatorio)','Reopening reason (required)'));
            reason=node('textarea');reason.required=true;reason.maxLength=500;reason.dataset.staffWorkflowReopenReason=row.key;
            reason.addEventListener('input',()=>{b.disabled=!reason.value.trim()||reason.value.length>500;});
            field.append(reason);section.append(field);
          }
          section.append(b);
        }
        if(row.requiredDocumentTypes.length)section.append(node('p',t('Documentos requeridos','Required documents')+' · '+row.requiredDocumentTypes.join(', ')));
        if(row.missingDocumentTypes.length)section.append(node('p',t('Faltan documentos limpios','Missing clean documents')+' · '+row.missingDocumentTypes.join(', ')));
        body.append(section);
      }
    }
    body.append(button(t('Actualizar flujo','Refresh workflow'),'staffWorkflowRefresh',load));
  }
  function focusChoice(key){
    const choice=[...body.querySelectorAll('*')].find(n=>[n.dataset.staffWorkflowReopenReason,n.dataset.staffWorkflowTransition,n.dataset.staffWorkflowClose].includes(key)&&!n.disabled);
    choice?.focus();
  }
  async function run(fn){
    if(!live()||busy)return;
    busy=true;alert=false;note='';paint();
    try{await fn();}catch(e){
      if(!live())return;
      review=null;head=null;fenceReview=false;unknownMarker=null;alert=true;
      if(e.status===401){onSessionExpired();return;}
      if(e.commandDenied){
        try{
          const fresh=await read();
          if(!live())return;
          head={...fresh,write:false};note=t('No se pudo autorizar la operación. Puedes consultar el flujo.',
            'The operation could not be authorized. You can view the workflow.');
          return;
        }catch(readError){
          if(!live())return;
          if(readError.status===401){onSessionExpired();return;}
          if([403,404].includes(readError.status)){onClaimAccessLost();return;}
          note=t('No se pudo verificar el acceso al flujo.','Workflow access could not be verified.');return;
        }
      }
      if([403,404].includes(e.status)||e.claim){onClaimAccessLost();return;}
      note=[409,412,422].includes(e.status)?t('El expediente o sus requisitos cambiaron. Actualiza el flujo antes de revisar otro cambio.',
        'The claim or its requirements changed. Refresh the workflow before reviewing another change.'):
        t('No se pudo verificar el cambio. Actualiza el flujo para consultar su estado.','The change could not be verified. Refresh the workflow to check its status.');
    }finally{
      busy=false;
      if(live()){
        paint();
        const focus=review?body.querySelector('[data-staff-workflow-confirm]'):note?result:heading;
        focus.focus();
      }
    }
  }
  function load(){return run(async()=>{review=null;unknownMarker=null;fenceReview=false;head=await read();});}
  function prepare(row,reason){
    const old=head,reopen=old.workflow.status==='closed';
    if(reopen&&(typeof reason!=='string'||!reason||reason.length>500))return;

    return run(async()=>{
      const fresh=await read();exact(fresh,old,row);
      if(flow.pending())throw changed();
      head=fresh;review={row,command:prepareClaimCommand({kind:'transition',claimId,clientId,version:fresh.workflow.version,
        reopen,fields:{transitionKey:row.key,...(reopen?{reason}:{})}}),key:crypto.randomUUID()};
    });
  }
  function confirm(){
    const selected=review,old=head;
    return run(async()=>{
      const fresh=await read();exact(fresh,old,selected.row);
      const writer={transition:async(...args)=>{
        let ack;
        try{ack=await client.transition(...args);}catch(e){
          if([403,404].includes(e.status))throw Object.assign(Error('Command access changed'),{status:e.status,commandDenied:true});
          throw e;
        }
        if(ack.stage!==selected.row.to||ack.status!==(selected.row.to==='closed'?'closed':'open')||ack.version!==selected.command.version+1)throw Error('Unverified command result');
        return ack;
      }};
      await flow.write(writer,selected.command,selected.key,live);
      review=null;head=await read();note=selected.command.reopen?t('Expediente reabierto.','Claim reopened.'):selected.row.to==='closed'?t('Expediente cerrado.','Claim closed.'):t('Cambio de etapa guardado.','Stage change saved.');
    });
  }
  function recover(){return resolve(false);}
  function fence(){
    if(!fenceReview||!unknownMarker||!flow.journal.matches(unknownMarker)||flow.state.outcome!=='unknown')return;
    return resolve(true);
  }
  function resolve(cancel){
    const saved=cancel?unknownMarker:flow.journal.read().marker;
    if(!markerMatches(saved))return;
    return run(async()=>{
      const fresh=await read();if(!fresh.write||saved.reopen&&!fresh.reopen)throw Object.assign(Error('Command access changed'),{status:403,commandDenied:true});
      let outcome;
      const observedSdk={...sdk,
        cancelIntent:async(...args)=>{const response=await sdk.cancelIntent(...args);outcome=response.state;return response;},
      };
      unknownMarker=null;fenceReview=false;
      if(!await flow.resolve(client,observedSdk,cancel,()=>live()&&flow.journal.matches(saved))){
        if(flow.state.denialStatus)throw Object.assign(Error('Claim denied'),{status:flow.state.denialStatus,commandDenied:true});
        if(!cancel&&flow.state.outcome==='unknown'&&flow.journal.matches(saved))unknownMarker=saved;
        note=t('El resultado del intento sigue sin confirmarse.','The result of this attempt is still unconfirmed.');
      }else if(outcome==='cancelled')note=t('El envío pendiente quedó bloqueado.','The pending submission was blocked.');
      else note=t('Resultado del intento verificado.','Attempt result verified.');
      head=await read();
    });
  }
  void load();
  return {dispose(){disposed=true;flow.dispose();root.remove();}};
}
