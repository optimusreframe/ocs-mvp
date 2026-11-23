import {createStaffClientIntakeController} from './staff-client-intake-controller.js';
import {renderClientIntake,beginClientIntakeRender} from './staff-client-intake-view.js';

// Host the existing Client intake inside Claim preparation; no additional Client writer.
export function createStaffClaimClientIntake({client,getContext,current=()=>true,canWrite=()=>true,document:doc=globalThis.document,onChange=()=>{},onCreated=()=>{},onCancel=()=>{},onDenied=()=>{},writeOptions={}}){
  const auth=getContext(),identity={agencyId:auth?.selectedAgency?.agencyId,membershipId:auth?.selectedAgency?.membershipId,role:auth?.selectedAgency?.role};
  let disposed=false,opened=false,permitted=true,controller,finish=()=>{},mode='',focus=null;
  const root=doc.createElement('section');root.dataset.staffClaimClientIntake='';root.dataset.portalTranslate='off';
  const own=()=>!disposed&&current()&&getContext()===auth&&auth?.mode==='workspace-unavailable'&&auth.selectedAgency?.agencyId===identity.agencyId&&auth.selectedAgency?.membershipId===identity.membershipId&&auth.selectedAgency?.role===identity.role;
  const changed=()=>Object.assign(Error('The Client intake context changed.'),{status:409});
  async function authority(){
    if(!own()||!canWrite())throw changed();
    const caps=await client.readCapabilitiesSnapshot();if(!own()||!canWrite())throw changed();
    if(caps.role!==identity.role||!['clients.read','clients.write'].every(k=>caps.capabilities.includes(k))){permitted=false;throw Object.assign(Error('Client intake access changed.'),{status:caps.role!==identity.role?401:403})}
  }
  const guarded=Object.fromEntries(['readCustomFields','createClient','readClientCreateAttempt','cancelClientCreateAttempt','readClient'].map(key=>[key,async(...args)=>{await authority();if(!own())throw changed();const value=await client[key](...args);if(!own())throw changed();return value}]));
  function paint(){if(!own())return;finish=beginClientIntakeRender(controller);root.replaceChildren();const state=controller.state,next=state.pending||state.storageError?'recovery':state.fields?'fields':'loading';if(next!==mode){mode=next;focus=next==='recovery'?'recover':next==='fields'?'displayName':null}const form=renderClientIntake(controller,doc,{returnContext:'claim'});if(form)root.append(form);if(root.isConnected!==false){finish();if(focus&&!state.busy){const target=[...root.querySelectorAll('[data-client-intake-focus]')].find(n=>n.dataset.clientIntakeFocus===focus&&!n.disabled);if(target){target.focus();focus=null}}}}
  controller=createStaffClientIntakeController({client:guarded,identity,current:own,canWrite:()=>own()&&permitted&&canWrite(),onStateChange:()=>{if(own()){paint();onChange()}},onDenied:async error=>{if(own())await onDenied(error)},onCreated:(row,info)=>{if(own()){opened=false;onCreated(row,info)}},onCancel:()=>{if(own()){opened=false;onCancel()}}},writeOptions);
  const unload=e=>{if(own()&&(opened||controller.blocked)){e.preventDefault();e.returnValue=''}};doc.defaultView?.addEventListener?.('beforeunload',unload);
  const Observer=doc.defaultView?.MutationObserver??globalThis.MutationObserver;let observer;if(typeof Observer==='function'){observer=new Observer(paint);observer.observe(doc.documentElement,{attributes:true,attributeFilter:['lang']})}
  return Object.freeze({controller,current:own,active:()=>own()&&Boolean(opened||controller.state.pending||controller.state.storageError),locked:()=>own()&&Boolean(opened||controller.blocked),
    beginRender(){finish=beginClientIntakeRender(controller);return()=>{if(!own())return false;finish();return root.contains(doc.activeElement)}},
    mount(parent){if(!own())return;parent.append(root);paint()},
    async open(){if(!own()||opened)return false;opened=true;paint();onChange();return controller.load()},
    dispose(){if(disposed)return;disposed=true;observer?.disconnect();controller.dispose();doc.defaultView?.removeEventListener?.('beforeunload',unload);root.replaceChildren();root.remove?.()}
  });
}
