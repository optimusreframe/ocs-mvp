import {createClientUpdateFlow} from './client-update-flow.js';
import {prepareClientProfileUpdateAttempt} from './client-profile-update-attempt.js';
const copy={
 title:['Edit client','Editar cliente'],name:['Full name','Nombre completo'],email:['Email address','Correo electrónico'],phone:['Phone number','Teléfono'],
 review:['Review changes','Revisar cambios'],confirm:['Confirm changes','Confirmar cambios'],back:['Back to editing','Volver a editar'],cancel:['Cancel','Cancelar'],
 reviewTitle:['Review client changes','Revisar cambios del cliente'],retry:['Retry the same changes','Reintentar los mismos cambios'],busy:['Saving…','Guardando…'],
 invalid:['Enter a name and valid contact details.','Introduce un nombre y datos de contacto válidos.'],changed:['The client changed. Cancel and reopen it before editing.','El cliente cambió. Cancela y vuelve a abrirlo antes de editar.'],
 unknown:['The response may have been lost. Retry the same reviewed changes; they cannot be edited while the result is unknown.','La respuesta pudo perderse. Reintenta los mismos cambios revisados; no pueden editarse mientras el resultado sea incierto.'],
 savedRefresh:['The client was saved. Refresh the client list before making another change.','El cliente se guardó. Actualiza la cartera antes de otro cambio.'],
 failed:['The changes were not confirmed. Review them before trying again.','Los cambios no se confirmaron. Revísalos antes de reintentar.'],
 pending:['Resolve the pending client update above before editing.','Resuelve la actualización pendiente del cliente arriba antes de editar.'],
 denied:['Your current permission does not allow these changes.','Tu permiso actual no permite estos cambios.'],
};
export function createStaffClientDirectoryEdit({client,item,identity,current,contactVisible,blocked=()=>false,onChange=()=>{},onCancel=()=>{},onSaved=()=>{},onDenied=()=>{},getContext=()=>identity.context,updateOptions={}},doc=globalThis.document){
 const showContact=contactVisible!==false;
 const original=Object.freeze({...item}),root=doc.createElement('section');root.dataset.portalTranslate='off';root.className='staff-client-directory-form';
 let observer,focus=null,lastMode='',alive=true,busy=false,review=null,attempt=null,message='',changed=false,fields={displayName:item.displayName,email:showContact?(item.email??''):'',phone:showContact?(item.phone??''):''};
 const valid=()=>alive&&current()&&identity.current(),ready=()=>valid()&&!busy&&!blocked(),notify=()=>{if(valid())onChange()};
 const durable=createClientUpdateFlow({...updateOptions,getContext,current:valid});
 if(durable.pending()){changed=true;message='pending'}
 const allowed=async()=>{const snapshot=await client.readCapabilitiesSnapshot();if(!valid())return false;if(contactVisible===true&&snapshot.accessPolicy?.clientContactVisibility!=='visible'||snapshot.role!==identity.role||!['clients.read','clients.write'].every(k=>snapshot.capabilities.includes(k)))throw Object.assign(Error(),{status:403});const row=await client.readClient(original.id);if(!valid())return false;if(row.id!==original.id)throw Object.assign(Error(),{status:404});if(!attempt&&row.version!==original.version){changed=true;message='changed';return false}return true};
 const api={current:valid,locked:()=>valid(),get state(){return valid()?{busy,review,attempt:Boolean(attempt),message,changed,fields:{...fields}}:{busy:false,review:null,attempt:false,message:'',changed:true,fields:{}}},
 edit(name,value){if(ready()&&!review&&!attempt&&!changed&&Object.hasOwn(fields,name)&&typeof value==='string')fields[name]=value},
 review(){if(!ready()||review||attempt||changed)return false;const displayName=fields.displayName.trim(),email=fields.email.trim(),phone=fields.phone.trim();if(!displayName||displayName.length>200||email.length>254||email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||phone.length>40){message='invalid';notify();return false}review=Object.freeze(showContact?{displayName,email:email||null,phone:phone||null}:{displayName});message='';notify();return true},
 back(){if(!ready()||attempt)return false;review=null;message='';notify();return true},
 cancel(){if(!ready()||attempt)return false;onCancel();return true},
 async confirm(){if(!ready()||!review||changed)return false;const reviewed=review;busy=true;message='';notify();let dispatched=false,confirmed=false;
  try{if(!await allowed()||!valid()||blocked()||review!==reviewed)return false;if(!attempt){const key=prepareClientProfileUpdateAttempt(null,{agencyId:identity.agencyId,actorId:identity.membershipId,role:identity.role,clientId:original.id,version:original.version,fields:reviewed});attempt=Object.freeze({fields:reviewed,key:key.idempotencyKey})}const originalAttempt=attempt;
   if(!valid()||blocked())return false;dispatched=true;const saved=await durable.write(client,{clientId:original.id,version:original.version,fields:originalAttempt.fields,key:originalAttempt.key});confirmed=true;if(!valid()||attempt!==originalAttempt)return false;
   // A confirmed write is never retried because a subsequent list refresh fails.
   attempt=null;review=null;fields={displayName:'',email:'',phone:''};await onSaved(saved);return true;
  }catch(error){if(!valid())return false;if(confirmed){changed=true;message='savedRefresh';return true}if([401,403,404].includes(error.status)){review=null;attempt=null;fields={displayName:'',email:'',phone:''};message='denied';await onDenied(error);return false}
   if(dispatched&&(error.status===undefined||[408,429].includes(error.status)||error.status>=500)){message='unknown';return false}
   if(!dispatched&&attempt){message='unknown';return false}attempt=null;review=null;changed=[409,412].includes(error.status);message=changed?'changed':'failed';return false;
  }finally{busy=false;notify()}
 },
 mount(parent){const active=doc.activeElement;if(root.contains?.(active)&&active?.dataset?.clientEditFocus)focus=active.dataset.clientEditFocus;parent.append(root);paint();const mode=attempt?'retry':review?'confirm':'form';if(mode!==lastMode){lastMode=mode;focus=mode==='form'?'displayName':mode}if(focus){const target=[...root.querySelectorAll('[data-client-edit-focus]')].find(n=>n.dataset.clientEditFocus===focus&&!n.disabled);focus=null;if(target)queueMicrotask(()=>{if(valid()&&target.isConnected)target.focus()})}},dispose(){durable.dispose();alive=false;observer?.disconnect();attempt=review=null;fields={displayName:'',email:'',phone:''};root.replaceChildren();root.remove?.()}};
 function paint(){root.replaceChildren();if(!valid())return;const en=doc.documentElement?.lang==='en',t=k=>copy[k][en?0:1],el=(tag,text)=>{const n=doc.createElement(tag);n.dataset.portalTranslate='off';if(text!==undefined)n.textContent=text;return n},button=(key,action,parent=root)=>{const b=el('button',t(key));b.type='button';b.className='btn';b.dataset.clientEditFocus=key;b.disabled=busy||blocked()||changed&&key==='confirm';b.addEventListener('click',()=>{if(b.isConnected!==false&&root.contains?.(b)!==false&&!b.disabled&&valid())void action()});parent.append(b);return b};
  const h=el('h3',t(review?'reviewTitle':'title'));h.tabIndex=-1;root.append(h);if(message){const note=el('p',t(message));note.setAttribute('role',message==='unknown'?'status':'alert');root.append(note)}
  if(review){const dl=el('dl');for(const key of Object.keys(review))dl.append(el('dt',t(key==='displayName'?'name':key)),el('dd',review[key]??'—'));root.append(dl);const confirm=button(attempt?'retry':busy?'busy':'confirm',()=>api.confirm());confirm.className='btn primary';if(!attempt)button('back',()=>api.back());}
  else{const form=el('form');for(const [name,type]of [['displayName','text'],['email','email'],['phone','tel']]){if(!showContact&&name!=='displayName')continue;const l=el('label',t(name==='displayName'?'name':name)),input=el('input');input.name=name;input.type=type;input.dataset.clientEditFocus=name;input.value=fields[name];input.required=name==='displayName';input.maxLength=name==='displayName'?200:name==='email'?254:40;input.disabled=busy||changed;input.addEventListener('input',()=>{if(input.isConnected!==false&&valid())api.edit(name,input.value)});l.append(input);form.append(l)}const b=button('review',()=>{},form);b.type='submit';b.disabled=b.disabled||changed;form.addEventListener('submit',e=>{e.preventDefault();if(form.isConnected!==false&&form.reportValidity()&&valid())api.review()});root.append(form)}if(!attempt)button('cancel',()=>api.cancel());
 }
 const Observer=doc.defaultView?.MutationObserver??globalThis.MutationObserver;if(typeof Observer==='function'){observer=new Observer(()=>{if(valid()&&root.isConnected&&root.parentElement)api.mount(root.parentElement)});observer.observe(doc.documentElement,{attributes:true,attributeFilter:['lang']})}
 return Object.freeze(api);
}
