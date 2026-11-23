import {test}from'node:test';import assert from'node:assert/strict';
import {createStaffClientDirectory}from'./staff-client-directory.js';
import {translatePortalPreviewText,loadPortalPreviewTranslations}from'./portal-preview-i18n.js';
class Element{
 constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.attributes={};this.listeners={};this.dataset={};this.textContent='';this.value='';}
 append(...nodes){this.children.push(...nodes.map(n=>{if(typeof n!=='string')return n;const text=new Element('#text');text.textContent=n;return text}))}replaceChildren(...nodes){this.children=[...nodes]}
 setAttribute(k,v){this.attributes[k]=v}getAttribute(k){return this.attributes[k]??null}addEventListener(k,fn){this.listeners[k]=fn}reportValidity(){return true}
 get childNodes(){return this.children}
 querySelectorAll(selector){const all=nodes(this).slice(1);return selector==='[data-client-edit-focus]'?all.filter(n=>n.dataset.clientEditFocus):all.filter(n=>n.tagName===selector.toUpperCase())}
}
const nodes=n=>[n,...n.children.flatMap(nodes)],text=n=>nodes(n).map(n=>n.textContent).join(' '),tick=()=>new Promise(r=>setImmediate(r));
const privateRow={id:'21111111-1111-4111-8111-111111111111',displayName:'PRIVATE-SYNTHETIC client',email:'private-synthetic@example.invalid',phone:'+1 555 555 0199',status:'active',version:1};
function fixture(t,{client={}}={}){
 const old=globalThis.document;globalThis.document={createElement:tag=>new Element(tag)};t.after(()=>old===undefined?delete globalThis.document:globalThis.document=old);
 let snapshot={mode:'workspace-unavailable',selectedAgency:{agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'71111111-1111-4111-8111-aaaaaaaaaaaa',role:'adjuster'}},caps=['clients.read','clients.write'],policy={clientScope:'assigned_or_created'},reads=0;
 const calls=[],api={capabilities:async()=>caps,readCapabilitiesSnapshot:async()=>({role:snapshot.selectedAgency.role,capabilities:caps,accessPolicy:policy}),readClients:async()=>{reads++;return {items:[privateRow],nextCursor:'synthetic-next'}},readClient:async()=>({...privateRow}),...client};
 for(const key of Object.keys(api)){const fn=api[key];api[key]=async(...args)=>{calls.push([key,...args]);return fn(...args)}}
 const root=new Element('main'),directory=createStaffClientDirectory({client:api,role:'adjuster',getContext:()=>snapshot,onAuthError:async()=>{calls.push(['inspect'])}});t.after(()=>directory.dispose());return {root,directory,api,calls,setCaps:v=>caps=v,setPolicy:v=>policy=v,get snapshot(){return snapshot},setSnapshot:v=>snapshot=v,button:label=>nodes(root).find(n=>n.tagName==='BUTTON'&&n.textContent===label),form:()=>nodes(root).find(n=>n.tagName==='FORM'),get reads(){return reads}};
}
test('observed 403 on a directory read removes previous private contacts and mutation controls',async t=>{
 const h=fixture(t);await h.directory.mount(h.root);assert.match(text(h.root),/PRIVATE-SYNTHETIC|private-synthetic@example.invalid/);h.api.readClients=async()=>{throw Object.assign(Error('Synthetic denied'),{status:403})};await h.directory.refresh();assert.doesNotMatch(text(h.root),/PRIVATE-SYNTHETIC|private-synthetic@example.invalid|555 0199/);assert.equal(h.button('Editar'),undefined);assert.equal(h.button('Eliminar'),undefined);assert.equal(h.button('＋ Nuevo cliente'),undefined);assert.ok(h.button('Reintentar lectura de clientes'));
});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
test('401/403/404 at metadata or list all redact, and only current401 requests inspection',async t=>{
 for(const stage of ['readCapabilitiesSnapshot','readClients'])for(const status of [401,403,404]){
  const h=fixture(t);await h.directory.mount(h.root);h.api[stage]=async()=>{throw Object.assign(Error('PRIVATE-SYNTHETIC server detail'),{status})};await h.directory.refresh();assert.doesNotMatch(text(h.root),/PRIVATE-SYNTHETIC|private-synthetic|555 0199/);assert.ok(h.button('Reintentar lectura de clientes'));assert.equal(h.calls.filter(c=>c[0]==='inspect').length,status===401?1:0);
 }
});
test('new read hides rows/editor/detail synchronously while metadata or list is pending',async t=>{
 for(const stage of ['readCapabilitiesSnapshot','readClients']){const h=fixture(t);await h.directory.mount(h.root);h.button('Editar').listeners.click();
  // The reviewed editor owns a write lease: release its unsent draft before an independent read.
  h.button('Cancelar').listeners.click();const waiting=deferred();h.api[stage]=()=>waiting.promise;const refresh=h.directory.refresh();assert.doesNotMatch(text(h.root),/PRIVATE-SYNTHETIC|private-synthetic|Guardar cambios|Eliminar/);assert.match(text(h.root),/Verificando acceso/);waiting.resolve(stage==='readClients'?{items:[],nextCursor:null}:{role:'adjuster',capabilities:['clients.read'],accessPolicy:null});await refresh;}
});
test('retry revalidates current permission and can recover without stale write controls or mutation',async t=>{
 const h=fixture(t);await h.directory.mount(h.root);h.setCaps([]);await h.directory.refresh();assert.equal(h.reads,1);h.setCaps(['clients.read']);h.button('Reintentar lectura de clientes').listeners.click();await tick();assert.match(text(h.root),/PRIVATE-SYNTHETIC/);assert.equal(h.button('Editar'),undefined);assert.equal(h.button('＋ Nuevo cliente'),undefined);assert.ok(!h.calls.some(c=>/create|update|delete|restore/i.test(c[0])));
});
test('transient failure stays redacted and preserves a safe explicit read retry',async t=>{
 const h=fixture(t);await h.directory.mount(h.root);h.api.readClients=async()=>{throw Object.assign(Error('PRIVATE-SYNTHETIC error'),{status:500})};await h.directory.refresh();assert.doesNotMatch(text(h.root),/PRIVATE-SYNTHETIC|no tiene permiso/);assert.match(text(h.root),/No se pudieron leer los clientes/);h.api.readClients=async()=>({items:[{...privateRow,email:null,phone:null}],nextCursor:null});h.button('Reintentar lectura de clientes').listeners.click();await tick();assert.match(text(h.root),/PRIVATE-SYNTHETIC/);assert.doesNotMatch(text(h.root),/private-synthetic@example.invalid|555 0199/);
});
test('authority change during append resets cursor and discards previous contact projections',async t=>{
 const h=fixture(t);await h.directory.mount(h.root);h.setPolicy({clientScope:'assigned_or_created',clientContactVisibility:'hidden'});let requested;h.api.readClients=async filters=>{requested=filters;return {items:[{...privateRow,email:null,phone:null}],nextCursor:null}};h.button('Cargar más').listeners.click();await tick();assert.equal(requested.cursor,null);assert.doesNotMatch(text(h.root),/private-synthetic@example.invalid|555 0199/);assert.match(text(h.root),/Correo no disponible/);
});
test('unchanged append retains loaded rows but replaces duplicate IDs with their latest projection',async t=>{
 const h=fixture(t);await h.directory.mount(h.root);let requested;h.api.readClients=async filters=>{requested=filters;return {items:[{...privateRow,email:null,phone:null},{...privateRow,id:'21111111-1111-4111-8111-222222222222',displayName:'Second synthetic',email:null,phone:null}],nextCursor:null}};h.button('Cargar más').listeners.click();await tick();assert.equal(requested.cursor,'synthetic-next');assert.equal(nodes(h.root).filter(n=>n.textContent===privateRow.displayName).length,1);assert.match(text(h.root),/Second synthetic/);assert.doesNotMatch(text(h.root),/private-synthetic@example.invalid|555 0199/);
});
test('late successful page and detail cannot repopulate a newer denied read',async t=>{
 const h=fixture(t);await h.directory.mount(h.root);const detail=deferred();h.api.readClient=()=>detail.promise;h.button('Ver perfil').listeners.click();const oldPage=deferred();h.api.readClients=()=>oldPage.promise;const old=h.directory.refresh();await tick();h.api.readClients=async()=>{throw Object.assign(Error(),{status:403})};await h.directory.refresh();detail.resolve(privateRow);oldPage.resolve({items:[privateRow],nextCursor:null});await old;await tick();assert.doesNotMatch(text(h.root),/PRIVATE-SYNTHETIC|private-synthetic|555 0199/);
});
test('old DOM actions and forms cannot run after read invalidation',async t=>{
 const h=fixture(t);await h.directory.mount(h.root);const edit=h.button('Editar'),view=h.button('Ver perfil'),remove=h.button('Eliminar'),more=h.button('Cargar más'),add=h.button('＋ Nuevo cliente'),form=h.form(),before=h.calls.length;h.setCaps([]);await h.directory.refresh();const after=h.calls.length;for(const n of [edit,view,remove,more,add])n.listeners.click();form.listeners.submit({preventDefault(){}});await tick();assert.equal(h.calls.length,after);assert.ok(after>before);assert.doesNotMatch(text(h.root),/PRIVATE-SYNTHETIC/);
});
test('same-object role/member/agency/mode mutation and replacement snapshot fence pending reads',async t=>{
 for(const change of [h=>h.snapshot.selectedAgency.role='assistant',h=>h.snapshot.selectedAgency.membershipId='new-member',h=>h.snapshot.selectedAgency.agencyId='new-agency',h=>h.snapshot.mode='signed-out',h=>h.setSnapshot({...h.snapshot})]){const h=fixture(t),waiting=deferred();h.api.readClients=()=>waiting.promise;const mount=h.directory.mount(h.root);await tick();change(h);waiting.resolve({items:[privateRow],nextCursor:null});await mount;assert.doesNotMatch(text(h.root),/PRIVATE-SYNTHETIC|private-synthetic/);}
});
test('capability snapshot role mismatch never dispatches the client list',async t=>{
 const h=fixture(t,{client:{readCapabilitiesSnapshot:async()=>({role:'accounting',capabilities:['clients.read'],accessPolicy:null})}});await h.directory.mount(h.root);assert.equal(h.reads,0);assert.ok(h.button('Reintentar lectura de clientes'));
});
test('a current denied profile read invalidates the directory page and its previous contact fields too',async t=>{
 for(const status of [401,403,404]){const h=fixture(t,{client:{readClient:async()=>{throw Object.assign(Error(),{status})}}});await h.directory.mount(h.root);h.button('Ver perfil').listeners.click();await tick();assert.doesNotMatch(text(h.root),/PRIVATE-SYNTHETIC|private-synthetic|555 0199/);assert.ok(h.button('Reintentar lectura de clientes'));assert.equal(h.button('Editar'),undefined);}
});
test('public refresh cannot race a pending client create; its internal acknowledged refresh remains permitted',async t=>{
 const old=globalThis.FormData;globalThis.FormData=class{get(k){return {displayName:'New synthetic',email:'new@example.invalid',phone:''}[k]??''}};t.after(()=>old===undefined?delete globalThis.FormData:globalThis.FormData=old);const creating=deferred(),h=fixture(t,{client:{createClient:()=>creating.promise}});await h.directory.mount(h.root);h.button('＋ Nuevo cliente').listeners.click();const form=nodes(h.root).find(n=>n.className==='staff-client-directory-form');form.listeners.submit({preventDefault(){}});const count=h.reads;await h.directory.refresh();assert.equal(h.reads,count);creating.resolve({id:'created-synthetic'});await tick();assert.equal(h.reads,count+1);assert.match(text(h.root),/Cliente creado/);
});
test('minimal delete receipt survives a transient internal read failure and restores only after authorized retry',async t=>{
 const old=globalThis.confirm;globalThis.confirm=()=>true;t.after(()=>old===undefined?delete globalThis.confirm:globalThis.confirm=old);let deleted=false,restores=0;
 const h=fixture(t,{client:{readClients:async()=>({items:deleted?[]:[privateRow],nextCursor:null}),deleteClient:async()=>{deleted=true;return {id:privateRow.id,status:'deleted',version:2,displayName:'DO-NOT-RETAIN'}},restoreClient:async()=>{restores++;deleted=false;return privateRow}}});h.snapshot.selectedAgency.role='agency_admin';h.setCaps(['clients.read','clients.write','agency.access.manage']);await h.directory.mount(h.root);h.button('Eliminar').listeners.click();await tick();assert.ok(h.button('Restaurar cliente'));h.api.readClients=async()=>{throw Object.assign(Error(),{status:500})};await h.directory.refresh();assert.equal(h.button('Restaurar cliente'),undefined);assert.doesNotMatch(text(h.root),/PRIVATE-SYNTHETIC|DO-NOT-RETAIN/);h.api.readClients=async()=>({items:[],nextCursor:null});h.button('Reintentar lectura de clientes').listeners.click();await tick();assert.ok(h.button('Restaurar cliente'));h.button('Restaurar cliente').listeners.click();await tick();assert.equal(restores,1);
});
test('dispose removes old rows, filters and callbacks before a subsequent mount',async t=>{
 const h=fixture(t);await h.directory.mount(h.root);const oldView=h.button('Ver perfil'),before=h.calls.length;h.directory.dispose();assert.equal(h.root.children.length,0);oldView.listeners.click();await tick();assert.equal(h.calls.length,before);h.setCaps([]);await h.directory.mount(h.root);assert.doesNotMatch(text(h.root),/PRIVATE-SYNTHETIC|private-synthetic/);assert.ok(h.button('Reintentar lectura de clientes'));
});
test('boundary states translate bidirectionally while names and contacts are marked literal',async t=>{
 await Promise.all([loadPortalPreviewTranslations('es'),loadPortalPreviewTranslations('en')]);
 for(const [es,en]of [['Verificando acceso y leyendo clientes…','Verifying access and reading clients…'],['Reintentar lectura de clientes','Retry reading clients'],['No se pudieron leer los clientes. Reintenta la lectura.','Clients could not be read. Retry the read.'],['Tu rol no tiene permiso para leer clientes en esta agencia.','Your role does not have permission to read clients in this agency.']]){assert.equal(translatePortalPreviewText(es,'en'),en);assert.equal(translatePortalPreviewText(en,'es'),es)}const h=fixture(t);await h.directory.mount(h.root);for(const value of [privateRow.displayName,privateRow.email,privateRow.phone])assert.equal(nodes(h.root).find(n=>n.textContent===value).getAttribute('data-portal-translate'),'off');
});
