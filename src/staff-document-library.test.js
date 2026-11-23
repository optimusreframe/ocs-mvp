import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStaffDocumentLibrary } from './staff-document-library.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const library = readFileSync(resolve(root, 'src/staff-document-library.js'), 'utf8');
const styles = readFileSync(resolve(root, 'src/full-demo.css'), 'utf8');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const staffAuthGateView = readFileSync(resolve(root, 'src/staff-auth-gate-view.js'), 'utf8');
const authenticatedWorkspace = `${demo}\n${staffAuthGateView}`;

test('authenticated document library is linked from the agency workspace and uses tenant API capabilities', () => {
  assert.match(authenticatedWorkspace, /await import\('\.\/staff-document-library\.js'\)/);
  assert.match(authenticatedWorkspace, /context.staffClaimsView==='document-library'[\s\S]*?staffDocumentLibrary\.mount\(mount\)/);
  assert.match(authenticatedWorkspace, /getContext:\(\)=>context\.staffAuthSession\.snapshot/);
  assert.match(demo, /staffDocumentLibrary\?\.dispose\?\.\(\)/);
  assert.match(staffAuthGateView, /staffDocumentLibrary\?\.dispose\?\.\(\);context\.staffDocumentLibrary=null/);
  assert.match(library, /client\.capabilities\(\)/);
  assert.match(library, /client\.readDocuments\(/);
  assert.match(library, /documents\.read/);
  assert.doesNotMatch(library, /localStorage|localApiFetch|localApiDemoActor|x-ocs-local-demo-actor/);
});

test('document library provides filtered metadata, guarded claim links, empty/error/loading and cursor pagination', () => {
  for (const label of ['Buscar documentos', 'Estado de archivo', 'Clasificación', 'Aplicar filtros', 'Cargar más documentos', 'Actualizar documentos', 'Sin archivo recibido · solo metadatos']) assert.ok(library.includes(label));
  assert.match(library, /onOpenClaim\(item\.claimId\)/);
  assert.match(library, /state\.capabilities\.includes\('claims\.read'\)/);
  assert.match(library, /cursor, limit: 25/);
  assert.match(library, /aria-live/);
  assert.match(library, /aria-busy/);
  assert.match(styles, /@media\(max-width:760px\)[^{]*\{[^}]*\.staff-document/);
  assert.match(library, /state\.generation/);
  assert.match(library, /no descarga archivos ni cambia clasificación o visibilidad/);
});

class FakeElement {
  constructor(tagName) { this.tagName=tagName.toUpperCase();this.children=[];this.attributes={};this.dataset={};this.listeners={};this.textContent='';this.value=''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children=[...nodes]; }
  setAttribute(name,value) { this.attributes[name]=value; }
  addEventListener(name,handler) { this.listeners[name]=handler; }
}
function descendants(node) { return (node.children||[]).flatMap(child=>[child,...descendants(child)]); }
function visibleText(node) { return [node.textContent||'',...descendants(node).map(child=>child.textContent||'')].join(' '); }
function deferred() { let resolve;const promise=new Promise(done=>{resolve=done});return {promise,resolve}; }

test('metadata-only library rows show a no-file indicator and no file action controls',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag)};
  try {
    const opened=[];const container=new FakeElement('main');
    const libraryView=createStaffDocumentLibrary({client:{capabilities:async()=>['documents.read','claims.read'],readDocuments:async()=>({items:[{id:'document-metadata-only',claimId:'claim-synthetic',claimReference:'OCS-DEMO-1',fileName:'estimate-demo.pdf',documentType:'estimate',mediaType:'application/pdf',byteSize:null,status:'metadata_only',scanStatus:'not_uploaded',classification:'internal',visibility:'internal',version:1,updatedAt:'2026-11-06T12:00:00.000Z'}],nextCursor:null})},onOpenClaim:claimId=>opened.push(claimId)});
    await libraryView.mount(container);
    const row=descendants(container).find(node=>node.className==='staff-document-item');assert.ok(row);
    const actions=descendants(row).find(node=>node.className==='staff-document-actions');assert.ok(actions);
    assert.equal(descendants(actions).filter(node=>node.tagName==='BUTTON').length,0,'metadata-only entries expose no download, publish, edit, or export control');
    const indicator=descendants(actions).find(node=>node.dataset.documentLibraryActionIndicator==='no-file');assert.ok(indicator);assert.match(indicator.textContent,/Sin archivo recibido/);assert.match(indicator.attributes['aria-label'],/no hay descarga disponible/);
    const claimButton=descendants(row).find(node=>node.tagName==='BUTTON');assert.ok(claimButton);claimButton.listeners.click();assert.deepEqual(opened,['claim-synthetic'],'the only row action opens the authorized claim');
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('agency and role changes discard an in-flight library page and clear the prior mounted DOM',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag)};
  try {
    let context='session-a|agency-a|membership-a|agency_admin';let reads=0;const nextPage=deferred();
    const client={capabilities:async()=>context.includes('agency-a')?['documents.read','claims.read']:[],readDocuments:async({cursor})=>{reads++;if(!cursor)return {items:[{id:'agency-a-document',claimId:'claim-a',claimReference:'A-1',fileName:'Agency A private demo.pdf',documentType:'estimate',mediaType:'application/pdf',byteSize:null,status:'metadata_only',scanStatus:'not_uploaded',classification:'internal',visibility:'internal',version:1,updatedAt:'2026-11-06T12:00:00.000Z'}],nextCursor:'agency-a-next'};return nextPage.promise}};
    const libraryView=createStaffDocumentLibrary({client,getContext:()=>context});const oldContainer=new FakeElement('main');await libraryView.mount(oldContainer);
    assert.match(visibleText(oldContainer),/Agency A private demo\.pdf/);
    const next=descendants(oldContainer).find(node=>node.tagName==='BUTTON'&&node.textContent==='Cargar más documentos');assert.ok(next);next.listeners.click();assert.equal(reads,2);
    context='session-b|agency-b|membership-b|assistant';const newContainer=new FakeElement('main');await libraryView.mount(newContainer);
    assert.doesNotMatch(visibleText(oldContainer),/Agency A private demo\.pdf/,'the previous DOM is cleared when mounting a new scope');
    assert.doesNotMatch(visibleText(newContainer),/Agency A private demo\.pdf/);
    assert.match(visibleText(newContainer),/no tiene permiso/);
    nextPage.resolve({items:[{id:'late-agency-a',claimId:'claim-a',fileName:'Late agency A record.pdf',documentType:'estimate',mediaType:'application/pdf',byteSize:null,status:'metadata_only',scanStatus:'not_uploaded',classification:'internal',visibility:'internal',version:1,updatedAt:'2026-11-06T12:01:00.000Z'}],nextCursor:null});await new Promise(resolve=>setImmediate(resolve));
    assert.doesNotMatch(visibleText(oldContainer),/Late agency A record\.pdf/);assert.doesNotMatch(visibleText(newContainer),/Late agency A record\.pdf/);
    libraryView.dispose();assert.equal(newContainer.children.length,0,'disposing the authenticated library clears its rendered records');
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('an in-flight library response is discarded if context changes before it resolves',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag)};
  try {
    let context='agency-a|Admin';const pending=deferred();const container=new FakeElement('main');
    const libraryView=createStaffDocumentLibrary({getContext:()=>context,client:{capabilities:async()=>['documents.read'],readDocuments:()=>pending.promise}});
    const mounting=libraryView.mount(container);await Promise.resolve();context='agency-b|Adjuster';pending.resolve({items:[{id:'stale',claimId:'claim-a',fileName:'Stale agency A document.pdf',documentType:'estimate',mediaType:'application/pdf',byteSize:null,status:'metadata_only',scanStatus:'not_uploaded',classification:'internal',visibility:'internal',version:1,updatedAt:'2026-11-06T12:00:00.000Z'}],nextCursor:null});await mounting;
    assert.doesNotMatch(visibleText(container),/Stale agency A document\.pdf/);assert.match(visibleText(container),/Cambió la agencia, el rol o la sesión/);
    libraryView.dispose();
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('document read 403 redacts cached rows, removes stale read capability, and can recheck access',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag)};
  try {
    let readCount=0;let capabilities=['documents.read'];let rejectPending;const pending={promise:new Promise((_resolve,reject)=>{rejectPending=reject})};const container=new FakeElement('main');
    const client={capabilities:async()=>capabilities,readDocuments:async()=>{readCount++;if(readCount===1)return{items:[{id:'visible-before-denial',claimId:'claim-a',claimReference:'A-1',fileName:'Synthetic visible.pdf',documentType:'estimate',mediaType:'application/pdf',byteSize:null,status:'metadata_only',scanStatus:'not_uploaded',classification:'internal',visibility:'internal',version:1,updatedAt:'2026-11-06T12:00:00.000Z'}],nextCursor:'next-page'};if(readCount===2)return pending.promise;return{items:[],nextCursor:null}}};
    const libraryView=createStaffDocumentLibrary({client});await libraryView.mount(container);
    assert.match(visibleText(container),/Synthetic visible\.pdf/);
    const more=descendants(container).find(node=>node.tagName==='BUTTON'&&node.textContent==='Cargar más documentos');assert.ok(more);more.listeners.click();
    const denied=Object.assign(new Error('Document read denied.'),{status:403});rejectPending(denied);await new Promise(resolve=>setImmediate(resolve));
    assert.doesNotMatch(visibleText(container),/Synthetic visible\.pdf/);
    assert.match(visibleText(container),/Document read denied/);
    assert.match(visibleText(container),/no tiene permiso/);
    const retry=descendants(container).find(node=>node.tagName==='BUTTON'&&node.textContent==='Volver a verificar permisos');assert.ok(retry);
    retry.listeners.click();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(readCount,3);
    assert.match(visibleText(container),/No hay documentos visibles/);
    libraryView.dispose();
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('refresh clears the previous library capability snapshot before checking the same context again',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag)};
  try {
    let calls=0;const denied=Object.assign(new Error('Permission refresh denied.'),{status:403});const container=new FakeElement('main');
    const client={capabilities:async()=>{calls++;if(calls===1)return['documents.read'];throw denied},readDocuments:async()=>({items:[{id:'prior',claimId:'claim-a',claimReference:'A-1',fileName:'Prior readable row.pdf',documentType:'estimate',mediaType:'application/pdf',byteSize:null,status:'metadata_only',scanStatus:'not_uploaded',classification:'internal',visibility:'internal',version:1,updatedAt:'2026-11-06T12:00:00.000Z'}],nextCursor:null})};
    const libraryView=createStaffDocumentLibrary({client});await libraryView.mount(container);assert.match(visibleText(container),/Prior readable row\.pdf/);
    await libraryView.refresh();assert.doesNotMatch(visibleText(container),/Prior readable row\.pdf/);assert.match(visibleText(container),/no tiene permiso/);
    assert.ok(descendants(container).some(node=>node.tagName==='BUTTON'&&node.textContent==='Volver a verificar permisos'));
    libraryView.dispose();
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('a new authenticated session snapshot invalidates a pending response even when agency and role stay the same',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag)};
  try {
    const agency={agencyId:'agency-a',membershipId:'membership-a',role:'agency_admin'};let context=Object.freeze({mode:'workspace-unavailable',selectedAgency:agency});const pending=deferred();const container=new FakeElement('main');
    const libraryView=createStaffDocumentLibrary({getContext:()=>context,client:{capabilities:async()=>['documents.read'],readDocuments:()=>pending.promise}});
    const mounting=libraryView.mount(container);await Promise.resolve();context=Object.freeze({mode:'workspace-unavailable',selectedAgency:agency});pending.resolve({items:[{id:'stale-session',claimId:'claim-a',fileName:'Previous session record.pdf',documentType:'estimate',mediaType:'application/pdf',byteSize:null,status:'metadata_only',scanStatus:'not_uploaded',classification:'internal',visibility:'internal',version:1,updatedAt:'2026-11-06T12:00:00.000Z'}],nextCursor:null});await mounting;
    assert.doesNotMatch(visibleText(container),/Previous session record\.pdf/);assert.match(visibleText(container),/Cambió la agencia, el rol o la sesión/);
    libraryView.dispose();
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});
