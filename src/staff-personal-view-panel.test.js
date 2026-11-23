import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderStaffPersonalViews,beginPersonalViewGateRender} from './staff-personal-view-panel.js';
import {translatePortalPreviewText} from './portal-preview-i18n.js';
import {personalViewText} from './staff-personal-view-i18n.js';
class Element{
 constructor(tag,doc){this.tagName=tag;this.doc=doc;this.children=[];this.dataset={};this.attrs={};this.events={};this.disabled=false;this.textContent='';}
 append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n)}}
 replaceChildren(){for(const n of this.children)n.parent=null;this.children=[];}
 setAttribute(k,v){this.attrs[k]=v}getAttribute(k){return this.attrs[k]??null}
 addEventListener(k,fn){this.events[k]=fn}
 contains(n){return n===this||this.children.some(c=>c.contains(n))}
 get isConnected(){return this===this.doc.body||Boolean(this.parent?.isConnected)}
 querySelectorAll(selector){const all=this.children.flatMap(n=>[n,...n.querySelectorAll('*')]);return selector==='*'?all:selector==='[data-personal-view-focus]'?all.filter(n=>n.dataset.personalViewFocus):all.filter(n=>n.tagName===selector)}
 focus(){this.doc.activeElement=this;this.doc.emit('focusin',this)}
 setSelectionRange(a,b){this.selectionStart=a;this.selectionEnd=b}
}
const id='33333333-3333-4333-8333-333333333333',record={id,version:1,name:'Personal views <script>Open</script>',configuration:{schemaVersion:1,q:'',status:'',clientId:null,sort:'updated_desc',columns:['status']}};
function setup(t){const events=new Map(),doc={documentElement:{lang:'en'},createElement(tag){return new Element(tag,this)},addEventListener(k,fn){if(!events.has(k))events.set(k,new Set());events.get(k).add(fn)},removeEventListener(k,fn){events.get(k)?.delete(fn)},emit(k,target){for(const fn of events.get(k)??[])fn({type:k,target})}};doc.body=new Element('body',doc);doc.activeElement=doc.body;const old=globalThis.document;globalThis.document=doc;t.after(()=>globalThis.document=old);
 const client={readPersonalClaimView:async()=>record,updatePersonalClaimView:async()=>record,listPersonalClaimViews:async()=>({items:[record]})};
 const ctx={staffAuthSession:{snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'22222222-2222-4222-8222-222222222222',role:'adjuster'}}},staffClaimsView:'list',staffCapabilitiesVerified:true,staffClaimsLoading:false,staffClaimsGeneration:1,staffClaimsQuery:'',staffClaimsStatus:'',staffClaimsSort:'updated_desc',staffClaimsClientForSession:async()=>client,renderStaffAuthGate(){},loadStaffClaimsPage(){}};
 const mount=()=>{const root=renderStaffPersonalViews(ctx,doc);if(root)doc.body.append(root);return root},root=mount();t.after(()=>ctx.staffPersonalClaimViews?.dispose());return {ctx,doc,client,root,mount,events,control:key=>ctx.staffPersonalClaimViews&&doc.body.querySelectorAll('[data-personal-view-focus]').find(n=>n.dataset.personalViewFocus===key&&n.isConnected)};
}
test('personal panel renders saved names as literal options and never depends on Claims write or Task permission',async t=>{
 const s=setup(t);await s.ctx.staffPersonalClaimViews.refresh();const options=s.root.querySelectorAll('option');const name=options.find(n=>n.value===id);assert.equal(name.textContent,record.name);assert.equal(name.getAttribute('data-portal-translate'),'off');await s.ctx.staffPersonalClaimViews.select(id);assert.equal(s.control('save').disabled,false);assert.equal(s.control('apply').disabled,false);
 s.ctx.staffCapabilitiesVerified=false;assert.equal(renderStaffPersonalViews(s.ctx,s.doc),null);
});
test('personal editor restores same control after a busy render, but respects external focus during an await',async t=>{
 const s=setup(t),controller=s.ctx.staffPersonalClaimViews;await controller.select(id);let release;s.client.updatePersonalClaimView=()=>new Promise(r=>release=r);s.control('save').focus();const first=controller.update();await new Promise(r=>setImmediate(r));release(record);await first;assert.equal(s.doc.activeElement,s.control('save'));
 s.control('save').focus();const second=controller.update();await new Promise(r=>setImmediate(r));const outside=s.doc.createElement('input');s.doc.body.append(outside);s.doc.emit('pointerdown',outside);outside.focus();release(record);await second;assert.equal(s.doc.activeElement,outside);
});
test('personal Apply carries its focus through full loading and authorized portfolio replacement',async t=>{
 const s=setup(t),controller=s.ctx.staffPersonalClaimViews;await controller.select(id);s.ctx.loadStaffClaimsPage=()=>{
  const finish=beginPersonalViewGateRender(s.ctx,s.doc);s.ctx.staffClaimsLoading=true;s.ctx.staffCapabilitiesVerified=false;s.ctx.staffClaimsGeneration++;s.doc.body.replaceChildren();assert.equal(finish(),true);
  s.ctx.staffClaimsLoading=false;s.ctx.staffCapabilitiesVerified=true;const complete=beginPersonalViewGateRender(s.ctx,s.doc);s.mount();assert.equal(complete(),true);
 };s.control('apply').focus();await controller.apply();assert.equal(s.doc.activeElement,s.control('apply'));
});
test('personal gate replacement never steals newer external focus and disposal removes listeners',async t=>{
 const s=setup(t);await s.ctx.staffPersonalClaimViews.select(id);s.control('apply').focus();const finish=beginPersonalViewGateRender(s.ctx,s.doc);s.doc.body.replaceChildren();finish();const outside=s.doc.createElement('input');s.doc.body.append(outside);s.doc.emit('pointerdown',outside);outside.focus();const complete=beginPersonalViewGateRender(s.ctx,s.doc);s.mount();complete();assert.equal(s.doc.activeElement,outside);s.ctx.staffPersonalClaimViews.dispose();assert.ok([...s.events.values()].every(set=>set.size===0));
});
test('personal recovery and editor copy roundtrips through the actual translation entry point',()=>{
 for(const key of ['title','note','create','save','replace','read','fence','retry','retryMutation','reread','storage','unknown','created','cancelled','claimNumber','status']){const es=personalViewText(key,'es'),en=personalViewText(key,'en');assert.ok(es&&en);assert.equal(translatePortalPreviewText(es,'en'),en);assert.equal(translatePortalPreviewText(en,'es'),es);}
});
