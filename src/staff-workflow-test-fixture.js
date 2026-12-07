import {SharedTestElement,sharedDocument,sharedText} from './staff-shared-view-dom-fixture.js';
import {createStaffWorkflowStudio} from './staff-workflow-studio.js';
import {projectStaffWorkflowDraft,projectStaffWorkflowVersion} from './staff-workflow-sdk.js';
export const wfId='a1111111-1111-4111-8111-111111111111',wfMember='71111111-1111-4111-8111-111111111111';
export const workflowAuth=()=>({mode:'workspace-unavailable',selectedAgency:{agencyId:'11111111-1111-4111-8111-111111111111',membershipId:wfMember,role:'agency_admin'}});
export const workflowDraft=(patch={})=>projectStaffWorkflowDraft({id:wfId,name:'PRIVATE <b>Workflow</b>',initialStage:'intake',stages:[{key:'intake',label:'PRIVATE <em>Intake</em>'},{key:'review',label:'Review'}],transitions:[{key:'review',from:'intake',to:'review',requiredDocumentTypes:['estimate']}],status:'draft',version:1,createdBy:wfMember,updatedBy:wfMember,createdAt:'2026-11-15T12:00:00Z',updatedAt:'2026-11-15T12:00:00Z',...patch});
export const workflowVersion=(patch={})=>{const r=workflowDraft();return projectStaffWorkflowVersion({id:wfId,version:1,status:'published',isCurrent:true,isLatestInLineage:true,initialStage:r.initialStage,stages:r.stages,transitions:r.transitions,...patch})};
export const workflowPreview=r=>({draftId:r.id,version:r.version,stageCount:r.stages.length,transitionCount:r.transitions.length,unreachableStages:[],previewOnly:true,publishAuthorized:true,publishEnabled:r.status==='draft',claimRuntimeChanged:false,externalEffects:[]});
export const wfDeferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
export async function wfWait(predicate){for(let i=0;i<300;i++){if(predicate())return;await new Promise(r=>setTimeout(r,5))}throw Error('Workflow state not observed')}
export function workflowDom(t,{sdk,capabilities,getContext,lang='es',onAuthError,getStorage}={}){
 const previous=globalThis.document,doc=sharedDocument(lang);
 class Element extends SharedTestElement{
  get classList(){return{contains:value=>(this.className??'').split(' ').includes(value)}}
  closest(selector){let current=this;while(current){if(selector==='[hidden]'&&current.hidden)return current;current=current.parent}return null}
  querySelector(selector){return this.querySelectorAll(selector)[0]??null}
  replaceChildren(...nodes){if(this.contains(this.doc.activeElement))this.doc.activeElement=this.doc.body;super.replaceChildren(...nodes)}
 }
 doc.createElement=tag=>new Element(tag,doc);doc.body=doc.createElement('body');doc.activeElement=doc.body;globalThis.document=doc;
 const root=doc.createElement('main'),waiters=new Set();doc.body.append(root);
 const onStateChange=()=>{for(const check of [...waiters])check()};
 const studio=createStaffWorkflowStudio({sdk,capabilities,getContext,doc,onAuthError,getStorage,onStateChange});studio.mount(root);
 const all=()=>root.querySelectorAll('*'),button=text=>all().find(n=>n.tagName==='button'&&n.textContent===text);
 const waitFor=(predicate,{timeoutMs=30000}={})=>{
  if(predicate())return Promise.resolve();
  return new Promise((resolve,reject)=>{
   let timer;const finish=error=>{waiters.delete(check);clearTimeout(timer);if(error)reject(error);else resolve()};
   const check=()=>{let done=false;try{done=predicate()}catch(error){finish(error);return}if(done)finish()};
   waiters.add(check);timer=setTimeout(()=>finish(Error('Workflow condition not observed within '+timeoutMs+'ms')),timeoutMs);check();
  });
 };
 t.after(()=>{studio.dispose();if(previous===undefined)delete globalThis.document;else globalThis.document=previous});
 return{studio,writer:studio.writer,reader:studio.reader,root,doc,all,button,waitFor,text:()=>sharedText(root),async click(text){const b=button(text);if(!b||b.disabled)throw Error('Workflow button unavailable '+text);doc.emit('pointerdown',b);b.focus();return b.events.click()},async settle(){await wfWait(()=>studio.reader.view().authorized&&!studio.reader.view().loadingDrafts&&!studio.reader.view().loadingVersions)}};
}
