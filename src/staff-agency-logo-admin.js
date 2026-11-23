import {bindStaffInterfaceLanguageLabel as bind} from './staff-interface-language-control.js';
import {createAgencyLogoJournal,createAgencyLogoBarrier,sendAgencyLogoIntent,recoverAgencyLogoIntent} from './agency-logo-journal.js';

const unavailable=()=>Object.assign(Error('Logo operation unavailable.'),{code:'AGENCY_LOGO_EDITOR_UNAVAILABLE'});
const assetRef=asset=>({assetId:asset.id,assetVersion:asset.version,sha256:asset.sha256});
export function createStaffAgencyLogoAdmin({client,agencyId,membershipId,current,canWrite=()=>true,getStorage=()=>globalThis.sessionStorage,onStateChange=()=>{},onDenied=()=>{},onVersion=()=>{},newKey=()=>globalThis.crypto.randomUUID()}={}){
 if(!client||typeof client.readAgencyLogoContext!=='function'||typeof client.agencyLogo!=='function'||typeof current!=='function')throw TypeError('A current authenticated logo client is required.');
 const state={ready:false,busy:false,current:null,candidate:null,lifecycle:null,pending:null,storageError:false,error:'',message:'',outcome:null};
 let retired=false,epoch=0,sdk=null,journal=null,barrier=null,initializing=null,reviewMarker=null;
 const allowed=fn=>{try{return fn()===true;}catch{return false;}};
 function dispose(){if(retired)return;retired=true;epoch++;sdk?.dispose();barrier?.release();state.ready=false;state.busy=false;state.current=state.candidate=state.lifecycle=state.pending=state.outcome=reviewMarker=null;state.error=state.message='';}
 function live(){if(retired)return false;if(!allowed(current)){dispose();return false;}return true;}
 const writable=()=>live()&&allowed(canWrite)&&live();
 function sameReview(marker){return Boolean(reviewMarker&&marker&&marker.type==='creation'&&marker.createdAt===reviewMarker.createdAt&&Object.keys(reviewMarker.reference).every(k=>marker.reference[k]===reviewMarker.reference[k]));}
 function pending(){if(!journal)return;const s=journal.read();state.storageError=Boolean(s.error);state.pending=s.marker;if(reviewMarker&&!sameReview(s.marker)){state.candidate=state.lifecycle=state.outcome=reviewMarker=null;}}
 function snapshot(){if(live())pending();const can=writable(),other=barrier?.otherActive()??false,active=live();return Object.freeze({...state,retired:!active,writable:active&&can,otherActive:active&&other,review:reviewing()});}
 function emit(){if(live())onStateChange(snapshot());}
 function setCurrent(value){if(!live())throw unavailable();state.current=value;onVersion(value.settingsVersion);if(!live())throw unavailable();}
 function reviewing(){return Boolean(sameReview(state.pending)&&state.outcome==='committed'&&state.candidate);}
 function blocked(){if(!live())return true;pending();return !state.ready||state.busy||state.storageError||Boolean(state.pending&&!reviewing())||Boolean(barrier?.otherActive());}
 function fail(error){if(!live())return;state.error=[401,403].includes(error?.status)?'Se ocultó el logo. Verifica el acceso para continuar.':state.storageError?'No se pudo verificar la recuperación guardada. No se enviarán cambios.':state.pending?'La operación no está confirmada. Consulta su resultado o cancélala antes de otra operación.':'No se pudo completar la operación del logo. Vuelve a consultar el estado antes de continuar.';if([401,403].includes(error?.status)){sdk?.dispose();state.ready=false;state.current=state.candidate=state.lifecycle=null;onDenied(error);}}
 async function initialize(){
  if(!live())return false;if(initializing)return initializing;if(state.ready){pending();emit();return true;}
  const own=++epoch;state.busy=true;state.error='';emit();
  initializing=(async()=>{try{
   const context=await client.readAgencyLogoContext(membershipId,{current:live});if(!live()||epoch!==own)return false;
   if(context.agencyId!==agencyId||context.membershipId!==membershipId||context.role!=='agency_admin')throw unavailable();
   const created=await client.agencyLogo({actorId:context.actorId,membershipId:context.membershipId,current:live,writable});if(!live()||epoch!==own){created.dispose();return false;}sdk=created;
   journal=createAgencyLogoJournal({agencyId,actorId:context.actorId,membershipId:context.membershipId,current:live,writable,getStorage});barrier=createAgencyLogoBarrier(journal);pending();
   const value=await sdk.readCurrent();if(!live()||epoch!==own)return false;setCurrent(value);state.ready=true;
   if(state.storageError)fail(unavailable());else if(state.pending)state.message='Hay una operación anterior pendiente. No se reenviará automáticamente.';
   return true;
  }catch(error){if(live()&&epoch===own){sdk?.dispose();sdk=null;state.ready=false;fail(error);}return false;}
  finally{if(live()&&epoch===own){state.busy=false;initializing=null;emit();}}})();return initializing;
 }
 async function run(action,{write=false,recovery=false,review=false}={}){
  if(!live()||!state.ready||state.busy||write&&!writable())return false;
  pending();if(state.storageError||!recovery&&state.pending&&!(review&&reviewing())||recovery&&!state.pending||barrier.otherActive()){emit();return false;}
  const own=++epoch,m=state.pending;if(!barrier.acquire(()=>live()&&epoch===own,{marker:m}))return false;
  state.busy=true;state.error='';state.message='';emit();
  const valid=()=>live()&&epoch===own&&barrier.owned();
  try{await action(valid,m);if(!valid())return false;pending();return true;}
  catch(error){if(valid()){pending();fail(error);}return false;}
  finally{barrier.release();if(live()&&epoch===own){state.busy=false;pending();emit();}}
 }
 function terminal(marker,result){
  if(marker.type==='creation'){state.outcome=result.state;if(result.state==='cancelled')state.candidate=state.lifecycle=reviewMarker=null;if(result.state==='committed'){reviewMarker=marker;state.candidate=result.asset;state.lifecycle=null;}}
  else{state.outcome=result.outcome.state;setCurrent(result.current);}
  const terminalState=marker.type==='creation'?result.state:result.outcome.state;
  if(['committed','cancelled'].includes(terminalState)){if(marker.type!=='creation'||terminalState!=='committed')journal.retire(marker,result,barrier);state.message=terminalState==='cancelled'?'La operación quedó cancelada. No se ha deshecho ninguna publicación anterior.':marker.type==='creation'?'Logo registrado en cuarentena. Consulta el análisis antes de publicarlo.':'Resultado confirmado. El estado actual se muestra por separado.';}
  else state.message=terminalState==='committed_unavailable'?'El registro existe, pero su archivo no está disponible. La recuperación permanece bloqueada.':'La operación sigue sin confirmar. No se enviará otra intención.';
 }
 async function upload(file){return run(async valid=>{
  state.candidate=state.lifecycle=state.outcome=null;
  if(!file||!Number.isSafeInteger(file.size)||file.size<8||file.size>262144||typeof file.arrayBuffer!=='function')throw unavailable();
  setCurrent(await sdk.readCurrent());if(!valid())throw unavailable();
  let bytes,prepared,timer;const reading=Promise.resolve().then(()=>file.arrayBuffer()).then(buffer=>{if(!(buffer instanceof ArrayBuffer)||buffer.byteLength!==file.size||!valid()){if(buffer instanceof ArrayBuffer)new Uint8Array(buffer).fill(0);throw unavailable();}return new Uint8Array(buffer);});
  try{bytes=await Promise.race([reading,new Promise((_,reject)=>{timer=setTimeout(()=>reject(unavailable()),5000);})]);if(!valid())throw unavailable();prepared=await sdk.prepareCreation({key:newKey(),settingsVersion:state.current.settingsVersion,bytes});if(!valid())throw unavailable();const marker=journal.retain({type:'creation',reference:prepared},barrier);const result=await sendAgencyLogoIntent({sdk,journal,barrier,marker,prepared});if(!valid())throw unavailable();terminal(marker,result);}
  finally{clearTimeout(timer);bytes?.fill(0);if(prepared)sdk.releaseCreation(prepared);}
 },{write:true});}
 async function refresh(){return run(async valid=>{const value=await sdk.readCurrent();if(!valid())throw unavailable();setCurrent(value);state.message='Estado del logo actualizado. La disponibilidad del archivo no se verifica en esta lectura.';},{review:true});}
 async function scan(){return run(async valid=>{if(!state.candidate)throw unavailable();const result=await sdk.readScanLifecycle(assetRef(state.candidate));if(!valid())throw unavailable();state.lifecycle=result;state.message=result.reviewEligible?'Análisis limpio. Puedes revisar y publicar el logo.':'El logo aún no está listo para publicación. No se inicia ningún análisis desde esta pantalla.';},{review:true});}
 async function command(kind){return run(async(valid,prior)=>{
  const value=await sdk.readCurrent();if(!valid())throw unavailable();setCurrent(value);
  const asset=kind==='publish'?state.candidate:state.current.asset;if(!asset)throw unavailable();
  if(kind==='publish'){const lifecycle=await sdk.readScanLifecycle(assetRef(asset));if(!valid())throw unavailable();state.lifecycle=lifecycle;if(!lifecycle.reviewEligible)throw unavailable();}
  if(!writable()||!valid())throw unavailable();
  const ref=sdk.prepareCommand({kind,key:newKey(),settingsVersion:state.current.settingsVersion,...assetRef(asset)});const marker=prior?journal.advance(prior,{state:'committed',asset:state.candidate},{type:'command',reference:ref},barrier):journal.retain({type:'command',reference:ref},barrier);reviewMarker=null;state.candidate=state.lifecycle=state.outcome=null;const result=await sendAgencyLogoIntent({sdk,journal,barrier,marker});if(!valid())throw unavailable();terminal(marker,result);
 },{write:true,review:kind==='publish'});}
 async function recover(cancel=false){return run(async(valid,marker)=>{const result=await recoverAgencyLogoIntent({sdk,journal,barrier,marker,cancel});if(!valid())throw unavailable();terminal(marker,result);},{write:cancel,recovery:true});}
 async function discard(){return run(async(valid,marker)=>{if(marker.type!=='creation')throw unavailable();const result=await recoverAgencyLogoIntent({sdk,journal,barrier,marker});if(!valid()||result.state!=='committed')throw unavailable();journal.retire(marker,result,barrier);state.candidate=state.lifecycle=state.outcome=null;state.message='Revisión descartada. El archivo privado no se elimina: conserva su política de retención.';},{write:true,recovery:true});}
 return Object.freeze({initialize,snapshot,blocked,upload,refresh,scan,publish:()=>command('publish'),retire:()=>command('retire'),lookup:()=>recover(false),cancel:()=>recover(true),discard,dispose});
}

/** Stable nodes: status changes never rebuild profile inputs or the file picker. */
export function createStaffAgencyLogoView({controller,document=globalThis.document}={}){
 const english={"Logo del Portal": "Portal logo", "PNG estático de hasta 256 KiB y 1024 × 1024 píxeles. Registrar mantiene el archivo privado en cuarentena; publicar es una acción independiente.": "Static PNG up to 256 KiB and 1024 × 1024 pixels. Registration keeps the file private in quarantine; publishing is a separate action.", "Archivo PNG": "PNG file", "Volver a verificar logo": "Verify logo access again", "Registrar logo": "Register logo", "Consultar estado del logo": "Check logo status", "Consultar análisis": "Check scan status", "Publicar logo": "Publish logo", "Retirar publicación": "Retire publication", "Descartar revisión del archivo": "Discard file review", "Consultar operación pendiente": "Check pending operation", "Cancelar operación pendiente": "Cancel pending operation", "Consultando o guardando logo…": "Reading or saving logo…", "Verificando acceso al logo…": "Verifying logo access…", "Las acciones de publicación requieren confirmación del servidor.": "Publishing actions require server confirmation.", "Se ocultó el logo. Verifica el acceso para continuar.": "The logo is hidden. Verify access to continue.", "No se pudo verificar la recuperación guardada. No se enviarán cambios.": "Saved recovery could not be verified. No changes will be sent.", "La operación no está confirmada. Consulta su resultado o cancélala antes de otra operación.": "The operation is unconfirmed. Check its result or cancel it before starting another operation.", "No se pudo completar la operación del logo. Vuelve a consultar el estado antes de continuar.": "The logo operation could not be completed. Check its status before continuing.", "Hay una operación anterior pendiente. No se reenviará automáticamente.": "An earlier operation is pending. It will not be sent again automatically.", "La operación quedó cancelada. No se ha deshecho ninguna publicación anterior.": "The operation is cancelled. No earlier publication has been undone.", "Logo registrado en cuarentena. Consulta el análisis antes de publicarlo.": "Logo registered in quarantine. Check the scan before publishing.", "Resultado confirmado. El estado actual se muestra por separado.": "Result confirmed. Current status is shown separately.", "El registro existe, pero su archivo no está disponible. La recuperación permanece bloqueada.": "The registration exists, but its file is unavailable. Recovery remains blocked.", "La operación sigue sin confirmar. No se enviará otra intención.": "The operation remains unconfirmed. No other operation will be sent.", "Estado del logo actualizado. La disponibilidad del archivo no se verifica en esta lectura.": "Logo status updated. This read does not verify file availability.", "Análisis limpio. Puedes revisar y publicar el logo.": "Clean scan. You may review and publish the logo.", "El logo aún no está listo para publicación. No se inicia ningún análisis desde esta pantalla.": "The logo is not ready for publication. This screen does not start scans.", "Revisión descartada. El archivo privado no se elimina: conserva su política de retención.": "Review discarded. The private file is not deleted; its retention policy still applies."};
 const copy=(n,text)=>bind(n,{es:text,en:english[text]??text},document);
 const node=(tag,text='')=>{const n=document.createElement(tag);if(text)copy(n,text);return n;};
 const root=node('section');root.className='staff-agency-branding';root.dataset.agencyLogoEditor='';root.append(node('h3','Logo del Portal'),node('p','PNG estático de hasta 256 KiB y 1024 × 1024 píxeles. Registrar mantiene el archivo privado en cuarentena; publicar es una acción independiente.'));
 const status=node('p'),error=node('p'),metadata=node('p');status.setAttribute('role','status');error.setAttribute('role','alert');root.append(status,error,metadata);
 const label=node('label');label.append(node('span','Archivo PNG'));label.className='staff-agency-branding-field';const input=node('input');input.type='file';input.accept='image/png,.png';input.dataset.agencyLogoFile='';label.append(input);root.append(label);
 const actions=node('div');actions.className='staff-agency-branding-actions';root.append(actions);const buttons={};let selected=null;
 function button(key,text,action){const b=node('button',text);b.className='btn';b.type='button';b.dataset.agencyLogoAction=key;b.addEventListener('click',()=>{if(b.disabled)return;void action();});buttons[key]=b;actions.append(b);}
 button('initialize','Volver a verificar logo',()=>controller.initialize());
 button('upload','Registrar logo',()=>{const file=selected;selected=null;input.value='';return controller.upload(file);});
 button('refresh','Consultar estado del logo',()=>controller.refresh());button('scan','Consultar análisis',()=>controller.scan());button('publish','Publicar logo',()=>controller.publish());button('retire','Retirar publicación',()=>controller.retire());button('discard','Descartar revisión del archivo',()=>controller.discard());button('lookup','Consultar operación pendiente',()=>controller.lookup());button('cancel','Cancelar operación pendiente',()=>controller.cancel());
 input.addEventListener('change',()=>{selected=input.files?.[0]??null;update();});
 function update(){const s=controller.snapshot();if(s.retired){selected=null;input.value='';}buttons.initialize.hidden=s.ready&&!s.storageError;buttons.initialize.disabled=s.busy||s.retired;copy(status,s.busy?'Consultando o guardando logo…':s.message||(!s.ready?'Verificando acceso al logo…':'Las acciones de publicación requieren confirmación del servidor.'));copy(error,s.error);error.hidden=!s.error;
  const scanEs={queued:'pendiente',leased:'en proceso',clean:'limpio',rejected:'rechazado',failed:'fallido',inconsistent:'inconsistente'},outEs={committed:'confirmado',unknown:'sin confirmar',committed_unavailable:'archivo no disponible',cancelled:'cancelado'};
  bind(metadata,{es:s.current?`Estado actual: ${s.current.state==='published'?'publicado':s.current.state==='retired'?'retirado':'sin publicación'} · configuración ${s.current.settingsVersion}. ${s.candidate?'Hay un archivo registrado en esta revisión. ':''}${s.lifecycle?`Análisis: ${scanEs[s.lifecycle.scan.state]}. `:''}${s.outcome?`Resultado de la operación: ${outEs[s.outcome]}. `:''}Esta lectura contiene metadatos; no confirma la disponibilidad del archivo.`:'',en:s.current?`Current status: ${s.current.state==='none'?'unpublished':s.current.state} · configuration ${s.current.settingsVersion}. ${s.candidate?'A registered file is available in this review. ':''}${s.lifecycle?`Scan: ${s.lifecycle.scan.state}. `:''}${s.outcome?`Operation result: ${{committed:'confirmed',unknown:'unconfirmed',committed_unavailable:'file unavailable',cancelled:'cancelled'}[s.outcome]}. `:''}This read contains metadata and does not confirm file availability.`:''},document);
  const base=s.ready&&!s.busy&&!s.storageError&&!s.otherActive&&!s.retired,idle=base&&(!s.pending||s.review),write=idle&&s.writable;
  buttons.discard.hidden=!s.review;buttons.discard.disabled=!base||!s.writable;
  input.disabled=!write||Boolean(s.pending);buttons.upload.disabled=!write||Boolean(s.pending)||!selected;buttons.refresh.disabled=!idle;buttons.scan.disabled=!idle||!s.candidate;buttons.publish.disabled=!write||!s.candidate||!s.lifecycle?.reviewEligible;buttons.retire.disabled=!write||Boolean(s.pending)||s.current?.state!=='published';
  buttons.lookup.hidden=buttons.cancel.hidden=!s.pending;buttons.lookup.disabled=!s.ready||s.busy||s.storageError||s.otherActive||!s.pending;buttons.cancel.disabled=buttons.lookup.disabled||!s.writable;
 }
 update();return Object.freeze({mount(host){if(root.parentNode!==host)host.append(root);update();void controller.initialize();},update,dispose(){selected=null;input.value='';controller.dispose();root.remove();}});
}
