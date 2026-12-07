import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStaffClientDirectory } from './staff-client-directory.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const screen = readFileSync(resolve(root, 'src/staff-client-directory.js'), 'utf8');
const tableSource = readFileSync(resolve(root, 'src/staff-client-table.js'), 'utf8');
const tableCopy = readFileSync(resolve(root, 'src/staff-client-table-i18n.js'), 'utf8');
const styles = readFileSync(resolve(root, 'src/full-demo.css'), 'utf8');
const workspace = readFileSync(resolve(root, 'src/staff-claims-workspace.js'), 'utf8');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const staffAuthGateView = readFileSync(resolve(root, 'src/staff-auth-gate-view.js'), 'utf8');
const authenticatedWorkspace = `${demo}\n${staffAuthGateView}`;

test('authenticated client directory is tenant API backed and keeps permission denial in the server boundary', () => {
  assert.match(demo,/async function staffClaimsClientBindingForSession\(onBound\)[\s\S]*?const snapshot=context\.staffAuthSession\.snapshot[\s\S]*?bindStaffClaimCommandClient\(context,workspace\.client\)[\s\S]*?onBound\(binding\)/);
  assert.match(staffAuthGateView,/candidate\.snapshot!==session\.snapshot\)return false;[\s\S]*?createStaffClientDirectory\(\{client,role:mountedAuth\.selectedAgency\.role,getContext:\(\)=>session\.snapshot,onAuthError/);
  assert.match(staffAuthGateView,/context\.staffAuthSession!==session\|\|session\.snapshot!==mountedAuth\|\|mountedAuth\.selectedAgency!==agency/);
  assert.match(authenticatedWorkspace, /staffClientDirectory\?\.dispose\?\.\(\)/);
  assert.match(authenticatedWorkspace, /context.staffClaimsView==='client-directory'[\s\S]*?staffClientDirectory\.mount\(mount\)/);
  assert.match(screen, /client\.capabilities\(\)/);
  assert.match(screen, /const options=\{q:state\.query/);
  assert.match(screen, /!snapshot\.capabilities\.includes\('clients\.read'\)/);
  assert.doesNotMatch(screen, /localStorage|localApiFetch|localApiDemoActor|x-ocs-local-demo-actor/);
});

test('client directory supports search, status filtering, sorting, cursor pagination, view, create, edit, and confirmed deletion/restoration', () => {
  for (const action of ['Buscar cliente', 'Cargar más', 'Ver perfil', '＋ Nuevo cliente', 'Guardar cambios', 'Eliminar', 'Restaurar cliente', 'Activos', 'Archivados', 'Nombre A–Z', 'Nombre Z–A', 'Más recientes']) {
    assert.ok(screen.includes(action)||tableCopy.includes(action), `missing client directory action: ${action}`);
  }
  assert.match(screen, /const options=\{q:state\.query,status:state\.status,sort:state\.sort,cursor:retain\?state\.cursor:null,limit:25\}/);
  assert.match(screen, /state\.status = status\.value; state\.cursor = null; void load\(\)/);
  assert.match(screen, /state\.sort = sort\.value; state\.cursor = null; void load\(\)/);
  assert.match(screen, /form\.reportValidity\(\)/);
  assert.match(screen, /client\.createClient\(fields\)/);
  assert.match(screen, /createStaffClientDirectoryEdit\(\{client,item:editor\.item,identity,current/);
  assert.match(screen, /globalThis\.confirm/);
  assert.match(screen, /client\.deleteClient\(item\.id, item\.version, idempotencyKey\)/);
  assert.match(screen, /client\.restoreClient\(deleted\.id, deleted\.version\)/);
  assert.match(screen, /await client\.createClient\(fields\);\s*if\(discardStaleContext\(requestContext\)\)return/);
  assert.match(screen, /client\.deleteClient\(item\.id, item\.version, idempotencyKey\);\s*if\(discardStaleContext\(requestContext\)\)return/);
  assert.match(screen, /client\.restoreClient\(deleted\.id, deleted\.version\);\s*if\(discardStaleContext\(requestContext\)\)return/);
  assert.match(screen, /client\.createLocalContactVerificationChallenge\(item\.id,channel\);if\(generation!==detailGeneration\|\|state\.detail\?\.item\?\.id!==item\.id\)return;if\(discardStaleContext\(requestContext\)\)return/);
  assert.match(screen, /client\.verifyLocalContactChallenge\(item\.id,challenge\.id,code\);if\(generation!==detailGeneration\|\|state\.detail\?\.item\?\.id!==item\.id\)return;if\(discardStaleContext\(requestContext\)\)return/);
  assert.match(screen, /currentRole\(\) !== 'agency_admin' \|\| !state\.capabilities\.includes\('agency\.access\.manage'\)/);
  assert.match(tableSource, /aria-live/);
  assert.match(tableSource, /aria-busy/);
  assert.match(styles, /@media\(max-width:620px\)[^{]*\{[^}]*\.staff-client-directory/);
  assert.match(screen, /state\.generation/);
  assert.match(screen, /dispose\(\) \{ state\.generation\+\+; detailGeneration\+\+/);
});

test('Customer 360 contact verification is a visible permission-gated local simulation with an actionable retry form',()=>{
  assert.match(screen,/state\.capabilities\.includes\('clients\.write'\)\) panel\.append\(renderContactVerification/);
  for(const label of ['Verificación de contacto · DEMO','Simulación local. No se envía email ni SMS','Simular por email','Simular por SMS','Confirmar simulación'])assert.ok(screen.includes(label),`missing contact verification control/state: ${label}`);
  assert.match(screen,/client\.createLocalContactVerificationChallenge\(item\.id,channel\)/);
  assert.match(screen,/client\.verifyLocalContactChallenge\(item\.id,challenge\.id,code\)/);
  assert.match(workspace,/async createLocalContactVerificationChallenge\(clientId, channel/);
  assert.match(workspace,/async verifyLocalContactChallenge\(clientId, challengeId, code\)/);
  assert.doesNotMatch(screen,/sendEmail|sendSms|gmail\.com|vonage/i);
});

test('authenticated client restore and delete bind the selected agency, version and retry contract', () => {
  assert.match(workspace, /async deleteClient\(clientId, version, idempotencyKey/);
  assert.match(workspace, /method: 'DELETE'[\s\S]*?'x-ocs-agency-id': agencyId[\s\S]*?'if-match': `"\$\{version\}"`, 'idempotency-key': idempotencyKey/);
  assert.match(workspace, /async restoreClient\(clientId, version, idempotencyKey/);
  assert.match(workspace, /method: 'POST', headers: \{ 'if-match': `"\$\{version\}"`, 'idempotency-key': idempotencyKey \}, body: \{\}, entity: 'client'/);
});

test('client detail and local verification requests cannot overwrite a newer selection', () => {
  assert.match(screen, /let detailGeneration = 0/);
  assert.match(screen, /const generation=\+\+detailGeneration/);
  assert.match(screen, /if\(generation!==detailGeneration\)return;if\(requestContext!==currentContext\(\)\|\|requestContext!==state\.contextKey\)/);
  assert.match(screen, /detailGeneration\+\+;dropCustomValues\(\); state\.detail = null/);
  assert.match(screen, /if\(generation!==detailGeneration\|\|state\.detail\?\.item\?\.id!==item\.id\)return/);
});

test('stale client-detail and contact responses cannot refresh or render into a different session', () => {
  assert.match(screen, /catch \(error\) \{ if\(generation!==detailGeneration\)return;if\(discardStaleContext\(requestContext\)\)return;if\(\[401,403,404\]\.includes\(error\.status\)\)\{denyRead\(\)/);
  assert.match(screen, /catch\(error\)\{if\(generation!==detailGeneration\|\|state\.detail\?\.item\?\.id!==item\.id\)return;if\(discardStaleContext\(requestContext\)\)return;if\(error\.status===401\)onAuthError\(error\)/);
});

class FakeElement {
  constructor(tagName) { this.tagName=tagName.toUpperCase();this.children=[];this.attributes={};this.listeners={};this.textContent='';this.value=''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children=[...nodes]; }
  setAttribute(name,value) { this.attributes[name]=value; }
  addEventListener(name,handler) { this.listeners[name]=handler; }
  reportValidity() { return true; }
}
function descendants(node) { return (node.children||[]).flatMap(child=>[child,...descendants(child)]); }
function visibleText(node) { return [node.textContent||'',...descendants(node).map(child=>child.textContent||'')].join(' '); }
function deferred() { let resolve;const promise=new Promise(done=>{resolve=done});return {promise,resolve}; }

test('client directory drops pending pages on a replacement session snapshot with the same agency and role',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag)};
  try {
    const agency={agencyId:'agency-a',membershipId:'membership-a',role:'agency_admin'};let context=Object.freeze({mode:'workspace-unavailable',selectedAgency:agency});let capabilityReads=0;const pending=deferred();
    const client={capabilities:async()=>++capabilityReads===1?['clients.read']:[],readClients:()=>pending.promise};
    const directory=createStaffClientDirectory({client,role:'agency_admin',getContext:()=>context});const oldContainer=new FakeElement('main');const firstMount=directory.mount(oldContainer);await Promise.resolve();
    context=Object.freeze({mode:'workspace-unavailable',selectedAgency:agency});const newContainer=new FakeElement('main');await directory.mount(newContainer);
    pending.resolve({items:[{id:'old-session-client',displayName:'Previous session client',status:'active',email:null,phone:null,version:1}],nextCursor:null});await firstMount;
    assert.doesNotMatch(visibleText(oldContainer),/Previous session client/);assert.doesNotMatch(visibleText(newContainer),/Previous session client/);
    assert.match(visibleText(newContainer),/Cambió la agencia, el rol o la sesión/);assert.match(visibleText(newContainer),/no tiene permiso/);
    directory.dispose();assert.equal(newContainer.children.length,0);
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('client create result is discarded if the authenticated session changes while the mutation is pending',async()=>{
  const previousDocument=globalThis.document;const previousFormData=globalThis.FormData;globalThis.document={createElement:tag=>new FakeElement(tag)};
  globalThis.FormData=class { get(name) { return ({displayName:'Synthetic Demo Client',email:'demo@example.test',phone:''})[name]??''; } };
  try {
    const agency={agencyId:'agency-a',membershipId:'membership-a',role:'agency_admin'};let context=Object.freeze({mode:'workspace-unavailable',selectedAgency:agency});let capabilityReads=0;const pending=deferred();let createStarted=false;
    const client={capabilities:async()=>++capabilityReads===1?['clients.read','clients.write']:[],readClients:async()=>({items:[],nextCursor:null}),createClient:()=>{createStarted=true;return pending.promise}};
    const directory=createStaffClientDirectory({client,role:'agency_admin',getContext:()=>context});const oldContainer=new FakeElement('main');await directory.mount(oldContainer);
    descendants(oldContainer).find(node=>node.tagName==='BUTTON'&&node.textContent==='＋ Nuevo cliente').listeners.click();
    descendants(oldContainer).find(node=>node.className==='staff-client-directory-form').listeners.submit({preventDefault(){}});assert.equal(createStarted,true);
    context=Object.freeze({mode:'workspace-unavailable',selectedAgency:agency});const newContainer=new FakeElement('main');await directory.mount(newContainer);
    pending.resolve({id:'client-created-under-old-session'});await new Promise(resolve=>setImmediate(resolve));
    assert.doesNotMatch(visibleText(oldContainer),/Synthetic Demo Client|Cliente creado/);assert.doesNotMatch(visibleText(newContainer),/Synthetic Demo Client|Cliente creado/);
    assert.match(visibleText(newContainer),/Cambió la agencia, el rol o la sesión/);assert.match(visibleText(newContainer),/no tiene permiso/);
    directory.dispose();
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;if(previousFormData===undefined)delete globalThis.FormData;else globalThis.FormData=previousFormData; }
});
