function sourceFocusId(node,gate){if(!gate?.contains(node))return null;return node?.dataset?.documentSourceHeading!==undefined?'document:'+node.dataset.documentSourceId:node?.dataset?.calendarSourceHeading!==undefined?'calendar_event:'+node.dataset.calendarSourceId:node?.dataset?.noteSourceHeading!==undefined?'claim_note:'+node.dataset.noteSourceId:node?.dataset?.portalRequestSourceHeading!==undefined?'portal_request:'+node.dataset.portalRequestSourceId:null}
const pending=new WeakMap();
// Only the gate's own default focus is exempt from the user's later intent.
export function withStaffHomeClaimDefaultFocus(document,action){const state=pending.get(document);if(!state)return action();state.defaulting=true;try{return action()}finally{state.defaulting=false}}
export function captureStaffHomeClaimFocus(document,{selector='h1'}={}){
 pending.get(document)?.cancel();const origin=document.activeElement;let done=false,abandoned=false;
 const stop=()=>{for(const type of['pointerdown','keydown','focusin'])document.removeEventListener?.(type,interact,true);if(pending.get(document)===state)pending.delete(document)};
 const interact=event=>{if(event.type==='focusin'&&(state.defaulting||event.target===origin||event.target===document.body))return;abandoned=true};
 const state={defaulting:false,cancel(){if(done)return;done=true;stop()},finish(isCurrent,gate){if(done)return false;done=true;stop();if(abandoned||!isCurrent()||gate?.isConnected===false)return false;const title=gate?.querySelector(selector);if(!title||title.isConnected===false||typeof title.focus!=='function')return false;title.tabIndex=-1;title.focus();return document.activeElement===title}};
 pending.set(document,state);for(const type of['pointerdown','keydown','focusin'])document.addEventListener?.(type,interact,true);return Object.freeze({cancel:()=>state.cancel(),finish:(...args)=>state.finish(...args)});
}
function currentClaim(context){const auth=context.staffAuthSession.snapshot,record=context.staffClaimsDetail,scope=context.staffClaimDetailReadIdentity;return auth.mode==='workspace-unavailable'&&context.staffClaimsView==='detail'&&!context.staffClaimsLoading&&context.staffCapabilitiesVerified&&record&&record.id===context.staffClaimsRequestedClaimId&&record.clientId===context.staffClaimsSelectedClientId&&scope?.current?.()&&scope.claimId===record.id&&scope.clientId===record.clientId?{auth,scope,id:record.id,clientId:record.clientId}:null}
export function staffHomeClaimFocusCurrent(context,auth,claimId,clientId){const now=currentClaim(context);return Boolean(now&&now.auth===auth&&now.id===claimId&&now.clientId===clientId)}
export function captureStaffClaimHeadingFocus(context,document){
 const before=currentClaim(context),active=document.activeElement,sourceId=sourceFocusId(active,context.staffAuthGate),title=sourceId?active:context.staffAuthGate?.querySelector('h1');
 if(!before||!title||active!==title)return()=>false;
 return()=>{const now=currentClaim(context);if(!now||now.auth!==before.auth||now.scope!==before.scope||now.id!==before.id||now.clientId!==before.clientId)return false;
  if(!sourceId)return document.activeElement===title&&title.isConnected!==false;
  if(sourceFocusId(document.activeElement,context.staffAuthGate)===sourceId)return document.activeElement?.isConnected!==false;
  if(document.activeElement!==document.body&&document.activeElement!==title)return false;
  const headings=[...context.staffAuthGate.querySelectorAll('[data-document-source-heading]'),...context.staffAuthGate.querySelectorAll('[data-calendar-source-heading]'),...context.staffAuthGate.querySelectorAll('[data-note-source-heading]'),...context.staffAuthGate.querySelectorAll('[data-portal-request-source-heading]')];const target=headings.find(n=>sourceFocusId(n,context.staffAuthGate)===sourceId&&n.isConnected!==false);if(!target)return false;target.focus({preventScroll:true});return document.activeElement===target;
 }
}
