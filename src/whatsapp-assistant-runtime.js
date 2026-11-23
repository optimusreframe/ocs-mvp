let viewPromise=null;
let assistantView=null;
let assistantInstance=null;
let assistantRoot=null;

export function refreshAfterClaimNoteSave(refresh,scope){try{refresh?.(scope);return false}catch{return true}}

export async function mountWhatsAppAssistant({screen,agencyId,role,language,devMode,actor,capabilityStatus,hasCapability,canWrite,claims=[],loadClaims,request,approvals,applyLocalWhatsAppTaskProposal,onClaimNoteSaved,go}={}){
  if(!screen||!screen.isConnected||document.querySelector('.screen.active')!==screen)return;
  if(!viewPromise)viewPromise=import('./whatsapp-assistant-demo.js').then(module=>{assistantView=module;return module}).catch(error=>{viewPromise=null;throw error});
  await viewPromise;
  if(!screen.isConnected||document.querySelector('.screen.active')!==screen)return;
  if(!assistantRoot||assistantRoot.parentElement!==screen){assistantRoot=document.createElement('div');assistantRoot.dataset.whatsappAssistantRoot='';screen.append(assistantRoot);assistantInstance=null}
  let jump=screen.querySelector('[data-whatsapp-assistant-jump]');
  if(!jump){const actions=screen.querySelector('.screenhead .actions')||screen.querySelector('.screenhead');if(actions){jump=document.createElement('button');jump.type='button';jump.className='btn sm';jump.dataset.whatsappAssistantJump='';jump.textContent='WhatsApp Agent · Demo';jump.setAttribute('aria-label','Ir a WhatsApp Agent · Demo');jump.addEventListener('click',()=>assistantRoot.scrollIntoView({behavior:'smooth',block:'start'}));actions.append(jump)}}
  if(!assistantInstance)assistantInstance=assistantView.createWhatsAppAssistantDemo({root:assistantRoot,agencyId,onCreateTaskProposal:payload=>currentContext().onCreateTaskProposal?.(payload),onCreateClaimNote:payload=>currentContext().onCreateClaimNote?.(payload),onApplyLocalTaskProposal:proposal=>currentContext().onApplyLocalTaskProposal?.(proposal),onOpenApprovals:button=>currentContext().onOpenApprovals(button),onOpenTasks:button=>currentContext().onOpenTasks(button)});
  else assistantInstance.setAgency(agencyId);
  const currentContext=()=>{
    const apiReady=Boolean(devMode&&actor&&capabilityStatus==='ready');
    const apiCanDraft=Boolean(apiReady&&hasCapability?.('approvals.write')&&hasCapability?.('tasks.write'));
    const apiCanRecordCheckNotice=Boolean(apiReady&&hasCapability?.('notes.write')&&hasCapability?.('claims.read')&&canWrite?.('notes.write'));
    const roleCanDraft=['Admin','Adjuster','Assistant'].includes(role);
    const canApplyLocalTaskProposal=Boolean(!apiReady&&role==='Admin'&&hasCapability?.('tasks.read')&&canWrite?.('tasks.write')&&typeof applyLocalWhatsAppTaskProposal==='function');
    return {
      role,language,actor,claims,localOnly:!apiReady,
      canDraft:roleCanDraft&&(!apiReady||apiCanDraft),
      canRecordCheckNotice:apiCanRecordCheckNotice,
      canApplyLocalTaskProposal,
      canNotify:['Admin','Adjuster','Assistant'].includes(role),
      onLoadClaims:apiReady?async()=>{await loadClaims?.();return approvals?.claimsActor===actor?approvals.claims:[]}:null,
      onCreateClaimNote:apiCanRecordCheckNotice?async({claimId,title,body,idempotencyKey})=>{if(!canWrite?.('notes.write')||!hasCapability?.('claims.read'))throw new Error('Tu rol demo no puede escribir notas en expedientes.');const result=await request(`/v1/claims/${encodeURIComponent(claimId)}/notes`,{method:'POST',headers:{'content-type':'application/json','idempotency-key':idempotencyKey},body:JSON.stringify({title,body,classification:'internal'})});const localProjectionRefreshFailed=refreshAfterClaimNoteSave(onClaimNoteSaved,{agencyId,claimId,noteId:result.body?.id});return {...result.body,localProjectionRefreshFailed}}:null,
      onCreateTaskProposal:apiCanDraft?async({title,claimId,priority,dueDays,message})=>{
        if(!canWrite?.('approvals.write')||!canWrite?.('tasks.write'))throw new Error('Tu rol demo no puede proponer tareas desde este grupo.');
        const result=await request('/v1/approvals',{method:'POST',headers:{'content-type':'application/json','idempotency-key':crypto.randomUUID()},body:JSON.stringify({actionType:'ai_proposal',title:`WhatsApp · ${title}`.slice(0,200),summary:'Borrador sugerido por el agente sintético del grupo. Debe revisarlo otra persona antes de crear una tarea; no se consultó WhatsApp ni se llamó un modelo.',claimId,preview:{modelLabel:'Agente de grupo · simulación local',actionScope:'internalTask',taskPriority:priority,taskDueInDays:dueDays,details:`Mensaje ficticio de ${message.sender} · ${message.claimReference}\n\n${message.body}\n\nNada se envió a WhatsApp.`}})});
        return result.body;
      }:null,
      onApplyLocalTaskProposal:canApplyLocalTaskProposal?proposal=>applyLocalWhatsAppTaskProposal(proposal):null,
      onOpenApprovals:button=>{if(!approvals)return;approvals.view='proposals';approvals.loaded=false;approvals.actor=actor;go?.('approvals',button)},
      onOpenTasks:button=>go?.('tasks',button),
    };
  };
  assistantInstance.render(currentContext());
}
