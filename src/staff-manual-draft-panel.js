import{renderStaffClientAssetView}from'./staff-client-asset-view.js';
import{bindPolicyUploadLocale}from'./staff-policy-upload-locale.js';
export function renderStaffManualDraftPanel({doc=globalThis.document,parent,writer,lang='es'}){
 if(!writer)return null;const root=doc.createElement('section');root.dataset.manualDraftRecovery='';root.dataset.portalTranslate='off';parent.append(root);
 function paint(language){root.replaceChildren();const el=(tag,value)=>{const n=doc.createElement(tag);if(value!==undefined)n.textContent=value;return n},button=(title,action,key,where=root,disabled=false)=>{const b=el('button',title);b.type='button';b.className='btn sm';b.disabled=disabled;b.dataset.clientRelationFocus=key;b.addEventListener('click',()=>{if(!writer.current()||!root.contains(b)||b.isConnected===false||b.disabled)return;void action()});where.append(b);return b};renderStaffClientAssetView({doc,parent:root,writer,reader:{state:{verified:false}},button,el,lang:language})}
 paint(lang);bindPolicyUploadLocale(doc,root,paint);return root;
}
