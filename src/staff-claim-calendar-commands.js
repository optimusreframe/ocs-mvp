import {calendarInputToUtc} from './calendar-time.js';
import {createAgencyCalendarCommands} from './agency-calendar-commands.js';
import {createCalendarCommandJournal} from './calendar-command-journal.js';
import {renderAgencyCalendarCommandPanel} from './agency-calendar-command-panel.js';
import {createStaffClaimCapabilityClient} from './staff-claim-capability-client.js';
import {createStaffClaimPolicyObserver} from './staff-claim-policy-receipt.js';
import {readCalendarCreationJournal} from './staff-calendar-creation-journal.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';
import {staffClaimCustomValuesPending} from './staff-claim-custom-values-state.js';
import {captureReplacementFocus} from './task-mutation-focus.js';
import {withStaffHomeClaimDefaultFocus} from './staff-home-claim-focus.js';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const fingerprint=s=>JSON.stringify([s.role,s.accessPolicyVersion,Object.entries(s.accessPolicy??{}).sort()]);
const changed=()=>Object.assign(Error('The Claim Calendar context changed.'),{code:'changed'});

export function staffClaimCalendarCommands(context,{doc=globalThis.document,autoStart=true}={}){
 const core=context.staffClaimDetailReadIdentity,auth=context.staffAuthSession?.snapshot,agency=auth?.selectedAgency,claimId=context.staffClaimsDetail?.id;
 if(!core?.current?.()||!agency||![agency.agencyId,agency.membershipId,claimId].every(uuid))return null;
 if(core.calendarCommands?.current())return core.calendarCommands;
 if(!context.staffCapabilitiesVerified||!context.staffCalendarRead)return null;
 core.calendarCommands?.dispose();
 const identity={agencyId:agency.agencyId,membershipId:agency.membershipId,role:agency.role},generation=context.staffClaimsGeneration;
 let disposed=false,epoch=0,verified=false,checking=false,caps=[],receipt=null,civil=null,clientPromise=null,frame=0,root=null,status='unverified',zoneRetired=false,commands;
 const current=()=>!disposed&&globalThis.document===doc&&context.staffClaimDetailReadIdentity===core&&core.current()&&context.staffAuthSession?.snapshot===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&Object.entries(identity).every(([k,v])=>agency[k]===v)&&context.staffClaimsGeneration===generation&&context.staffClaimsDetail?.id===claimId&&context.staffClaimsView==='detail';
 const getStorage=()=>context.staffCalendarCreationStorage??globalThis.sessionStorage;
 const journal=createCalendarCommandJournal({getContext:()=>context.staffAuthSession.snapshot,getStorage,isCurrent:current});
 const foreign=()=>{const s=journal.read();return Boolean(s.marker&&s.marker.claimId!==claimId)};
 const readable=()=>current()&&!checking&&verified&&Boolean(civil)&&context.staffCapabilitiesVerified&&context.staffCalendarRead&&caps.includes('claims.read')&&caps.includes('calendar.read')&&!foreign();
 const writable=()=>readable()&&context.staffCalendarWrite&&caps.includes('calendar.write');
 function beginRender(){const active=doc.activeElement,key=active?.dataset?.calFocus,calendarKey=active?.dataset?.calendarFocusKey,selection=typeof active?.selectionStart==='number'?[active.selectionStart,active.selectionEnd]:null,panel=()=>root?.closest?.('[data-calendar-focus-panel]')??root;if(!current()||(!key&&!calendarKey)||!panel()?.contains(active))return()=>false;const focus=captureReplacementFocus(doc,active,current,()=>key?[...(root?.querySelectorAll('[data-cal-focus]')??[])].find(n=>n.dataset.calFocus===key&&!n.disabled):[...(panel()?.querySelectorAll('[data-calendar-focus-key]')??[])].find(n=>n.dataset.calendarFocusKey===calendarKey&&!n.disabled));return()=>{try{return withStaffHomeClaimDefaultFocus(doc,()=>{const restored=focus.restore();if(restored&&selection)try{doc.activeElement.setSelectionRange(...selection)}catch{}return restored})}finally{focus.dispose()}}}
 const emit=()=>{if(!current())return;const finish=beginRender();try{withStaffHomeClaimDefaultFocus(doc,()=>context.renderStaffAuthGate())}finally{finish()}};
 function retire(reason){if(reason==='zoneChanged'){zoneRetired=true;context.staffCalendarFormOpen=false;context.staffCalendarEditing=null;context.staffCalendarFormDraft=null;context.staffCalendarError=doc.documentElement.lang==='es'?'Cambió la zona horaria de la agencia. Verifica el acceso y prepara las fechas de nuevo.':'The agency timezone changed. Verify access and enter the dates again.'}epoch++;verified=false;checking=false;caps=[];receipt=null;civil=null;status=reason;commands?.reset();emit()}
 async function sdk(){if(!current())throw changed();if(!clientPromise)clientPromise=(async()=>{const base=await context.staffClaimsClientForSession();if(!current())throw changed();return createStaffClaimCapabilityClient(base,{current,role:identity.role,observeSnapshot:createStaffClaimPolicyObserver(context,{current,agencyId:identity.agencyId,clientId:context.staffClaimsDetail.clientId,claimId})})})();const client=await clientPromise;if(!current())throw changed();return client}
 const scoped={};
 for(const method of ['readCalendarEvent','readCalendarWriteIntent','cancelCalendarWriteIntent','updateCalendarEvent','completeCalendarReminder','cancelCalendarEvent'])scoped[method]=async(parent,...args)=>{if(parent!==claimId||!current())throw changed();const client=await sdk();if(!current())throw changed();return client[method](parent,...args)};
 async function authority(token){if(!current()||token!==epoch)return false;const snapshot=await(await sdk()).readCapabilitiesSnapshot();if(!current()||token!==epoch)return false;
  if(snapshot.role!==identity.role||!Array.isArray(snapshot.capabilities)||!snapshot.accessPolicy||!Number.isSafeInteger(snapshot.accessPolicyVersion)){retire('changed');return false}
  const next=fingerprint(snapshot);if(receipt!==null&&next!==receipt){retire('changed');return false}
  if(receipt===null){receipt=next;caps=[...snapshot.capabilities]}else{const lost=caps.filter(k=>!snapshot.capabilities.includes(k));caps=caps.filter(k=>snapshot.capabilities.includes(k));if(lost.some(k=>['claims.read','calendar.read','calendar.write'].includes(k))){commands.reset();status='changed';emit()}}
  return true;
 }
 async function readCivil(token){const value=await(await(await sdk()).calendar()).context('events');if(!current()||token!==epoch)return false;if(civil&&(civil.timeZone!==value.timeZone||civil.settingsVersion!==value.settingsVersion)){retire('zoneChanged');return false}civil=value;return true}
 const captureAuthority=()=>readable()?{epoch,receipt,civil:{...civil}}:null;
 async function checkAuthority(proof,{write=false}={}){const active=()=>proof&&current()&&proof.epoch===epoch&&readable()&&(!write||writable())&&proof.receipt===receipt&&proof.civil.timeZone===civil.timeZone&&proof.civil.settingsVersion===civil.settingsVersion;if(!active()||!await authority(proof.epoch)||!active()||!await readCivil(proof.epoch)||!active()||!await authority(proof.epoch))return false;return active()}
 commands=createAgencyCalendarCommands({client:scoped,getContext:()=>context.staffAuthSession.snapshot,getStorage,current,canRead:readable,canWrite:writable,captureAuthority,checkAuthority,onChange:emit,
  peerPending(){const creation=readCalendarCreationJournal(context);return Boolean(context.staffCalendarSaving||context.staffCalendarPendingMutation||context.staffCalendarFormOpen||creation.marker||creation.error||staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))},
  onError(error){if(!current())return;if(error.status===401){retire('changed');void context.staffAuthSession.inspect?.().then(()=>context.renderStaffAuthGate());return}if([403,404].includes(error.status)){retire('changed');context.redactStaffCalendarAfterDeniedRead?.('El acceso al calendario cambió; vuelve a abrir el expediente.')}},
  async onResolved(){if(!current())return;context.staffCalendarLoading=false;await context.loadStaffClaimCalendar();if(current())context.refreshStaffActivity?.()}
 });
 const api={current,commands,beginRender,formatDate(value){if(!current()||!civil)return doc.documentElement.lang==='es'?'Verificando zona horaria…':'Verifying timezone…';return new Intl.DateTimeFormat(doc.documentElement.lang==='es'?'es':'en',{timeZone:civil.timeZone,dateStyle:'medium',timeStyle:'short'}).format(new Date(value))+' · '+civil.timeZone},blocksCreation:()=>current()&&commands.blocksCreation(),
  view(){return{...commands.view(),verified,checking,status,civil:current()&&civil?{...civil}:null,foreignPending:foreign()}},
  async prepareCreationTime(values){if(!writable()||commands.blocksCreation())throw changed();const proof=captureAuthority();if(!proof||!await checkAuthority(proof,{write:true})||!current()||commands.blocksCreation())throw changed();let startsAt,endsAt;try{startsAt=calendarInputToUtc(values.startsAt,proof.civil.timeZone);endsAt=calendarInputToUtc(values.endsAt,proof.civil.timeZone)}catch{throw Object.assign(Error(doc.documentElement.lang==='es'?'La hora no existe o no es válida en la zona de la agencia.':'The time does not exist or is invalid in the agency timezone.'),{code:'invalid'})}if(Date.parse(endsAt)<=Date.parse(startsAt))throw Object.assign(Error(doc.documentElement.lang==='es'?'La hora final debe ser posterior a la inicial.':'The end time must follow the start time.'),{code:'invalid'});if(!await checkAuthority(proof,{write:true})||!current()||commands.blocksCreation())throw changed();return{fields:Object.freeze({startsAt,endsAt}),proof}},
  async checkCreationAuthority(proof){return Boolean(current()&&!commands.blocksCreation()&&await checkAuthority(proof,{write:true})&&current()&&!commands.blocksCreation())},
  async verify(){if(!current()||checking)return false;commands.reset();epoch++;const token=epoch;verified=false;receipt=null;civil=null;caps=[];checking=true;status='';emit();try{if(!await authority(token)||!current()||token!==epoch||!await readCivil(token)||!await authority(token)||!current()||token!==epoch)return false;verified=true;if(zoneRetired){zoneRetired=false;context.staffCalendarError='';await context.loadStaffClaimCalendar();if(!current()||token!==epoch)return false}return true}catch(error){if(current()&&token===epoch){status='changed';verified=false}return false}finally{if(current()&&token===epoch){checking=false;emit()}}},
  render(parent){frame++;const owner=frame,host=doc.createElement('section');host.className='staff-agency-calendar staff-claim-calendar-command-host';host.dataset.portalTranslate='off';root=host;const uiCurrent=()=>current()&&frame===owner&&root===host;
   const button=doc.createElement('button');button.type='button';button.className='btn';button.dataset.calFocus='command:verify';button.disabled=checking;button.textContent=doc.documentElement.lang==='es'?'Verificar acceso a cambios':'Verify change access';button.addEventListener('click',()=>{if(uiCurrent()&&button.isConnected!==false&&!button.disabled)void api.verify()});host.append(button);
   const state=api.view();if(state.status||state.foreignPending||core.retiredWriteCapabilities?.has('calendar.write')){const note=doc.createElement('p');note.setAttribute('role','status');const es=doc.documentElement.lang==='es';note.textContent=state.foreignPending?(es?'Hay un cambio pendiente de otro calendario. Abre su claim o el calendario de agencia para resolverlo.':'Another Calendar has a pending change. Open its Claim or the agency calendar to resolve it.'):core.retiredWriteCapabilities?.has('calendar.write')?(es?'El permiso de escritura se retiró. Reabre el claim para volver a verificarlo; los intentos pendientes siguen disponibles según tu acceso actual.':'Write access was retired. Reopen the Claim to verify it again; pending attempts remain available under your current access.'):(es?'Verifica el acceso y la zona horaria antes de cambiar eventos.':'Verify access and timezone before changing events.');host.append(note)}
   const rendered=renderAgencyCalendarCommandPanel({doc,controller:{current,commands},state:{commands:state},current:uiCurrent,id:'ocs-claim-calendar-'+claimId,root:host,getRoot:()=>root});host.append(rendered.section);parent.append(host);
   return{formatDate:api.formatDate,detailButtons(record){return record.claimId===claimId?rendered.detailButtons(record):[]}};
  },
  dispose(){disposed=true;observer?.disconnect();epoch++;commands.reset();root=null;clientPromise=null}
 };
 const Observer=doc.defaultView?.MutationObserver??globalThis.MutationObserver,observer=typeof Observer==='function'?new Observer(emit):null;observer?.observe(doc.documentElement,{attributes:true,attributeFilter:['lang']});
 core.calendarCommands=Object.freeze(api);if(autoStart)queueMicrotask(()=>{if(current())void api.verify()});return core.calendarCommands;
}
