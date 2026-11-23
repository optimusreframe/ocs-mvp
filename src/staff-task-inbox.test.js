import{commandInboxFixture,settleAndConfirmTaskReview}from'./inbox-command-review-test-fixture.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStaffTaskInbox as createInbox } from './staff-task-inbox.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const screen = readFileSync(resolve(root,'src/inbox-task-board-view.js'),'utf8')+'\n'+readFileSync(resolve(root, 'src/task-create-fields.js'),'utf8')+'\n'+readFileSync(resolve(root, 'src/staff-task-inbox.js'), 'utf8')+'\n'+readFileSync(resolve(root,'src/inbox-checklist-mutations.js'),'utf8')+'\n'+readFileSync(resolve(root,'src/inbox-task-mutations.js'),'utf8')+'\n'+readFileSync(resolve(root,'src/inbox-task-detail-reader.js'),'utf8')+'\n'+readFileSync(resolve(root,'src/inbox-collection-reader.js'),'utf8')+'\n'+readFileSync(resolve(root,'src/inbox-create-options-reader.js'),'utf8');
const styles = readFileSync(resolve(root, 'src/full-demo.css'), 'utf8');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const staffAuthGateView = readFileSync(resolve(root, 'src/staff-auth-gate-view.js'), 'utf8');
const authenticatedWorkspace = `${demo}\n${staffAuthGateView}`;

test('authenticated task inbox is linked from the agency workspace and uses server capabilities', () => {
  assert.match(authenticatedWorkspace, /await import\('\.\/staff-task-inbox\.js'\)/);
  assert.match(staffAuthGateView, /createStaffTaskInbox\(\{client,openCreate,initialTaskId,initialLayout,getContext:\(\)=>context\.staffAuthSession\.snapshot,onAuthError/);
  assert.match(staffAuthGateView, /const authSnapshot=context\.staffAuthSession\.snapshot;[\s\S]*?context\.staffAuthSession\.snapshot===authSnapshot/);
  assert.match(authenticatedWorkspace, /staffTaskInbox\?\.dispose\?\.\(\)/);
  assert.match(authenticatedWorkspace, /context.staffClaimsView==='task-inbox'[\s\S]*?staffTaskInbox\.mount\(mount\)/);
  assert.match(screen, /client\.capabilities\(\)/);
  assert.match(screen, /client\.readTasks\(null/);
  assert.match(screen, /tasks\.read/);
  assert.doesNotMatch(screen, /localStorage|localApiFetch|localApiDemoActor|x-ocs-local-demo-actor/);
});

test('task inbox searches, filters, sorts, paginates and opens claim-scoped details', () => {
  for (const label of ['Buscar tareas', 'Estado', 'Ordenar por', 'Aplicar filtros', 'Cargar más tareas', 'Ver tarea', 'Abrir claim']) assert.ok(screen.includes(label));
  assert.match(screen, /cursor:append\?cursor:null/);
  assert.match(screen, /client\.readTask\(taskId\)/);
  assert.match(screen, /client\.readTaskChecklistPage\(taskId/);
  assert.match(screen, /onOpenClaim\(task\.claimId\)/);
  assert.match(screen, /state\.generation/);
  assert.match(screen, /function redactDeniedTaskRead\(error\)[\s\S]*?state\.capabilities = state\.capabilities\.filter\(capability => capability !== 'tasks\.read'\)[\s\S]*?state\.page = null; state\.loading = false; state\.detail = null/);
  assert.match(screen, /onDenied:handleTaskAccessDenial/);
  assert.match(screen, /if \(!\[401, 403, 404\]\.includes\(error\.status\)\) return false;/);
  assert.match(screen, /Volver a verificar permisos/);
  assert.match(screen, /aria-live/);
  assert.match(styles, /@media\(max-width:760px\)[^{]*\{[^}]*\.staff-task/);
});

test('task inbox can create a tenant task from an explicitly selected claim with scoped assignees', () => {
  for (const label of ['Nueva tarea', 'Buscar claim', 'Tarea de agencia (sin claim)', 'Responsable de la tarea', 'Requiere checklist para completarse', 'Crear tarea']) assert.ok(screen.includes(label));
  assert.match(screen, /if \(state\.capabilities\.includes\('tasks\.write'\)\) \{/);
  assert.match(screen, /client\.list\(\{q:query,cursor:/);
  assert.match(screen, /client\.readTaskAssignees\(parentArg\(selection\),\{cursor:append\?cursor:null\}\)/);
  assert.match(screen, /client\.createTask\(attempt\.parent,attempt\.payload,attempt\.idempotencyKey\)/);
  assert.match(screen,/idempotencyKey:makeKey\(\)/);assert.match(screen,/state.mutationRetry=attempt/);
  assert.match(screen, /form\.reportValidity\(\)/);
  assert.match(screen, /state\.capabilities=state\.capabilities\.filter\(capability=>capability!=='tasks\.write'\)/);
  assert.match(staffAuthGateView, /openStaffTaskInbox\(context,\{openCreate=false,initialTaskId=null,initialLayout='list',isSourceCurrent=\(\)=>true\}=\{\}\)/);
  assert.match(demo, /openStaffTaskInbox\(staffAuthGateContext\(\),\{openCreate:true\}\)/);
});

test('task mutations use versions, required checklist gates, checklist editors and terminal-state limits', () => {
  assert.match(screen, /client\.updateTask\(attempt\.parent,attempt\.taskId,attempt\.version,attempt\.payload,attempt\.idempotencyKey\)/);
  assert.match(screen, /taskCompletionReadiness\(task, checklist\)/);
  assert.match(screen, /if \(nextStatus === 'done' && !readiness\.ready\) continue/);
  assert.match(screen, /\['done', 'cancelled'\]\.includes\(task\.status\)/);
  assert.match(screen, /client\.updateTaskChecklistItem/);
  assert.match(screen, /client\.createTaskChecklistItem/);
  assert.match(screen, /form\.reportValidity\(\)/);
  assert.match(screen, /If-Match|task\.version/);
  assert.match(screen, /client\.createTask\(attempt\.parent,attempt\.payload,attempt\.idempotencyKey\)/);
  assert.match(screen, /client\.updateTask\(attempt\.parent,attempt\.taskId,attempt\.version,attempt\.payload,attempt\.idempotencyKey\)/);
  assert.match(screen, /client\.updateTaskChecklistItem\(operation\.taskId,operation\.itemId,operation\.version,operation\.payload,operation\.idempotencyKey\)/);
  assert.match(screen, /client\.createTaskChecklistItem\(operation\.taskId,operation\.payload,operation\.idempotencyKey\)/);
  assert.match(screen, /La respuesta de \$\{state\.mutationRetry\.label\} pudo perderse/);
  assert.match(screen, /function retryTaskMutation\(\)[\s\S]*?taskMutations\.persist\(operation,\{retry:true\}\)/);
});

test('task editing exposes eligible claim-scoped assignees and sends a reassignment only when selected', () => {
  assert.match(screen, /client\.readTaskAssignees\(parentArg\(task\)\)/);
  assert.match(screen, /addSelect\(form, 'assigneeMembershipId', 'Cambiar responsable'/);
  assert.match(screen, /if \(assigneeMembershipId\) fields\.assigneeMembershipId = assigneeMembershipId/);
  assert.match(screen, /function loadDetailAssignees\(task,\{cursor=null\}=\{\}\)/);
  assert.match(screen, /Cargar más responsables/);
  assert.match(screen, /client\.updateTask\(attempt\.parent,attempt\.taskId,attempt\.version,attempt\.payload,attempt\.idempotencyKey\)/);
});

test('a task transition refreshes the list without reopening a detail the user closed or replaced', () => {
  assert.match(screen,/close\.addEventListener\('click',[^\n]*detailReader\.close\(renderedDetail\)/);
  assert.match(screen,/state.detail===detail/);assert.match(screen,/record.version>=recovery.floor/);assert.match(screen,/state.taskReadBlocked/);
});

test('task-only roles do not see claim identifiers in the list or task detail', () => {
  assert.match(screen, /state\.capabilities\.includes\('claims\.read'\) \? `Claim \$\{task\.claimId\.slice\(0, 8\)\.toUpperCase\(\)\}` : 'Claim restringido'/);
  assert.match(screen, /\['Asociación de tarea', task\.clientId \? 'Tarea de cliente' : !task\.claimId \? 'Tarea de agencia' : state\.capabilities\.includes\('claims\.read'\) \? task\.claimId\.slice\(0, 8\)\.toUpperCase\(\) : 'Claim restringido'\]/);
  assert.match(screen, /if \(task\.claimId && state\.capabilities\.includes\('claims\.read'\)\) \{ const claimAction=collectionReader\.action\(\{row:task,claim:true\}\),open = el\('button', 'staff-task-claim-link'/);
});

class FakeElement {
  constructor(tagName) { this.tagName=tagName.toUpperCase();this.children=[];this.attributes={};this.listeners={};this.textContent='';this.value=''; }
  append(...nodes) { for(const node of nodes){if(this.tagName==='SELECT'&&node.tagName==='OPTION'&&(node.selected||!this.children.length))this.value=node.value;this.children.push(node)} }
  replaceChildren(...nodes) { this.children=[...nodes]; }
  setAttribute(name,value) { this.attributes[name]=value; }
  querySelector(selector){const key=selector.match(/^\[([^\]]+)\]$/)?.[1];return key?descendants(this).find(n=>Object.hasOwn(n.attributes,key)):null;}
  focus(){globalThis.document.activeElement=this;}
  addEventListener(name,handler) { this.listeners[name]=handler; }
  setCustomValidity(message) { this.validationMessage=message; }
  reportValidity() { return !this.validationMessage; }
}
function descendants(node) { return (node.children||[]).flatMap(child=>[child,...descendants(child)]); }
function visibleText(node) { return [node.textContent||'',...descendants(node).map(child=>child.textContent||'')].join(' '); }
function deferred() { let resolve;const promise=new Promise(done=>{resolve=done});return {promise,resolve}; }

test('task inbox discards a pending task page after a replacement session snapshot with the same agency and role',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag)};
  try {
    const agency={agencyId:'d4856237-b157-537b-9b2e-1f666c775c99',membershipId:'6dd3c85a-484f-554b-a284-06059b12bf55',role:'agency_admin'};let context=Object.freeze({mode:'workspace-unavailable',selectedAgency:agency});let capabilityReads=0;const pending=deferred();
    const client={capabilities:async()=>++capabilityReads===1?['tasks.read']:[],readTasks:()=>pending.promise};
    const inbox=createStaffTaskInbox({client,getContext:()=>context});const oldContainer=new FakeElement('main');const firstMount=inbox.mount(oldContainer);await Promise.resolve();
    context=Object.freeze({mode:'workspace-unavailable',selectedAgency:agency});const newContainer=new FakeElement('main');await inbox.mount(newContainer);
    pending.resolve({items:[{id:'2f800db7-b721-5dd4-af89-d30c5aa53fda',claimId:'d3e86fad-f49e-57cc-9c55-38adaa429f89',clientId:null,title:'Previous session task',status:'open',priority:'normal',assigneeMembershipId:null,dueAt:null,checklistRequired:false,version:1}],nextCursor:null});await firstMount;
    assert.doesNotMatch(visibleText(oldContainer),/Previous session task/);assert.doesNotMatch(visibleText(newContainer),/Previous session task/);
    assert.match(visibleText(newContainer),/Cambió la agencia, el rol o la sesión/);assert.match(visibleText(newContainer),/no tiene permiso/);
    inbox.dispose();assert.equal(newContainer.children.length,0);
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('task list 403 clears prior rows and offers a permission recheck before loading fresh data',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag)};
  try {
    let readCount=0;const pending={promise:new Promise((_resolve,reject)=>{setImmediate(()=>reject(Object.assign(new Error('Task read denied.'),{status:403})))})};const container=new FakeElement('main');
    const task={id:'b73e8fd8-f503-5e97-a0cd-1728cb38691d',claimId:'812af46a-d697-50b1-9e00-0bf8485d833a',clientId:null,title:'Previously authorized task',status:'open',priority:'normal',assigneeMembershipId:null,dueAt:null,checklistRequired:false,version:1};
    const client={capabilities:async()=>['tasks.read'],readTasks:async()=>{readCount++;if(readCount===1)return{items:[task],nextCursor:'next'};if(readCount===2)return pending.promise;return{items:[],nextCursor:null}}};
    const inbox=createStaffTaskInbox({client});await inbox.mount(container);assert.match(visibleText(container),/Previously authorized task/);
    const more=descendants(container).find(node=>node.tagName==='BUTTON'&&node.textContent==='Cargar más tareas');assert.ok(more);more.listeners.click();await settleAndConfirmTaskReview();
    assert.doesNotMatch(visibleText(container),/Previously authorized task/);assert.match(visibleText(container),/Task read denied/);assert.match(visibleText(container),/no tiene permiso/);
    const retry=descendants(container).find(node=>node.tagName==='BUTTON'&&node.textContent==='Volver a verificar permisos');assert.ok(retry);retry.listeners.click();await settleAndConfirmTaskReview();
    assert.equal(readCount,3);assert.match(visibleText(container),/No hay tareas visibles/);
    inbox.dispose();
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('task detail 403 clears both the task dossier and the shared task list projection',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag)};
  try {
    const task={id:'c359a11f-74d9-57d3-a48f-e935cf27a599',claimId:'3fe85162-e77d-5a7c-bf1e-773ac1b7cafe',clientId:null,title:'Readable task before denial',status:'open',priority:'normal',assigneeMembershipId:null,dueAt:null,checklistRequired:false,version:1};const denied=Object.assign(new Error('Task detail denied.'),{status:403});const container=new FakeElement('main');
    const client={capabilities:async()=>['tasks.read','claims.read'],readTasks:async()=>({items:[task],nextCursor:null}),readTask:async()=>{throw denied}};
    const inbox=createStaffTaskInbox({client});await inbox.mount(container);
    descendants(container).find(node=>node.tagName==='BUTTON'&&node.textContent==='Ver tarea').listeners.click();await settleAndConfirmTaskReview();
    assert.doesNotMatch(visibleText(container),/Readable task before denial/);assert.match(visibleText(container),/Task detail denied/);assert.match(visibleText(container),/Volver a verificar permisos/);
    inbox.dispose();
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('task detail 404 after a scope change removes the stale row and refreshes the authorized list',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag)};
  try {
    const task={id:'de5fb779-0706-5479-b9c0-d7399dbb894c',claimId:'20b93507-1e56-5b86-a7da-766cddb693aa',clientId:null,title:'Previously visible synthetic task',status:'open',priority:'high',assigneeMembershipId:'fb9b559d-44b8-57c7-bbb5-ac2150794150',dueAt:null,checklistRequired:false,version:2};let listReads=0;const container=new FakeElement('main');
    const client={capabilities:async()=>['tasks.read','claims.read'],readTasks:async()=>++listReads===1?{items:[task],nextCursor:null}:{items:[],nextCursor:null},readTask:async()=>{throw Object.assign(new Error('Task not found.'),{status:404})}};
    const inbox=createStaffTaskInbox({client});await inbox.mount(container);assert.match(visibleText(container),/Previously visible synthetic task/);
    descendants(container).find(node=>node.tagName==='BUTTON'&&node.textContent==='Ver tarea').listeners.click();await settleAndConfirmTaskReview();await settleAndConfirmTaskReview();
    assert.doesNotMatch(visibleText(container),/Previously visible synthetic task|fb9b559d-44b8-57c7-bbb5-ac2150794150/);assert.match(visibleText(container),/La tarea ya no está disponible para este rol/);assert.equal(listReads,2);
    inbox.dispose();
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('task edit submits a selected eligible assignee and leaves the assignment untouched when no option is chosen',async()=>{
  const previousDocument=globalThis.document;const previousFormData=globalThis.FormData;globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const node=new FakeElement('#text');node.textContent=String(text);return node}};
  globalThis.FormData=class { constructor(form){this.form=form} get(name){return descendants(this.form).find(node=>node.name===name)?.value??''} };
  try {
    const task={id:'a542ccb9-c2f7-5351-bebc-3f8ed6643ab6',claimId:'81b83c76-2e0b-5182-a2a4-a57827dd61f4',clientId:null,title:'Synthetic reassignment task',status:'open',priority:'normal',assigneeMembershipId:'261c47ac-f44f-5564-b031-7cc92afeae35',dueAt:null,checklistRequired:false,version:1};const eligible={membershipId:'d24850ce-fc85-5447-bb3e-e699c72a7e48',role:'adjuster'};const calls=[];let current=task;
    const client={capabilities:async()=>['tasks.read','tasks.write','claims.read'],readTasks:async()=>({items:[current],nextCursor:null}),readTask:async()=>current,readTaskChecklist:async()=>[],readTaskAssignees:async()=>({items:[eligible],nextCursor:null}),updateTask:async(_claimId,_taskId,_version,fields)=>{calls.push(fields);current={...current,...fields,version:current.version+1};return current}};
    const container=new FakeElement('main');const inbox=createStaffTaskInbox({client});await inbox.mount(container);
    descendants(container).find(node=>node.tagName==='BUTTON'&&node.textContent==='Ver tarea').listeners.click();await settleAndConfirmTaskReview();
    let form=descendants(container).find(node=>node.tagName==='FORM'&&node.className==='staff-task-edit');assert.ok(form);
    const responsible=descendants(form).find(node=>node.name==='assigneeMembershipId');assert.ok(responsible);responsible.value=eligible.membershipId;
    form.listeners.submit({preventDefault(){}});await settleAndConfirmTaskReview();await settleAndConfirmTaskReview();
    assert.equal(calls.length,1);assert.equal(calls[0].assigneeMembershipId,'d24850ce-fc85-5447-bb3e-e699c72a7e48');
    form=descendants(container).find(node=>node.tagName==='FORM'&&node.className==='staff-task-edit');assert.ok(form);form.listeners.submit({preventDefault(){}});await settleAndConfirmTaskReview();await settleAndConfirmTaskReview();
    assert.equal(calls.length,2);assert.equal(Object.hasOwn(calls[1],'assigneeMembershipId'),false,'saving unrelated fields preserves the current assignee');
    inbox.dispose();
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;if(previousFormData===undefined)delete globalThis.FormData;else globalThis.FormData=previousFormData; }
});

test('task mutation results are discarded when the authenticated session changes before completion',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const node=new FakeElement('#text');node.textContent=String(text);return node}};
  try {
    const agency={agencyId:'d4856237-b157-537b-9b2e-1f666c775c99',membershipId:'6dd3c85a-484f-554b-a284-06059b12bf55',role:'agency_admin'};let context=Object.freeze({mode:'workspace-unavailable',selectedAgency:agency});let capabilityReads=0;const pending=deferred();let updateStarted=false;
    const task={id:'a722c29e-f1e8-5c7b-8826-e19097a9f4b2',claimId:'c73ae7bd-ad28-5b36-bc36-8d46d40ab6b3',clientId:null,title:'Synthetic task',status:'open',priority:'normal',assigneeMembershipId:null,dueAt:null,checklistRequired:false,version:1};
    const client={capabilities:async()=>++capabilityReads<=2?['tasks.read','tasks.write','claims.read']:[],readTasks:async()=>({items:[task],nextCursor:null}),readTask:async()=>task,readTaskChecklist:async()=>[],updateTask:()=>{updateStarted=true;return pending.promise}};
    const inbox=createStaffTaskInbox({client,getContext:()=>context});const oldContainer=new FakeElement('main');await inbox.mount(oldContainer);
    descendants(oldContainer).find(node=>node.tagName==='BUTTON'&&node.textContent==='Ver tarea').listeners.click();await settleAndConfirmTaskReview();
    descendants(oldContainer).find(node=>node.tagName==='BUTTON'&&node.textContent==='Mover a En curso').listeners.click();await settleAndConfirmTaskReview();assert.equal(updateStarted,true);
    context=Object.freeze({mode:'workspace-unavailable',selectedAgency:agency});const newContainer=new FakeElement('main');await inbox.mount(newContainer);
    pending.resolve({});await settleAndConfirmTaskReview();
    assert.doesNotMatch(visibleText(oldContainer),/Synthetic task|Tarea actualizada/);assert.doesNotMatch(visibleText(newContainer),/Synthetic task|Tarea actualizada/);
    assert.match(visibleText(newContainer),/Cambió la agencia, el rol o la sesión/);assert.match(visibleText(newContainer),/no tiene permiso/);
    inbox.dispose();
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('an ambiguous task update locks edits and retries with the same key without a second effect',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const node=new FakeElement('#text');node.textContent=String(text);return node}};
  try {
    let task={id:'8d53b146-af65-5756-afe1-d6c540570187',claimId:'2594b781-8b86-5f3d-a3a7-b843f1a2171a',clientId:null,title:'Synthetic task',status:'open',priority:'normal',assigneeMembershipId:null,dueAt:null,checklistRequired:false,version:1};
    const calls=[];const outcomes=new Map();let effects=0;
    const client={capabilities:async()=>['tasks.read','tasks.write','claims.read'],readTasks:async()=>({items:[task],nextCursor:null}),readTask:async()=>task,readTaskChecklist:async()=>[],updateTask:async(_claimId,_taskId,_version,fields,key)=>{calls.push({fields,key});if(outcomes.has(key))return outcomes.get(key);const result=task={...task,...fields,version:task.version+1};outcomes.set(key,result);effects++;if(calls.length===1)throw new Error('response lost after commit');return result}};
    const container=new FakeElement('main');const inbox=createStaffTaskInbox({client});await inbox.mount(container);
    descendants(container).find(node=>node.tagName==='BUTTON'&&node.textContent==='Ver tarea').listeners.click();await settleAndConfirmTaskReview();
    descendants(container).find(node=>node.tagName==='BUTTON'&&node.textContent==='Mover a En curso').listeners.click();await settleAndConfirmTaskReview();
    assert.equal(calls.length,1);assert.equal(effects,1);assert.match(visibleText(container),/Hay un cambio de tarea sin resolver/);
    const retry=descendants(container).find(node=>node.tagName==='BUTTON'&&(node.textContent==='Reintentar guardado'||node.textContent==='Reintentar con los mismos campos'));assert.ok(retry);
    const mutationButtons=descendants(container).filter(node=>node.tagName==='BUTTON'&&(/^(Mover a|Cancelar tarea|Completar tarea|Guardar cambios|Agregar paso|Crear tarea)/.test(node.textContent)));
    assert.ok(mutationButtons.length>0&&mutationButtons.every(node=>node.disabled));
    retry.listeners.click();await settleAndConfirmTaskReview(()=>calls.length===2&&/Tarea actualizada/.test(visibleText(container)));
    assert.equal(calls.length,2);assert.equal(calls[0].key,calls[1].key);assert.equal(effects,1);assert.match(visibleText(container),/Tarea actualizada/);assert.doesNotMatch(visibleText(container),/La respuesta de guardar los cambios/);
    inbox.dispose();
  } finally { if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument; }
});

test('staff can create and inspect an agency task without claims permission or claim navigation',async()=>{
  const previousDocument=globalThis.document,previousFormData=globalThis.FormData;
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const node=new FakeElement('#text');node.textContent=String(text);return node}};
  globalThis.FormData=class {constructor(form){this.form=form}get(name){return descendants(this.form).find(node=>node.name===name)?.value??''}has(name){return descendants(this.form).some(node=>node.name===name&&node.checked)}};
  try{
    const calls=[],task={id:'dd9aa500-9a28-516d-8d04-e2bc38277702',claimId:null,clientId:null,title:'Synthetic agency follow-up',status:'open',priority:'normal',assigneeMembershipId:'35d1645b-ea78-56cc-82ce-652a248fa5f7',dueAt:null,checklistRequired:false,version:1};let items=[];
    const client={capabilities:async()=>['tasks.read','tasks.write'],readTasks:async()=>({items,nextCursor:null}),list:async()=>{throw new Error('claims must not be requested')},readTaskAssignees:async claimId=>{calls.push(['assignees',claimId]);return {items:[{membershipId:'35d1645b-ea78-56cc-82ce-652a248fa5f7',role:'adjuster'}],nextCursor:null}},createTask:async(claimId,fields,key)=>{calls.push(['create',claimId,fields,key]);items=[task];return task},readTask:async()=>task,readTaskChecklist:async()=>[]};
    const container=new FakeElement('main'),inbox=createStaffTaskInbox({client,openCreate:true});await inbox.mount(container);
    let form=descendants(container).find(node=>node.className==='staff-task-create');assert.ok(form,'task-only role receives create form');assert.ok(calls.some(x=>x[0]==='assignees'&&x[1]===null));
    descendants(form).find(node=>node.name==='title').value=task.title;descendants(form).find(node=>node.name==='assigneeMembershipId').value='35d1645b-ea78-56cc-82ce-652a248fa5f7';form.listeners.submit({preventDefault(){}});await settleAndConfirmTaskReview(()=>calls.some(x=>x[0]==='create')&&descendants(container).some(n=>n.textContent==='Ver tarea'));
    assert.equal(calls.find(x=>x[0]==='create')?.[1],null);assert.ok(visibleText(container).includes('Tarea de agencia'));assert.ok(!descendants(container).some(node=>node.textContent==='Abrir claim'));
    descendants(container).find(node=>node.textContent==='Ver tarea').listeners.click();await settleAndConfirmTaskReview();await settleAndConfirmTaskReview();assert.ok(visibleText(container).includes('Tarea de agencia'));inbox.dispose();
  }finally{if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;if(previousFormData===undefined)delete globalThis.FormData;else globalThis.FormData=previousFormData;}
});

test('switching task scope discards late claim assignees and preserves the typed draft',async()=>{
  const previousDocument=globalThis.document,previousFormData=globalThis.FormData;
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const node=new FakeElement('#text');node.textContent=String(text);return node}};
  globalThis.FormData=class {constructor(form){this.form=form}get(name){return descendants(this.form).find(node=>node.name===name)?.value??''}has(name){return descendants(this.form).some(node=>node.name===name&&node.checked)}};
  try{
    const pending=deferred(),container=new FakeElement('main'),creates=[];
    const client={capabilities:async()=>['tasks.read','tasks.write','claims.read'],readTasks:async()=>({items:[],nextCursor:null}),createTask:async(...args)=>{creates.push(args);return {}},list:async()=>({items:[{id:'d3e86fad-f49e-57cc-9c55-38adaa429f89',claimNumber:'Synthetic claim',clientName:'Synthetic person',region:'FL'}],nextCursor:null}),readTaskAssignees:async id=>id?pending.promise:{items:[{membershipId:'ce9372aa-6034-5451-aab6-e250f144e8c2',role:'assistant'}],nextCursor:null}};
    const inbox=createStaffTaskInbox({client,openCreate:true});await inbox.mount(container);
    const form=descendants(container).find(node=>node.className==='staff-task-create');descendants(form).find(node=>node.name==='title').value='Keep synthetic draft';form.listeners.input();
    let select=descendants(container).find(node=>node.name==='claimId');select.value='d3e86fad-f49e-57cc-9c55-38adaa429f89';select.listeners.change();
    select=descendants(container).find(node=>node.name==='claimId');select.value='';select.listeners.change();await settleAndConfirmTaskReview();
    pending.resolve({items:[{membershipId:'60c6f9d8-2a9f-558e-8eff-53a97d88def0',role:'adjuster'}],nextCursor:null});await settleAndConfirmTaskReview();
    assert.equal(descendants(container).find(node=>node.name==='title').value,'Keep synthetic draft');
    assert.ok(descendants(container).some(node=>node.value==='ce9372aa-6034-5451-aab6-e250f144e8c2'));assert.ok(!descendants(container).some(node=>node.value==='60c6f9d8-2a9f-558e-8eff-53a97d88def0'));
    const submit=descendants(container).find(node=>node.textContent==='Crear tarea');assert.equal(submit.disabled,false);
    select=descendants(container).find(node=>node.name==='claimId');select.value='d3e86fad-f49e-57cc-9c55-38adaa429f89';select.listeners.change();await settleAndConfirmTaskReview(()=>descendants(container).some(node=>node.value==='60c6f9d8-2a9f-558e-8eff-53a97d88def0'));
    const linkedForm=descendants(container).find(node=>node.className==='staff-task-create');descendants(linkedForm).find(node=>node.name==='claimId').value='d3e86fad-f49e-57cc-9c55-38adaa429f89';descendants(linkedForm).find(node=>node.name==='assigneeMembershipId').value='60c6f9d8-2a9f-558e-8eff-53a97d88def0';linkedForm.listeners.submit({preventDefault(){}});await settleAndConfirmTaskReview(()=>creates.length===1||descendants(container).some(node=>node.textContent==='Confirmar cambio'&&!node.disabled));await settleAndConfirmTaskReview(()=>creates.length===1);
    assert.equal(creates[0]?.[0],'d3e86fad-f49e-57cc-9c55-38adaa429f89');assert.equal(creates[0]?.[1].title,'Keep synthetic draft');inbox.dispose();
  }finally{if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;if(previousFormData===undefined)delete globalThis.FormData;else globalThis.FormData=previousFormData;}
});

test('staff inbox identifies direct client tasks and preserves the parent while editing and loading assignees',async()=>{
  const previousDocument=globalThis.document;
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const node=new FakeElement('#text');node.textContent=String(text);return node}};
  try{
    let current={id:'08054a7c-2967-569a-9cf5-1689098567c0',claimId:null,clientId:'01e09e1d-e9eb-5c4f-9a03-39849e1268f7',title:'Synthetic client follow-up',status:'open',priority:'normal',assigneeMembershipId:'35d1645b-ea78-56cc-82ce-652a248fa5f7',dueAt:null,checklistRequired:false,version:1};
    const calls=[],scope={claimId:null,clientId:current.clientId},container=new FakeElement('main');
    const client={capabilities:async()=>['tasks.read','tasks.write','clients.read'],readTasks:async()=>({items:[current],nextCursor:null}),readTask:async()=>current,readTaskChecklist:async()=>[],readTaskAssignees:async parent=>{calls.push(['assignees',parent]);return {items:[{membershipId:'35d1645b-ea78-56cc-82ce-652a248fa5f7',role:'adjuster'}],nextCursor:null}},updateTask:async(parent,id,version,fields,key)=>{calls.push(['update',parent,id,version,fields,key]);current={...current,...fields,version:version+1};return current}};
    const inbox=createStaffTaskInbox({client});await inbox.mount(container);assert.match(visibleText(container),/Tarea de cliente/);assert.doesNotMatch(visibleText(container),/Tarea de agencia|Claim restringido/);
    descendants(container).find(node=>node.textContent==='Ver tarea').listeners.click();await settleAndConfirmTaskReview();assert.deepEqual(calls.find(item=>item[0]==='assignees')?.[1],scope);
    assert.match(visibleText(container),/Asociación de tarea:\s+Tarea de cliente/);assert.ok(!descendants(container).some(node=>node.textContent==='Abrir claim'));
    descendants(container).find(node=>node.textContent==='Mover a En curso').listeners.click();await settleAndConfirmTaskReview();await settleAndConfirmTaskReview();
    const update=calls.find(item=>item[0]==='update');assert.deepEqual(update?.[1],scope);assert.equal(update?.[2],current.id);assert.equal(update?.[4].status,'in_progress');assert.match(visibleText(container),/Tarea actualizada/);inbox.dispose();
  }finally{if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;}
});

test('staff task create selects a direct client without claims permission and submits its exact parent',async t=>{
  const previousDocument=globalThis.document,previousFormData=globalThis.FormData,originalDigest=globalThis.crypto.subtle.digest;let releaseDigest;
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const node=new FakeElement('#text');node.textContent=String(text);return node}};
  globalThis.FormData=class {constructor(form){this.form=form}get(name){return descendants(this.form).find(node=>node.name===name)?.value??''}has(name){return descendants(this.form).some(node=>node.name===name&&node.checked)}};
  try{
    const calls=[],creates=[],parentId='f34c23b1-096a-57d1-b4e5-eafec76da21f',scope={claimId:null,clientId:parentId};
    const client={capabilities:async()=>['tasks.read','tasks.write','clients.read'],readTasks:async()=>({items:[],nextCursor:null}),list:async()=>{throw new Error('Claims must not be requested')},readClients:async options=>{calls.push(['clients',options]);return {items:[{id:parentId,displayName:'Synthetic customer'}],nextCursor:null}},readTaskAssignees:async parent=>{calls.push(['assignees',parent]);return {items:[{membershipId:'35d1645b-ea78-56cc-82ce-652a248fa5f7',role:'assistant'}],nextCursor:null}},readTask:async()=>({id:'95555555-5555-4555-8555-555555555555',claimId:null,clientId:parentId,title:'Keep client task draft',assigneeMembershipId:creates[0][1].assigneeMembershipId,dueAt:null,priority:'normal',checklistRequired:false,status:'open',version:1}),createTask:async(...args)=>{creates.push(args);if(creates.length===1)throw new Error('Synthetic response lost after commit');return{id:'95555555-5555-4555-8555-555555555555',...args[0],...args[1],status:'open',version:1}}};
    const container=new FakeElement('main'),inbox=createStaffTaskInbox({client,openCreate:true});await inbox.mount(container);
    assert.ok(calls.some(item=>item[0]==='clients'));let select=descendants(container).find(node=>node.name==='claimId');assert.ok(descendants(select).some(node=>node.value===`client:${parentId}`));
    let form=descendants(container).find(node=>node.className==='staff-task-create');descendants(form).find(node=>node.name==='title').value='Keep client task draft';form.listeners.input();
    select.value=`client:${parentId}`;select.listeners.change();await settleAndConfirmTaskReview();assert.deepEqual(calls.at(-1),['assignees',scope]);
    form=descendants(container).find(node=>node.className==='staff-task-create');assert.equal(descendants(form).find(node=>node.name==='title').value,'Keep client task draft');
    descendants(form).find(node=>node.name==='claimId').value=`client:${parentId}`;descendants(form).find(node=>node.name==='assigneeMembershipId').value='35d1645b-ea78-56cc-82ce-652a248fa5f7';let enteredDigest;const digestEntered=new Promise(resolve=>enteredDigest=resolve),digestGate=new Promise(resolve=>releaseDigest=resolve);globalThis.crypto.subtle.digest=async function(...args){enteredDigest();await digestGate;return originalDigest.apply(this,args)};
    form.listeners.submit({preventDefault(){}});await digestEntered;await settleAndConfirmTaskReview();await settleAndConfirmTaskReview();assert.equal(creates.length,0,'event-loop ticks do not complete a held async digest');releaseDigest();globalThis.crypto.subtle.digest=originalDigest;
    await settleAndConfirmTaskReview(()=>creates.length===1&&descendants(container).some(node=>node.textContent==='Reintentar guardado'||node.textContent==='Reintentar con los mismos campos'));t.diagnostic('controlled digest: legacy tick waits observed zero dispatch; result-based wait observed the original Client parent and lost-ACK retry');
    assert.deepEqual(creates[0]?.[0],scope);assert.equal(creates[0]?.[1].title,'Keep client task draft');const retry=descendants(container).find(node=>(node.textContent==='Reintentar guardado'||node.textContent==='Reintentar con los mismos campos'));assert.ok(retry);assert.ok(descendants(container).filter(node=>node.name==='claimId'||node.name==='title').every(node=>node.disabled));retry.listeners.click();await settleAndConfirmTaskReview();await settleAndConfirmTaskReview(()=>creates.length===2&&/Tarea creada y asociada al cliente/.test(visibleText(container)));assert.equal(creates.length,2);assert.deepEqual(creates[1][0],scope);assert.equal(creates[1][2],creates[0][2]);assert.match(visibleText(container),/Tarea creada y asociada al cliente/);inbox.dispose();
  }finally{releaseDigest?.();globalThis.crypto.subtle.digest=originalDigest;if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;if(previousFormData===undefined)delete globalThis.FormData;else globalThis.FormData=previousFormData;}
});

test('staff task client selection rejects stale client assignees after returning to agency scope',async()=>{
  const previousDocument=globalThis.document;
  globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const node=new FakeElement('#text');node.textContent=String(text);return node}};
  try{
    const pending=deferred(),container=new FakeElement('main');
    const client={capabilities:async()=>['tasks.read','tasks.write','clients.read'],readTasks:async()=>({items:[],nextCursor:null}),readClients:async()=>({items:[{id:'3acacad1-7fc3-563b-b77e-566a5451e763',displayName:'Synthetic customer'}],nextCursor:null}),readTaskAssignees:async parent=>parent?pending.promise:{items:[{membershipId:'ce9372aa-6034-5451-aab6-e250f144e8c2',role:'assistant'}],nextCursor:null}};
    const inbox=createStaffTaskInbox({client,openCreate:true});await inbox.mount(container);
    let select=descendants(container).find(node=>node.name==='claimId');select.value='client:3acacad1-7fc3-563b-b77e-566a5451e763';select.listeners.change();
    select=descendants(container).find(node=>node.name==='claimId');select.value='';select.listeners.change();await settleAndConfirmTaskReview();
    pending.resolve({items:[{membershipId:'bdaca678-29bb-5c14-9135-d4eafea935d0',role:'adjuster'}],nextCursor:null});await settleAndConfirmTaskReview();
    assert.ok(descendants(container).some(node=>node.value==='ce9372aa-6034-5451-aab6-e250f144e8c2'));assert.ok(!descendants(container).some(node=>node.value==='bdaca678-29bb-5c14-9135-d4eafea935d0'));inbox.dispose();
  }finally{if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;}
});

test('staff task client search paginates and clears revoked client selection with its pending assignees',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const node=new FakeElement('#text');node.textContent=String(text);return node}};
  try{
    const pending=deferred(),container=new FakeElement('main'),reads=[];let revoked=false;
    const client={capabilities:async()=>['tasks.read','tasks.write','clients.read'],readTasks:async()=>({items:[],nextCursor:null}),readClients:async options=>{reads.push(options);if(revoked)throw Object.assign(new Error('Clients permission revoked'),{status:403});return options.cursor?{items:[{id:'8f069b04-a5a8-578f-bf23-c83a2d1744c0',displayName:'Synthetic B'}],nextCursor:null}:{items:[{id:'4cc549cf-0b28-5686-adc0-057a46715a3d',displayName:'Synthetic A'}],nextCursor:'page-two'}},readTaskAssignees:async parent=>parent?pending.promise:{items:[{membershipId:'ce9372aa-6034-5451-aab6-e250f144e8c2',role:'assistant'}],nextCursor:null}};
    const inbox=createStaffTaskInbox({client,openCreate:true});await inbox.mount(container);
    descendants(container).find(node=>node.textContent==='Cargar más clientes').listeners.click();await settleAndConfirmTaskReview();assert.equal(reads.at(-1).cursor,'page-two');assert.ok(descendants(container).some(node=>node.value==='client:4cc549cf-0b28-5686-adc0-057a46715a3d'));assert.ok(descendants(container).some(node=>node.value==='client:8f069b04-a5a8-578f-bf23-c83a2d1744c0'));
    let select=descendants(container).find(node=>node.name==='claimId');select.value='client:8f069b04-a5a8-578f-bf23-c83a2d1744c0';select.listeners.change();
    revoked=true;descendants(container).find(node=>node.name==='clientSearch').value='synthetic';descendants(container).find(node=>node.textContent==='Buscar clientes').listeners.click();await settleAndConfirmTaskReview();assert.equal(reads.at(-1).q,'synthetic');assert.equal(reads.at(-1).cursor,null);
    pending.resolve({items:[{membershipId:'bdaca678-29bb-5c14-9135-d4eafea935d0',role:'adjuster'}],nextCursor:null});await settleAndConfirmTaskReview();
    assert.ok(!descendants(container).some(node=>String(node.value).startsWith('client:')||node.value==='bdaca678-29bb-5c14-9135-d4eafea935d0'));assert.ok(!descendants(container).some(node=>node.value==='ce9372aa-6034-5451-aab6-e250f144e8c2'));assert.equal(descendants(container).find(node=>node.name==='claimId').disabled,false);assert.match(visibleText(container),/El cliente seleccionado ya no está disponible/);assert.match(visibleText(container),/Revisa la asociación de la tarea/);const agency=descendants(container).find(node=>node.name==='claimId');agency.value='';agency.listeners.change();await settleAndConfirmTaskReview();assert.ok(descendants(container).some(node=>node.value==='ce9372aa-6034-5451-aab6-e250f144e8c2'));inbox.dispose();
  }finally{if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;}
});

test('staff task pending client options are discarded after the authenticated context changes',async()=>{
  const previousDocument=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const node=new FakeElement('#text');node.textContent=String(text);return node}};
  try{
    let context={session:'first'},caps=0;const pending=deferred(),oldContainer=new FakeElement('main'),newContainer=new FakeElement('main');
    const client={capabilities:async()=>++caps===1?['tasks.read','tasks.write','clients.read']:[],readTasks:async()=>({items:[],nextCursor:null}),readClients:()=>pending.promise,readTaskAssignees:async()=>({items:[],nextCursor:null})};
    const inbox=createStaffTaskInbox({client,getContext:()=>context,openCreate:true}),mounting=inbox.mount(oldContainer);await settleAndConfirmTaskReview();
    context={session:'second'};await inbox.mount(newContainer);pending.resolve({items:[{id:'dc1ed4af-055d-56c1-bc4f-a81e5f08b908',displayName:'Previous session customer'}],nextCursor:null});await mounting;
    assert.doesNotMatch(visibleText(oldContainer),/Previous session customer/);assert.doesNotMatch(visibleText(newContainer),/Previous session customer/);assert.match(visibleText(newContainer),/no tiene permiso/);inbox.dispose();
  }finally{if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;}
});

test('staff task edit preserves the due instant in New York across winter and summer offsets',async()=>{
  const previousDocument=globalThis.document,previousFormData=globalThis.FormData,previousTimezone=process.env.TZ;
  process.env.TZ='America/New_York';globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const node=new FakeElement('#text');node.textContent=String(text);return node}};
  globalThis.FormData=class {constructor(form){this.form=form}get(name){return descendants(this.form).find(node=>node.name===name)?.value??''}};
  try{
    for(const dueAt of ['2026-11-15T14:30:00.000Z','2026-07-15T13:30:00.000Z']){
      let task={id:'cb731304-02f1-5871-9c3a-446d0fe3a83d',claimId:null,clientId:'b1bad697-7d76-5dc5-8a88-21b1dedd7efb',title:'Synthetic task timezone',status:'open',priority:'normal',assigneeMembershipId:'35d1645b-ea78-56cc-82ce-652a248fa5f7',dueAt,checklistRequired:false,version:1};const updates=[],container=new FakeElement('main');
      const client={capabilities:async()=>['tasks.read','tasks.write','clients.read'],readTasks:async()=>({items:[task],nextCursor:null}),readTask:async()=>task,readTaskChecklist:async()=>[],readTaskAssignees:async()=>({items:[],nextCursor:null}),updateTask:async(parent,id,version,fields)=>{updates.push(fields);task={...task,...fields,version:version+1};return task}};
      const inbox=createStaffTaskInbox({client});await inbox.mount(container);descendants(container).find(node=>node.textContent==='Ver tarea').listeners.click();await settleAndConfirmTaskReview();
      const form=descendants(container).find(node=>node.className==='staff-task-edit'),due=descendants(form).find(node=>node.name==='dueAt');assert.equal(due.value,`${dueAt.slice(0,10)}T09:30`);
      descendants(form).find(node=>node.name==='priority').value='high';form.listeners.submit({preventDefault(){}});await settleAndConfirmTaskReview();await settleAndConfirmTaskReview();assert.equal(updates[0]?.dueAt,dueAt);assert.equal(updates[0]?.priority,'high');inbox.dispose();
    }
  }finally{if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;if(previousFormData===undefined)delete globalThis.FormData;else globalThis.FormData=previousFormData;if(previousTimezone===undefined)delete process.env.TZ;else process.env.TZ=previousTimezone;}
});

async function withReopenInbox(options,run){
  const old=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>{const n=new FakeElement('#text');n.textContent=String(text);return n}};
  const container=new FakeElement('main');const inbox=createStaffTaskInbox(options);
  try{await inbox.mount(container);await run({inbox,container,find:text=>descendants(container).find(n=>n.tagName==='BUTTON'&&(n.textContent===text||text==='Reintentar guardado'&&n.textContent==='Reintentar con los mismos campos')),tick:settleAndConfirmTaskReview});}
  finally{inbox.dispose();if(old===undefined)delete globalThis.document;else globalThis.document=old;}
}
const commandAuth=session=>({mode:'workspace-unavailable',selectedAgency:{agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'71111111-1111-4111-8111-111111111111',role:'adjuster'},session});
const completedReopenFixture=()=>({id:'19cb6350-124e-51b1-a137-183b13914f67',claimId:null,clientId:'2c034bfa-3d89-5416-9ba1-aaf014daf5b5',title:'Synthetic completed task',status:'done',priority:'normal',assigneeMembershipId:null,dueAt:null,checklistRequired:false,version:2});
const reopenInboxClient=(getTask,caps=['tasks.read','tasks.write','tasks.reopen'])=>({capabilities:async()=>caps,readTasks:async()=>({items:[getTask()],nextCursor:null}),readTask:async()=>getTask(),readTaskChecklist:async()=>[]});

test('staff reopening requires separate permission and done status and explicit reason confirmation',async()=>{
  for(const [status,caps]of [['done',['tasks.read','tasks.write']],['cancelled',['tasks.read','tasks.write','tasks.reopen']],['done',['tasks.read','tasks.reopen']]]){
    const task={...completedReopenFixture(),status};await withReopenInbox({client:reopenInboxClient(()=>task,caps)},async({find,tick})=>{find('Ver tarea').listeners.click();await tick();assert.equal(find('Reabrir tarea'),undefined);});
  }
  let task=completedReopenFixture(),calls=0;
  const client={...reopenInboxClient(()=>task),reopenTask:async()=>{calls++;task={...task,status:'open',version:3};return task}};
  await withReopenInbox({client},async({container,find,tick})=>{
    find('Ver tarea').listeners.click();await tick();find('Reabrir tarea').listeners.click();let form=descendants(container).find(n=>n.className==='staff-task-reopen'),reason=descendants(form).find(n=>n.name==='reason'),confirm=descendants(form).find(n=>n.name==='confirmReopen');
    assert.equal(reason.required,true);assert.equal(reason.maxLength,500);assert.equal(confirm.required,true);assert.equal(calls,0);
    reason.value='  ';confirm.checked=true;form.listeners.submit({preventDefault(){}});await tick();assert.equal(calls,0);assert.match(reason.validationMessage,/motivo/);
    reason.value='Synthetic explanation';confirm.checked=false;form.listeners.input();form.listeners.submit({preventDefault(){}});await tick();assert.equal(calls,0);
    find('Cancelar reapertura').listeners.click();find('Reabrir tarea').listeners.click();form=descendants(container).find(n=>n.className==='staff-task-reopen');assert.equal(descendants(form).find(n=>n.name==='reason').value,'');
    reason=descendants(form).find(n=>n.name==='reason');reason.value='Synthetic confirmed';confirm=descendants(form).find(n=>n.name==='confirmReopen');confirm.checked=true;form.listeners.input();form.listeners.submit({preventDefault(){}});await tick();await tick();assert.equal(calls,1);assert.match(visibleText(container),/Reapertura confirmada/);assert.equal(descendants(container).some(n=>n.name==='reason'),false);
  });
});

test('staff reopen lost response locks reason and retries the identical captured operation once',async()=>{
  let task=completedReopenFixture(),effects=0;const calls=[],results=new Map();
  const client={...reopenInboxClient(()=>task),reopenTask:async(...args)=>{calls.push(args);const key=args[4];if(results.has(key))return results.get(key);task={...task,status:'open',version:3};results.set(key,task);effects++;throw new Error('Synthetic response lost after commit');}};
  await withReopenInbox({client},async({container,find,tick})=>{
    find('Ver tarea').listeners.click();await tick();find('Reabrir tarea').listeners.click();let form=descendants(container).find(n=>n.className==='staff-task-reopen');descendants(form).find(n=>n.name==='reason').value='  Synthetic captured reason  ';descendants(form).find(n=>n.name==='confirmReopen').checked=true;form.listeners.input();form.listeners.submit({preventDefault(){}});await tick();
    assert.equal(effects,1);assert.equal(calls.length,1);assert.deepEqual(calls[0].slice(0,4),[{claimId:null,clientId:'2c034bfa-3d89-5416-9ba1-aaf014daf5b5'},task.id,2,'  Synthetic captured reason  ']);
    assert.ok(descendants(container).filter(n=>n.name==='reason'||n.name==='confirmReopen').every(n=>n.disabled));assert.equal(find('Cancelar reapertura').disabled,true);assert.equal(find('Confirmar reapertura').disabled,true);
    find('Reintentar guardado').listeners.click();const retryDeadline=Date.now()+2000;while(calls.length<2||find('Reintentar guardado')!==undefined){assert.ok(Date.now()<retryDeadline,'reviewed retry must settle within the bounded fixture deadline');await tick();}assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(effects,1);assert.equal(find('Reintentar guardado'),undefined);assert.equal(descendants(container).some(n=>n.name==='reason'),false);
  });
});

test('staff reopen clears reason and retry on revocation or session change and discards late success',async()=>{
  for(const changed of [false,true]){
    const task=completedReopenFixture(),pending=deferred();let context=commandAuth(1),calls=0;
    const client={...reopenInboxClient(()=>task),reopenTask:async()=>{calls++;return pending.promise}};
    await withReopenInbox({client,getContext:()=>context},async({inbox,container,find,tick})=>{
      find('Ver tarea').listeners.click();await tick();find('Reabrir tarea').listeners.click();const form=descendants(container).find(n=>n.className==='staff-task-reopen');descendants(form).find(n=>n.name==='reason').value='Synthetic private draft';descendants(form).find(n=>n.name==='confirmReopen').checked=true;form.listeners.input();form.listeners.submit({preventDefault(){}});await tick();
      if(changed){context=commandAuth(2);client.capabilities=async()=>[];await inbox.mount(container);pending.resolve({...task,status:'open',version:3});}
      else pending.resolve(Promise.reject(Object.assign(new Error('Synthetic permission revoked'),{status:403})));
      await tick();await tick();assert.equal(calls,1);assert.equal(find('Reintentar guardado'),undefined);assert.equal(descendants(container).some(n=>n.name==='reason'),false);assert.doesNotMatch(visibleText(container),/Reapertura confirmada/);if(!changed){assert.doesNotMatch(visibleText(container),/Synthetic completed task/);assert.ok(find('Volver a verificar permisos'));}
    });
  }
});

test('terminal staff task checklist stays locked until explicit reopening succeeds',async()=>{
  let task=completedReopenFixture();const step={id:'70be589f-d2d4-555e-803b-a2782a9d8368',taskId:task.id,completedAt:'2026-11-12T12:00:00Z',createdAt:'2026-11-12T12:00:00Z',updatedAt:'2026-11-12T12:00:00Z',sortOrder:0,title:'Synthetic required completed step',isRequired:true,isCompleted:true,status:'active',version:2};
  const client={...reopenInboxClient(()=>task),readTaskChecklist:async()=>[step],reopenTask:async()=>task={...task,status:'open',version:3}};
  await withReopenInbox({client},async({container,find,tick})=>{
    find('Ver tarea').listeners.click();await tick();const checkbox=()=>descendants(container).find(n=>n.attributes['aria-label']==='Desmarcar: '+step.title);
    assert.equal(checkbox().disabled,true);assert.equal(find('Archivar paso').disabled,true);assert.equal(find('Agregar paso'),undefined);
    find('Reabrir tarea').listeners.click();const form=descendants(container).find(n=>n.className==='staff-task-reopen');descendants(form).find(n=>n.name==='reason').value='Synthetic reopen before editing';descendants(form).find(n=>n.name==='confirmReopen').checked=true;form.listeners.input();form.listeners.submit({preventDefault(){}});await tick();await tick();
    assert.equal(checkbox().disabled,false);assert.equal(find('Archivar paso').disabled,false);assert.ok(find('Agregar paso'));
  });
});

test('confirmed reopening followed by failed refresh keeps success separate from ambiguous retry',async()=>{
  let task=completedReopenFixture(),saved=false,calls=0;const client={...reopenInboxClient(()=>task),readTasks:async()=>{if(saved)throw new Error('Synthetic refresh unavailable');return{items:[task],nextCursor:null}},readTask:async()=>{if(saved)throw new Error('Synthetic refresh unavailable');return task},reopenTask:async()=>{calls++;saved=true;return task={...task,status:'open',version:3}}};
  await withReopenInbox({client},async({container,find,tick})=>{
    find('Ver tarea').listeners.click();await tick();find('Reabrir tarea').listeners.click();const form=descendants(container).find(n=>n.className==='staff-task-reopen');descendants(form).find(n=>n.name==='reason').value='Synthetic committed action';descendants(form).find(n=>n.name==='confirmReopen').checked=true;form.listeners.input();form.listeners.submit({preventDefault(){}});await tick();await tick();
    assert.equal(calls,1);assert.match(visibleText(container),/Reapertura confirmada/);assert.match(visibleText(container),/Synthetic refresh unavailable/);assert.equal(find('Reintentar guardado'),undefined);assert.equal(descendants(container).some(n=>n.name==='reason'),false);
  });
});

test('a concurrent denied task read cannot revive a reopen retry or late success',async()=>{
  for(const success of [false,true]){
    const task=completedReopenFixture(),pending=deferred();let revoked=false,reads=0;
    const client={...reopenInboxClient(()=>task),readTasks:async()=>{reads++;if(revoked)throw Object.assign(new Error('Synthetic read revoked'),{status:403});return{items:[task],nextCursor:null}},reopenTask:()=>pending.promise};
    await withReopenInbox({client},async({inbox,container,find,tick})=>{
      find('Ver tarea').listeners.click();await tick();find('Reabrir tarea').listeners.click();const form=descendants(container).find(n=>n.className==='staff-task-reopen');descendants(form).find(n=>n.name==='reason').value='Synthetic pending reason';descendants(form).find(n=>n.name==='confirmReopen').checked=true;form.listeners.input();form.listeners.submit({preventDefault(){}});await tick();revoked=true;await inbox.refresh();
      pending.resolve(success?{...task,status:'open',version:3}:Promise.reject(new Error('Synthetic response lost')));await tick();await tick();
      assert.equal(find('Reintentar guardado'),undefined);assert.doesNotMatch(visibleText(container),/Synthetic completed task|Reapertura confirmada/);assert.equal(descendants(container).some(n=>n.name==='reason'),false);assert.equal(reads,2,'late result does not issue another unauthorized refresh');
    });
  }
});

async function withTaskDenialDom(run) {
  const prior=globalThis.document;globalThis.document={createElement:tag=>new FakeElement(tag),createTextNode:text=>Object.assign(new FakeElement('#text'),{textContent:String(text)})};
  try{await run()}finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior}
}
const denialTask={id:'34ccafe7-1d41-5aa9-9673-4346b9bdc8aa',claimId:null,clientId:null,title:'Secret synthetic Task',status:'open',priority:'normal',assigneeMembershipId:'2080fb73-f180-5334-880d-be09a2bd53e0',dueAt:null,checklistRequired:false,version:3};
const denialStep={id:'a79eb169-d71f-510b-b37c-717b738f2f92',taskId:denialTask.id,title:'Secret synthetic step',status:'active',isCompleted:false,isRequired:true,version:1,sortOrder:0,completedAt:null,createdAt:'2026-11-12T12:00:00Z',updatedAt:'2026-11-12T12:00:00Z'};
const settleTaskDenial=settleAndConfirmTaskReview;
const taskButton=(container,text)=>{const node=descendants(container).find(n=>n.tagName==='BUTTON'&&(n.textContent===text||text==='Reintentar guardado'&&n.textContent==='Reintentar con los mismos campos'));assert.ok(node,`missing ${text}`);return node};
const denialClient=overrides=>({capabilities:async()=>['tasks.read','tasks.write'],readTasks:async()=>({items:[denialTask],nextCursor:null}),readTask:async()=>denialTask,readTaskChecklist:async()=>[denialStep],readTaskAssignees:async()=>({items:[],nextCursor:null}),...overrides});

test('inbox checklist mutation 404 removes private row and detail before authorized collection refresh completes',async()=>withTaskDenialDom(async()=>{
 const held=deferred(),container=new FakeElement('main');let lists=0,writes=0;const allowed={...denialTask,id:'0ac1ab86-849b-5d37-bf77-650b314b5b35',title:'Other authorized Task',assigneeMembershipId:'71111111-1111-4111-8111-111111111114'},client=denialClient({readTasks:async()=>++lists===1?{items:[denialTask,allowed],nextCursor:null}:held.promise,updateTaskChecklistItem:async()=>{writes++;throw Object.assign(new Error('No scope'),{status:404})}}),inbox=createStaffTaskInbox({client});
 await inbox.mount(container);taskButton(container,'Ver tarea').listeners.click();await settleTaskDenial();const check=descendants(container).find(n=>n.attributes['aria-label']==='Completar: Secret synthetic step');assert.ok(check);check.checked=true;check.listeners.change();await settleTaskDenial();assert.doesNotMatch(visibleText(container),/Secret synthetic|2080fb73-f180-5334-880d-be09a2bd53e0/);assert.match(visibleText(container),/Other authorized Task/);assert.equal(writes,1);assert.equal(lists,2);
 held.resolve({items:[allowed],nextCursor:null});await settleTaskDenial();assert.doesNotMatch(visibleText(container),/Secret synthetic/);inbox.dispose();
}));
test('inbox Task writes denied by 401 or 403 clear all rows and require permission recheck without write retry',async()=>withTaskDenialDom(async()=>{
 for(const status of [401,403]){const container=new FakeElement('main');let auth=0,writes=0,lists=0;const client=denialClient({readTasks:async()=>{lists++;return{items:[denialTask],nextCursor:null}},updateTask:async()=>{writes++;throw Object.assign(new Error('Synthetic denied'),{status})}}),inbox=createStaffTaskInbox({client,onAuthError:()=>auth++});await inbox.mount(container);taskButton(container,'Ver tarea').listeners.click();await settleTaskDenial();taskButton(container,'Mover a Bloqueada').listeners.click();await settleTaskDenial();assert.doesNotMatch(visibleText(container),/Secret synthetic|2080fb73-f180-5334-880d-be09a2bd53e0/);assert.ok(taskButton(container,'Volver a verificar permisos'));assert.equal(writes,1);assert.equal(lists,1);assert.equal(auth,status===401?1:0);inbox.dispose()}
}));
test('inbox checklist404 redacts the missing Task while creation parent404 preserves independent reads and requires review',async()=>withTaskDenialDom(async()=>{
 {const container=new FakeElement('main');let checks=0,lists=0;const client=denialClient({readTasks:async()=>({items:++lists===1?[denialTask]:[],nextCursor:null}),readTaskChecklist:async()=>{if(++checks===1)return[denialStep];throw Object.assign(new Error('Not found'),{status:404})}}),inbox=createStaffTaskInbox({client});await inbox.mount(container);taskButton(container,'Ver tarea').listeners.click();await settleTaskDenial();taskButton(container,'Ver pasos archivados').listeners.click();await settleTaskDenial();assert.doesNotMatch(visibleText(container),/Secret synthetic|2080fb73-f180-5334-880d-be09a2bd53e0/);assert.equal(lists,2);inbox.dispose()}
 {const container=new FakeElement('main'),client=denialClient({readTaskAssignees:async()=>{throw Object.assign(new Error('No parent scope'),{status:404})}}),inbox=createStaffTaskInbox({client});await inbox.mount(container);taskButton(container,'Nueva tarea').listeners.click();await settleTaskDenial();assert.match(visibleText(container),/Secret synthetic Task/);assert.match(visibleText(container),/Revisa la asociación de la tarea/);assert.ok(!descendants(container).some(node=>node.textContent==='Volver a verificar permisos'));inbox.dispose()}
}));
test('confirmed inbox write followed by denied refresh hides data and cannot become a retryable mutation',async()=>withTaskDenialDom(async()=>{
 const container=new FakeElement('main');let writes=0,lists=0;const client=denialClient({updateTask:async()=>{writes++;return{...denialTask,status:'blocked',version:4}},readTasks:async()=>{if(++lists===1)return{items:[denialTask],nextCursor:null};throw Object.assign(new Error('Read revoked after commit'),{status:403})}}),inbox=createStaffTaskInbox({client});await inbox.mount(container);taskButton(container,'Ver tarea').listeners.click();await settleTaskDenial();taskButton(container,'Mover a Bloqueada').listeners.click();await settleTaskDenial();assert.doesNotMatch(visibleText(container),/Secret synthetic|2080fb73-f180-5334-880d-be09a2bd53e0|Reintentar.*guardar/);assert.ok(taskButton(container,'Volver a verificar permisos'));assert.equal(writes,1);assert.equal(lists,2);inbox.dispose();
}));
test('an old successful inbox list cannot revive private data after a concurrent checklist denial',async()=>withTaskDenialDom(async()=>{
 const held=deferred(),container=new FakeElement('main');let lists=0;const client=denialClient({readTasks:async()=>++lists===1?{items:[denialTask],nextCursor:null}:held.promise,updateTaskChecklistItem:async()=>{throw Object.assign(new Error('Denied'),{status:403})}}),inbox=createStaffTaskInbox({client});await inbox.mount(container);taskButton(container,'Ver tarea').listeners.click();await settleTaskDenial();const old=inbox.refresh();const check=descendants(container).find(n=>n.attributes['aria-label']==='Completar: Secret synthetic step');assert.ok(check);check.listeners.change();await settleTaskDenial();held.resolve({items:[denialTask],nextCursor:'stale'});await old;assert.doesNotMatch(visibleText(container),/Secret synthetic|2080fb73-f180-5334-880d-be09a2bd53e0/);assert.ok(taskButton(container,'Volver a verificar permisos'));inbox.dispose();
}));
test('a late inbox denial cannot discard a new agency projection after the user remounts in a new context',async()=>withTaskDenialDom(async()=>{
 const contextA=commandAuth('A'),contextB=commandAuth('B');contextB.selectedAgency.agencyId='22222222-2222-4222-8222-222222222222';let context=contextA,reject;const pending=new Promise((_,no)=>{reject=no}),client=denialClient({readTasks:async()=>({items:context===contextA?[denialTask]:[{...denialTask,id:'4e94521d-3ca2-53ae-84bc-0b571356e29d',title:'New agency authorized Task'}],nextCursor:null}),updateTask:()=>pending}),inbox=createStaffTaskInbox({client,getContext:()=>context}),oldContainer=new FakeElement('main'),newContainer=new FakeElement('main');
 await inbox.mount(oldContainer);taskButton(oldContainer,'Ver tarea').listeners.click();await settleTaskDenial();taskButton(oldContainer,'Mover a Bloqueada').listeners.click();await settleTaskDenial();context=contextB;await inbox.mount(newContainer);assert.match(visibleText(newContainer),/New agency authorized Task/);reject(Object.assign(new Error('Old scope denied'),{status:404}));await settleTaskDenial();assert.match(visibleText(newContainer),/New agency authorized Task/);assert.doesNotMatch(visibleText(newContainer),/Secret synthetic|Old scope denied/);inbox.dispose();
}));

function createStaffTaskInbox(options){const raw=options.client;if(!raw.readTaskChecklistPage){const records=new Map(),readTask=async id=>{const task=await raw.readTask(id);records.set(id,task);return task};options={...options,client:{...raw,readTask,async readTaskChecklistPage(id,{status='active'}={}){const items=await raw.readTaskChecklist(id,{status}),task=records.get(id)||await readTask(id);return{taskId:id,status,taskVersion:task.version,items,nextCursor:null}}}};}return commandInboxFixture(options)}

test('staff Inbox renders archived rows and loads later checklist pages with captured cursor',async()=>withTaskDenialDom(async()=>{let pages=0;const rows=Array.from({length:101},(_,i)=>({...denialStep,id:`aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12,'0')}`,taskId:denialTask.id,title:`Synthetic archive ${i}`,status:'archived'})),client=denialClient({capabilities:async()=>['tasks.read'],readTaskChecklist:async()=>[],readTaskChecklistPage:async(id,{status,cursor})=>{if(status==='active')return{taskId:id,status,taskVersion:denialTask.version,items:[],nextCursor:null};pages++;return{taskId:id,status,taskVersion:denialTask.version,items:cursor?rows.slice(100):rows.slice(0,100),nextCursor:cursor?null:'next'}}}),container=new FakeElement('main'),inbox=createStaffTaskInbox({client});await inbox.mount(container);taskButton(container,'Ver tarea').listeners.click();await settleTaskDenial();taskButton(container,'Ver pasos archivados').listeners.click();await settleTaskDenial();assert.match(visibleText(container),/Synthetic archive 0/);const more=taskButton(container,'Cargar más pasos');more.listeners.click();more.listeners.click();await settleTaskDenial();assert.equal(pages,2);assert.match(visibleText(container),/Synthetic archive 100/);assert.ok(!descendants(container).filter(node=>node.tagName==='BUTTON').some(button=>button.textContent==='Cargar más pasos'));inbox.dispose()}));

async function withInboxChecklistSdk(options,run){return withTaskDenialDom(async()=>{
 const priorFormData=globalThis.FormData;globalThis.FormData=class{constructor(form){this.form=form}get(name){return descendants(this.form).find(node=>node.name===name)?.value??null}};
 let task={...denialTask,id:'91111111-1111-4111-8111-111111111111',assigneeMembershipId:'71111111-1111-4111-8111-111111111111',version:1},rows=[],blocked=false;const requests=[],seen=new Map(),payloads=[];let effects=0,posts=0,patches=0;
 const {createStaffClaimsWorkspace}=await import('./staff-claims-workspace.js');const sdk=createStaffClaimsWorkspace({agencyId:'11111111-1111-4111-8111-111111111111',fetchImpl:async(url,init)=>{const method=init.method||'GET';requests.push({url,method,key:init.headers?.['idempotency-key'],body:init.body?JSON.parse(init.body):undefined,credentials:init.credentials,ifMatch:init.headers?.['if-match']});
  if(method==='POST'){posts++;assert.equal(url,`/v1/tasks/${task.id}/checklist-items`);const fields=JSON.parse(init.body),key=init.headers['idempotency-key'];assert.deepEqual(Object.keys(fields).sort(),['isRequired','title']);if(options.reject422)return{ok:false,status:422,json:async()=>({detail:'Synthetic active checklist limit'})};
   if(!seen.has(key)){const item={id:'92222222-2222-4222-8222-222222222222',taskId:task.id,title:fields.title,isRequired:fields.isRequired,isCompleted:false,completedAt:null,sortOrder:10000,status:'active',version:1,createdAt:'2026-11-12T12:00:00.000Z',updatedAt:'2026-11-12T12:00:00.000Z'};seen.set(key,item);rows.push(item);task={...task,version:task.version+1};effects++;if(options.failReadsAfterWrite)blocked=true}
   if(options.lost&&posts===1)throw Object.assign(Error('Synthetic response lost after commit'),{status:503});const item=seen.get(key);return{ok:true,status:201,json:async()=>options.invalidFirst&&posts===1?{...item,taskId:'93333333-3333-4333-8333-333333333333'}:item};
  }
  if(method==='PATCH'){patches++;const fields=JSON.parse(init.body),key=init.headers['idempotency-key'];assert.equal(url,`/v1/tasks/${task.id}/checklist-items/${rows[0].id}`);if(!seen.has(key)){assert.equal(init.headers['if-match'],`"${rows[0].version}"`);rows[0]={...rows[0],...fields,version:rows[0].version+1,...fields.isCompleted===true?{completedAt:'2026-11-12T12:01:00.000Z'}:{}};task={...task,version:task.version+1};seen.set(key,rows[0]);effects++}if(options.patchLost&&patches===1)throw Object.assign(Error('Synthetic PATCH response lost'),{status:503});return{ok:true,status:200,json:async()=>seen.get(key)}}
  if(url.includes('/checklist-items/')){const id=url.split('/').at(-1),item=rows.find(item=>item.id===id);return{ok:true,status:200,json:async()=>({item,taskVersion:task.version})}}
  assert.ok(url.includes(`/v1/tasks/${task.id}/checklist?`));const status=new URL(url,'http://synthetic.local').searchParams.get('status');return{ok:true,status:200,json:async()=>({taskId:task.id,status,taskVersion:task.version,items:rows.filter(item=>item.status===status),nextCursor:null})};
 }});
 const client={capabilities:async()=>['tasks.read','tasks.write'],readTasks:async()=>{if(blocked)throw Object.assign(Error('Synthetic list read500 after confirmation'),{status:500});return{items:[task],nextCursor:null}},readTask:async()=>{if(blocked)throw Object.assign(Error('Synthetic Task read500 after confirmation'),{status:500});return task},readTaskAssignees:async()=>({items:[],nextCursor:null}),readTaskChecklist:(...args)=>sdk.readTaskChecklist(...args),readTaskChecklistPage:(...args)=>sdk.readTaskChecklistPage(...args),readTaskChecklistItem:(...args)=>sdk.readTaskChecklistItem(...args),createTaskChecklistItem:(id,fields,key)=>{assert.ok(Object.isFrozen(fields));payloads.push(fields);return sdk.createTaskChecklistItem(id,fields,key)},updateTaskChecklistItem:(id,itemId,version,fields,key)=>{assert.ok(Object.isFrozen(fields));return sdk.updateTaskChecklistItem(id,itemId,version,fields,key)}};
 const container=new FakeElement('main'),inbox=createStaffTaskInbox({client});
 try{await inbox.mount(container);taskButton(container,'Ver tarea').listeners.click();await settleTaskDenial();await run({inbox,container,requests,payloads,get effects(){return effects},get task(){return task},get rows(){return rows},resumeReads(){blocked=false},async add(title='Synthetic SDK Inbox step',required=true){const form=descendants(container).find(node=>node.className==='staff-task-add-checklist');assert.ok(form);descendants(form).find(node=>node.name==='title').value=title;descendants(form).find(node=>node.name==='isRequired').checked=required;form.listeners.submit({preventDefault(){}});await settleTaskDenial(()=>requests.some(r=>r.method==='POST')&&!descendants(container).some(n=>['Agregando…','Reintentando…'].includes(n.textContent)))}})}finally{inbox.dispose();if(priorFormData===undefined)delete globalThis.FormData;else globalThis.FormData=priorFormData}
 })}
for(const required of [true,false])test(`Inbox actual Checklist form uses real SDK minimal payload with isRequired=${required} and refreshes new parent version`,async()=>withInboxChecklistSdk({},async h=>{await h.add('Synthetic SDK Inbox step',required);const posts=h.requests.filter(row=>row.method==='POST');assert.equal(posts.length,1);assert.deepEqual(posts[0].body,{title:'Synthetic SDK Inbox step',isRequired:required});assert.equal(posts[0].credentials,'same-origin');assert.equal(h.effects,1);assert.equal(h.task.version,2);assert.equal(h.rows[0].sortOrder,10000);assert.match(visibleText(h.container),/Paso agregado al checklist|Synthetic SDK Inbox step/);assert.doesNotMatch(visibleText(h.container),/La tarea cambió|Checklist item fields are invalid|Releer tarea/);assert.equal(descendants(h.container).some(n=>n.textContent==='Reintentar guardado'),false)}));
test('Inbox Checklist lost-response retry uses the same frozen minimal payload and key for a single effect',async()=>withInboxChecklistSdk({lost:true},async h=>{await h.add('Synthetic stable retry',true);assert.equal(h.effects,1);assert.ok(taskButton(h.container,'Reintentar guardado'));taskButton(h.container,'Reintentar guardado').listeners.click();await settleTaskDenial(()=>h.requests.filter(r=>r.method==='POST').length===2&&!descendants(h.container).some(n=>['Agregando…','Reintentando…'].includes(n.textContent)));const posts=h.requests.filter(row=>row.method==='POST');assert.equal(posts.length,2);assert.equal(posts[0].key,posts[1].key);assert.deepEqual(posts[0].body,posts[1].body);assert.equal(h.payloads[0],h.payloads[1]);assert.equal(h.effects,1);assert.match(visibleText(h.container),/Synthetic stable retry/);assert.equal(descendants(h.container).some(n=>n.textContent==='Reintentar guardado'),false)}));
test('Inbox Checklist 422 is a rejection and produces no success, retryable intent or synthetic effect',async()=>withInboxChecklistSdk({reject422:true},async h=>{await h.add();assert.equal(h.effects,0);assert.equal(h.requests.filter(row=>row.method==='POST').length,1);assert.match(visibleText(h.container),/HTTP 422/);assert.doesNotMatch(visibleText(h.container),/Paso agregado al checklist/);assert.equal(descendants(h.container).some(n=>n.textContent==='Reintentar guardado'),false)}));
test('Inbox Checklist wrong-parent DTO is rejected by real SDK and retry does not duplicate its ambiguous effect',async()=>withInboxChecklistSdk({invalidFirst:true},async h=>{await h.add();assert.equal(h.effects,1);assert.doesNotMatch(visibleText(h.container),/Paso agregado al checklist/);taskButton(h.container,'Reintentar guardado').listeners.click();await settleTaskDenial(()=>h.requests.filter(r=>r.method==='POST').length===2&&!descendants(h.container).some(n=>['Agregando…','Reintentando…'].includes(n.textContent)));const posts=h.requests.filter(row=>row.method==='POST');assert.equal(posts.length,2);assert.equal(posts[0].key,posts[1].key);assert.equal(h.effects,1);assert.match(visibleText(h.container),/Synthetic SDK Inbox step/)}));
test('Inbox Checklist confirmed creation followed by read500 recovers with GET and never repeats POST',async()=>withInboxChecklistSdk({failReadsAfterWrite:true},async h=>{await h.add();assert.equal(h.effects,1);assert.match(visibleText(h.container),/Paso agregado al checklist/);assert.match(visibleText(h.container),/Synthetic Task read500 after confirmation/);assert.equal(descendants(h.container).some(n=>n.textContent==='Reintentar guardado'),false);h.resumeReads();taskButton(h.container,'Actualizar lecturas de tareas').listeners.click();await settleTaskDenial();assert.match(visibleText(h.container),/Synthetic SDK Inbox step/);assert.equal(h.requests.filter(row=>row.method==='POST').length,1);assert.equal(h.effects,1)}));
test('Inbox Checklist complete archive and restore use real SDK and refresh current Task version after each mutation',async()=>withInboxChecklistSdk({},async h=>{await h.add();let check=descendants(h.container).find(n=>n.attributes['aria-label']==='Completar: Synthetic SDK Inbox step');assert.ok(check);check.checked=true;check.listeners.change();await settleTaskDenial();assert.equal(h.task.version,3);assert.equal(h.rows[0].version,2);assert.equal(h.rows[0].isCompleted,true);assert.doesNotMatch(visibleText(h.container),/La tarea cambió|Releer tarea/);taskButton(h.container,'Archivar paso').listeners.click();await settleTaskDenial();assert.equal(h.task.version,4);assert.equal(h.rows[0].status,'archived');taskButton(h.container,'Ver pasos archivados').listeners.click();await settleTaskDenial();assert.match(visibleText(h.container),/Synthetic SDK Inbox step/);taskButton(h.container,'Restaurar paso').listeners.click();await settleTaskDenial();assert.equal(h.task.version,5);assert.equal(h.rows[0].status,'active');assert.match(visibleText(h.container),/Synthetic SDK Inbox step/);assert.doesNotMatch(visibleText(h.container),/La tarea cambió|Releer tarea/);assert.equal(h.effects,4);assert.equal(h.requests.filter(r=>r.method==='PATCH').length,3)}));
test('Inbox Checklist ambiguous completion keeps original IfMatch payload and key on real SDK replay',async()=>withInboxChecklistSdk({patchLost:true},async h=>{await h.add();const check=descendants(h.container).find(n=>n.attributes['aria-label']==='Completar: Synthetic SDK Inbox step');check.checked=true;check.listeners.change();await settleTaskDenial(()=>h.requests.filter(r=>r.method==='PATCH').length===1&&!descendants(h.container).some(n=>['Guardando…','Reintentando…'].includes(n.textContent)));assert.equal(h.effects,2);taskButton(h.container,'Reintentar guardado').listeners.click();await settleTaskDenial(()=>h.requests.filter(r=>r.method==='PATCH').length===2&&!descendants(h.container).some(n=>['Guardando…','Reintentando…'].includes(n.textContent)));const patches=h.requests.filter(r=>r.method==='PATCH');assert.equal(patches.length,2);assert.equal(patches[0].key,patches[1].key);assert.deepEqual(patches.map(p=>p.ifMatch),['"1"','"1"']);assert.deepEqual(patches[0].body,patches[1].body);assert.equal(h.task.version,3);assert.equal(h.rows[0].version,2);assert.equal(h.effects,2);assert.doesNotMatch(visibleText(h.container),/La tarea cambió|Releer tarea/)}));
