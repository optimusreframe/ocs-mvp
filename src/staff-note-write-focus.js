import{captureStaffHomeClaimFocus}from'./staff-home-claim-focus.js';
const pending=new WeakMap();
export function requestStaffNoteWriteFocus(context,key){
 const doc=globalThis.document,auth=context.staffAuthSession?.snapshot;if(!doc||!auth)return;
 pending.get(auth)?.cancel();const focus=captureStaffHomeClaimFocus(doc,{selector:`[data-note-write-focus="${key}"]`});
 const token={focus,claim:context.staffClaimsDetail?.id,generation:context.staffClaimsGeneration,core:context.staffClaimDetailReadIdentity,access:context.staffNotesAccess};
 const valid=()=>context.staffAuthSession.snapshot===auth&&context.staffClaimsDetail?.id===token.claim&&context.staffClaimsGeneration===token.generation&&context.staffClaimDetailReadIdentity===token.core&&context.staffCapabilitiesVerified&&context.staffNotesRead&&context.staffNotesAccess===token.access&&(!token.core||token.core.current());
 const cancel=()=>{focus.cancel();token.observer?.disconnect();if(pending.get(auth)===token)pending.delete(auth)};
 token.cancel=cancel;token.valid=valid;pending.set(auth,token);
 const Observer=doc.defaultView?.MutationObserver??globalThis.MutationObserver;
 if(typeof Observer==='function'&&doc.documentElement){token.observer=new Observer(()=>{if(!valid())cancel()});token.observer.observe(doc.documentElement,{childList:true,subtree:true})}

}
export function finishStaffNoteWriteFocus(context,root){
 const auth=context.staffAuthSession?.snapshot,token=auth&&pending.get(auth);if(!token||context.staffNotesSaving||context.staffNotesLoading)return;
 queueMicrotask(()=>{
  if(pending.get(auth)!==token)return;
  const valid=token.valid;
  if(!valid()){token.cancel();return}
  if(root.isConnected===false)return;
  if(!root.querySelector?.('[data-note-write-focus]'))return;
  pending.delete(auth);token.observer?.disconnect();token.focus.finish(valid,root);
 });
}
