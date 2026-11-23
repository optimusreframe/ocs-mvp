import {sourceDocument} from './staff-document-source-test-fixture.js';
import {sharedText} from './staff-shared-view-dom-fixture.js';
import {createStaffClaimDocumentPanel} from './staff-claim-document-panel.js';
export function historyDocument(language='es'){
 const doc=sourceDocument(language),create=doc.createElement.bind(doc);
 doc.createElement=tag=>{const node=create(tag);Object.defineProperty(node,'childElementCount',{get:()=>node.children.filter(n=>n.tagName!=='#text').length});return node;};
 doc.createTextNode=value=>{const node=create('#text');node.textContent=String(value);return node;};return doc;
}
export async function historyPanelFixture(t,{client,claimId,clientId,agencyId,membershipId,language='es',current=()=>true,windowTarget}={}){
 const previousWindow=globalThis.window;if(windowTarget)globalThis.window=windowTarget;const old=globalThis.document,doc=historyDocument(language),host=doc.createElement('div');doc.body.append(host);globalThis.document=doc;const stored=new Map(),store={getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)};let live=true,lang=language;const claim={id:claimId,clientId,version:1},errors=[],auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}},panel=createStaffClaimDocumentPanel({client,claimId,clientId,policyholderIds:[],language:()=>lang,artifactContext:{getContext:()=>auth,getClaim:()=>claim,getStorage:()=>store,current:()=>live&&current(),peerPending:()=>false,creationPeerPending:()=>false},onAuthError:e=>errors.push(e.status)});await panel.mount(host);t.after(()=>{live=false;panel.dispose();if(old===undefined)delete globalThis.document;else globalThis.document=old;if(windowTarget){if(previousWindow===undefined)delete globalThis.window;else globalThis.window=previousWindow;}});
 const controls=()=>host.querySelectorAll('[data-document-version-focus]');return{doc,host,panel,errors,auth,text:()=>sharedText(host),controls,control:(suffix)=>controls().find(n=>n.dataset.documentVersionFocus.endsWith(':'+suffix)),click(suffix){const node=this.control(suffix);if(!node||node.disabled)throw Error('Unavailable history control: '+suffix+'; '+sharedText(host).slice(0,1600));node.events.click();},retire(){live=false;panel.dispose();},async locale(value){lang=value;await panel.mount(host);}};
}
export async function waitHistory(predicate,message='history state'){for(let n=0;n<500;n++){if(await predicate())return;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out: '+message);}
