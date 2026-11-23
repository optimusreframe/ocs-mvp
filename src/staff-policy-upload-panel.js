import{renderStaffClientAssetView}from'./staff-client-asset-view.js';
import{renderStaffPolicyUploadForm}from'./staff-policy-upload-view.js';
import{bindPolicyUploadLocale}from'./staff-policy-upload-locale.js';
export function renderStaffPolicyUploadPanel({doc=globalThis.document,parent,writer,lang='es',allowed=true,selection=null,policies=[],policyId=null,beforeAction=()=>{},onUpload=null}){
 const root=doc.createElement('section');root.dataset.policyUploadPanel='';root.dataset.portalTranslate='off';parent.append(root);const model=selection??writer?.uploadSelection;
 function paint(language){root.replaceChildren();const en=language==='en',text=(a,b)=>en?a:b,el=(tag,value)=>{const n=doc.createElement(tag);if(value!==undefined)n.textContent=value;return n};root.append(el('h3',text('Upload Policy · internal quarantine','Upload Policy · cuarentena interna')));
  if(!writer){const p=el('p',text('Select an authorized Client to load policy upload and recovery.','Selecciona un cliente autorizado para cargar la póliza y su recuperación.'));p.setAttribute('role','status');root.append(p);return}
  const button=(title,action,key,where=root,disabled=false)=>{const b=el('button',title);b.type='button';b.className='btn sm';b.disabled=disabled;b.dataset.clientRelationFocus=key;b.addEventListener('click',()=>{if(!writer.current()||!root.contains(b)||b.isConnected===false||b.disabled)return;beforeAction();void action()});where.append(b);return b};
  renderStaffClientAssetView({doc,parent:root,writer,reader:{state:{verified:false,tab:'policies',capabilities:[],allowed:[]}},button,el,lang:language});
  if(!writer.state.marker&&!writer.state.storageError){if(allowed)renderStaffPolicyUploadForm({doc,parent:root,writer,lang:language,selection:model,policies,policyId,onUpload:(file,p,proof)=>{beforeAction();return onUpload?onUpload(file,p,proof):writer.uploadPolicy(file,p,{current:proof})}});else root.append(el('p',text('Upload requires documents.write and Admin or visible Mortgage.','Upload requiere documents.write y Admin o Mortgage visible.')))}
 }
 paint(lang);bindPolicyUploadLocale(doc,root,paint);return root;
}
