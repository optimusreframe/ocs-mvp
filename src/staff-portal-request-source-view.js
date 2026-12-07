import{currentStaffPortalRequestSource,loadStaffPortalRequestSource}from'./staff-portal-request-source.js';
import {appendPortalRequestSourceFields} from './staff-source-read-fields.js';
import{captureStaffHomeClaimFocus}from'./staff-home-claim-focus.js';
import{bindStaffSourceLanguage}from'./staff-source-language.js';
export function renderStaffPortalRequestSource(context,doc=globalThis.document){
 const state=currentStaffPortalRequestSource(context);if(!state)return null;
 const scope=context.staffClaimDetailReadIdentity,row=state.record,section=doc.createElement('section');section.className='ocs-staff-note ocs-staff-portal-request-source';section.dataset.portalTranslate='off';section.dataset.portalRequestSourceId=state.id;
 const el=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n},own=()=>section.isConnected!==false&&context.staffClaimDetailReadIdentity===scope&&currentStaffPortalRequestSource(context)===state;
 const localize=bindStaffSourceLanguage(section,()=>own()&&state.record===row,doc),text=(tag,en,es)=>localize(el(tag),language=>language==='en'?en:es);
 const heading=row?el('h4',row.title):text('h4','Source Portal request','Solicitud Portal fuente');heading.tabIndex=-1;heading.dataset.portalRequestSourceHeading='';heading.dataset.portalRequestSourceId=state.id;section.append(heading);
 if(state.loading){const n=text('p','Reading the Portal request…','Leyendo la solicitud Portal…');n.setAttribute('role','status');section.append(n)}
 if(state.error){const copy=state.error==='changed'?['The request or its Claim changed. Refresh before continuing.','La solicitud o su claim cambió. Actualiza antes de continuar.']:state.error==='denied'?['Portal request access changed. Verify permissions.','El acceso a solicitudes Portal cambió. Verifica los permisos.']:['The Portal request could not be read. Retry.','No se pudo leer la solicitud Portal. Reintenta.'];const n=text('p',...copy);n.setAttribute('role','alert');section.append(n)}
 if(row){appendPortalRequestSourceFields({section,row,el,text,localize});}
 const refresh=text('button','Refresh source Portal request','Actualizar solicitud Portal fuente');refresh.type='button';refresh.className='btn sm';refresh.dataset.portalRequestSourceRefresh=state.id;refresh.disabled=Boolean(state.loading||scope.pending?.());refresh.addEventListener('click',async()=>{if(!own()||refresh.disabled||scope.pending?.())return;const focus=captureStaffHomeClaimFocus(doc,{selector:'[data-portal-request-source-refresh]'});try{await loadStaffPortalRequestSource(context,state.id);focus.finish(()=>context.staffClaimDetailReadIdentity===scope&&currentStaffPortalRequestSource(context)?.id===state.id,context.staffAuthGate??section.parentNode)}finally{focus.cancel()}});section.append(refresh);return section;
}
