import {createStaffClientAssetController} from './staff-client-asset-controller.js';
import {renderStaffClientAssetView} from './staff-client-asset-view.js';

// The legacy chooser prepares relationships; only the shared controller can commit a Claim.
export function createStaffClaimCreateReview({client,clientId,getContext,current=()=>true,document:doc=globalThis.document,recoveryOnly=false,onChange=()=>{},onDenied=()=>{},onCommitted=async()=>true,...writeOptions}) {
  const root=doc.createElement('section');root.dataset.staffClaimCreateReview='';root.dataset.portalTranslate='off';
  let disposed=false,starting=false,mode='',focus=null,writer;
  const reader={state:{tab:'claims',verified:false,busy:false,profile:null,capabilities:[]},blocked:()=>false};
  const own=()=>!disposed&&current()&&writer.current();
  const active=()=>{const s=writer.state;return own()&&(!s.marker||s.marker.entity==='claim')&&Boolean(starting||s.busy||s.form||s.marker||s.storageError||s.committed||s.message)};
  const el=(tag,text)=>{const n=doc.createElement(tag);n.dataset.portalTranslate='off';if(text!==undefined)n.textContent=text;return n};
  function paint(){
    if(disposed)return;
    const previous=doc.activeElement,oldKey=root.contains(previous)?previous?.dataset?.clientRelationFocus:null,s=writer.state;
    const nextMode=s.review?'review':s.marker?'recovery':s.committed?.record?'saved':s.form?'form':'none';
    if(nextMode!==mode){mode=nextMode;focus=({review:'asset:confirm',recovery:'asset:result',saved:'asset:saved',form:'asset:field:propertyId'})[mode]??null}
    root.replaceChildren();root.setAttribute('aria-busy',String(starting||s.busy));
    if(!own())return;
    const en=doc.documentElement?.lang==='en',parent=s.form?.parent;root.append(el('p',(en?'Client: ':'Cliente: ')+(parent?.displayName?parent.displayName+' · ':'')+clientId));
    const button=(title,action,key,parent=root,disabled=false)=>{const b=el('button',title);b.type='button';b.className='btn sm';b.dataset.clientRelationFocus=key;b.disabled=disabled||starting;b.addEventListener('click',()=>{if(own()&&active()&&root.isConnected!==false&&root.contains(b)&&!b.disabled)void action()});parent.append(b);return b};
    const viewWriter=recoveryOnly?{get state(){return writer.state;},recover:()=>writer.recover('read'),refreshCommitted:writer.refreshCommitted}:writer;
    if(!recoveryOnly||!s.marker||s.marker.entity==='claim')renderStaffClientAssetView({recoveryOnly,doc,parent:root,writer:viewWriter,reader,button,el,lang:doc.documentElement?.lang==='en'?'en':'es'});
    const destination=focus??oldKey;
    if(root.isConnected!==false&&destination){const target=[...root.querySelectorAll('[data-client-relation-focus]')].find(n=>n.dataset.clientRelationFocus===destination&&!n.disabled);if(target){target.focus();focus=null}}
  }
  writer=createStaffClientAssetController({client,clientId,getContext,current:()=>!disposed&&current(),...writeOptions,
    onDenied:async(e,parent)=>{reader.state={...reader.state,verified:false,profile:parent?null:reader.state.profile,capabilities:[]};await onDenied(e,parent)},
    onCommitted:async saved=>{const result=await onCommitted(saved);return own()&&result}
  });
  const off=writer.subscribe(()=>{paint();onChange()});
  const Observer=doc.defaultView?.MutationObserver??globalThis.MutationObserver;let observer;if(typeof Observer==='function'){observer=new Observer(paint);observer.observe(doc.documentElement,{attributes:true,attributeFilter:['lang']})}
  const unload=e=>{if(own()&&(starting||writer.locked())){e.preventDefault();e.returnValue=''}};doc.defaultView?.addEventListener?.('beforeunload',unload);
  async function selected(kind,ids){
    if(!ids.length)return true;
    for(let count=0;count<100&&own();count++){
      const page=writer.state.form?.claimOptions?.[kind];if(!page)return false;
      if(ids.every(id=>page.items.some(row=>(kind==='assignees'?row.membershipId:row.id)===id)))return true;
      if(!page.nextCursor||!await writer.claimOptions(kind,{append:true}))return false;
    }
    return false;
  }
  return Object.freeze({writer,current:own,active,locked:()=>own()&&(starting||writer.locked()),
    beginRender(){const n=doc.activeElement;if(root.contains(n)&&n?.dataset?.clientRelationFocus)focus=n.dataset.clientRelationFocus;return()=>{paint();return root.contains(doc.activeElement)}},
    mount(parent){if(disposed)return;parent.append(root);paint()},
    async start(input){
      if(recoveryOnly||!own()||starting||writer.state.busy||writer.state.form||writer.state.marker||writer.state.storageError||writer.state.committed)return false;
      // Clone before any await: no legacy row, version, nonce or configuration is imported.
      const fields=structuredClone(input);fields.region=String(fields.region??'').trim().toUpperCase();fields.assigneeMembershipId??='';starting=true;onChange();
      try{
        if(!await writer.begin('claim')||!own())return false;
        reader.state={tab:'claims',verified:true,busy:false,profile:writer.state.form.parent,capabilities:['clients.read','claims.read','claims.write']};
        if(!writer.edit(fields))return false;
        for(const[k,ids]of[['properties',[fields.propertyId]],['policies',fields.policyId?[fields.policyId]:[]],['policyholders',fields.policyholderIds]])if(!await selected(k,ids))return false;
        const opts=writer.state.form?.claimOptions;
        if(fields.assigneeMembershipId&&opts?.assigneeRegion!==fields.region){if(!await writer.claimOptions('assignees',{region:fields.region}))return false}
        if(fields.assigneeMembershipId&&!await selected('assignees',[fields.assigneeMembershipId]))return false;
        if(!own()||!writer.edit(fields))return false;
        return writer.review();
      }finally{starting=false;paint();onChange()}
    },
    dispose(){if(disposed)return;disposed=true;off();observer?.disconnect();writer.dispose();doc.defaultView?.removeEventListener?.('beforeunload',unload);root.replaceChildren();root.remove?.()}
  });
}
