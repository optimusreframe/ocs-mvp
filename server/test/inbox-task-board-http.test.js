import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {admin} from './staff-shared-view-api-fixture.js';
import {boardHttpFixture,nodes} from './inbox-task-board-http-fixture.js';
import {waitInbox,walkInbox} from '../../src/inbox-task-write-test-fixture.js';

for(const who of ['admin-a','adjuster-a','assistant-a'])for(const parent of ['agency','claim','client']){
 test(`Board HTTP ${who}/${parent} reviews before one authorized audited conditional status PATCH`,async t=>{
  const f=await boardHttpFixture(t,{who,parent});await f.host.mount();const before=await f.facts();await f.stage('blocked');
  assert.ok(f.host.button('Confirmar cambio'));assert.equal(f.commands().length,0);assert.equal(f.map.size,0);assert.deepEqual(await f.facts(),before);
  assert.equal(f.host.doc.activeElement?.isConnected,true);assert.equal(f.host.doc.activeElement?.attributes['data-task-command-heading'],'');
  await f.host.click('Confirmar cambio');const after=await f.facts();assert.equal(f.commands().length,1);const cmd=f.commands()[0];assert.equal(cmd.method,'PATCH');assert.equal(cmd.path,'/v1/tasks/'+f.taskId);assert.equal(cmd.ifMatch,'"1"');assert.deepEqual(JSON.parse(cmd.body),{status:'blocked'});assert.equal(cmd.status,200);assert.ok(cmd.key);
  const task=after.tasks.find(r=>r.id===f.taskId);assert.equal(task.status,'blocked');assert.equal(task.version,2);assert.equal(task.claim_id,f.parents.claimId);assert.equal(task.client_id,f.parents.clientId);
  assert.equal(after.task_write_intents.length,1);assert.equal(after.task_write_intents[0].state,'committed');assert.equal(after.task_write_intents[0].expected_version,1);assert.equal(after.idempotency_records.length,1);assert.deepEqual(after.idempotency_records[0].response_body,{id:f.taskId});
  assert.equal(after.audit_events.length,1);assert.equal(after.audit_events[0].event_type,'task.updated');assert.equal(after.audit_events[0].object_id,f.taskId);assert.deepEqual(after.audit_events[0].changes,{changedFields:['status'],previousStatus:'open',status:'blocked',checklistRequired:false});
  const column=nodes(f.host,'data-inbox-stage').find(n=>n.attributes['data-inbox-stage']==='blocked');assert.ok(column.contains(f.card()));assert.equal(f.map.size,0);
 });
}
for(const who of ['adjuster-a','assistant-a','accounting-a'])for(const parent of ['agency','claim','client']){
 test(`Board HTTP explicit readonly ${who}/${parent} exposes authorized cards without mutation controls`,async t=>{
  const f=await boardHttpFixture(t,{who,parent,readonly:true});const before=await f.facts();await f.host.mount();assert.ok(f.card());assert.equal(nodes(f.host,'data-inbox-move-select').length,0);assert.ok(!f.host.button('Nueva tarea'));await f.host.click('Ver tarea');await waitInbox(()=>f.host.button('Ver pasos archivados'));assert.ok(!f.host.button('Guardar cambios'));assert.equal(f.commands().length,0);assert.deepEqual(await f.facts(),before);
 });
}
for(const read of [false,true])test(`Board HTTP ${read?'write':'read'} capability revocation at confirmation sends no command`,async t=>{
 const f=await boardHttpFixture(t);await f.host.mount();await f.stage();await f.setCaps(read?['tasks.read']:[]);const before=await f.facts();await f.host.click('Confirmar cambio');assert.equal(f.commands().length,0);assert.equal(f.map.size,0);assert.deepEqual(await f.facts(),before);assert.ok(!f.host.button('Confirmar cambio'));
 if(read){assert.ok(f.card());assert.equal(nodes(f.host,'data-inbox-move-select').length,0)}else{assert.doesNotMatch(f.host.text(),/PRIVATE/);assert.equal(nodes(f.host,'data-inbox-task-id').length,0)}
});
test('Board HTTP server revocation after metadata and intent lookup rejects the conditional command without a business effect',async t=>{
 const f=await boardHttpFixture(t);await f.host.mount();await f.stage();const before=await f.facts();let revoked=false;
 f.hooks.before=async q=>{if(q.method==='PATCH'){revoked=true;await f.setCaps(['tasks.read'])}};
 await f.host.click('Confirmar cambio');assert.ok(revoked);assert.equal(f.commands().length,1);assert.equal(f.commands()[0].status,403);assert.deepEqual(await f.facts(),before);assert.ok(!f.host.button('Reintentar con los mismos campos'));
});
test('Board HTTP a concurrent committed edit wins and the old review cannot overwrite its newer ETag',async t=>{
 const f=await boardHttpFixture(t);await f.host.mount();await f.stage('blocked');
 const winner=await f.h.request('PATCH','/v1/tasks/'+f.taskId,{payload:{priority:'high'},headers:{'if-match':'"1"','idempotency-key':randomUUID()}});assert.equal(winner.r.statusCode,200);const before=await f.facts();
 await f.host.click('Confirmar cambio');assert.equal(f.commands().length,1);assert.equal(f.commands()[0].status,412);assert.deepEqual(await f.facts(),before);assert.equal(before.tasks[0].status,'open');assert.equal(before.tasks[0].priority,'high');assert.equal(before.tasks[0].version,2);assert.equal(f.map.size,1);assert.ok(!f.host.button('Reintentar con los mismos campos'));assert.match(f.card().textContent,/Versión 2/);
 const offset=f.wire.length;await f.host.click('Consultar resultado');assert.ok(f.wire.slice(offset).every(q=>q.method==='GET'));assert.match(f.host.text(),/resultado es desconocido/);assert.deepEqual(await f.facts(),before);
 await f.host.click('Bloquear envío futuro');const after=await f.facts();assert.deepEqual(after.tasks,before.tasks);assert.equal(after.task_write_intents.length,2);assert.equal(after.task_write_intents.filter(r=>r.state==='committed').length,1);assert.equal(after.task_write_intents.filter(r=>r.state==='cancelled').length,1);assert.equal(after.audit_events.filter(r=>r.event_type==='task.updated').length,1);assert.equal(after.audit_events.filter(r=>r.event_type==='task.write_intent_cancelled').length,1);assert.equal(f.map.size,0);assert.equal(f.commands().filter(q=>q.method==='PATCH').length,1);
});
test('Board HTTP a confirmed card leaving the active filter is removed after authoritative refresh, with no stale focused card',async t=>{
 const f=await boardHttpFixture(t);await f.host.mount();f.filter({status:'open'});await waitInbox(()=>f.wire.some(q=>q.path.includes('status=open')&&q.status===200)&&f.card());await f.stage('blocked');await f.host.click('Confirmar cambio');
 assert.equal(f.commands().length,1);assert.equal(f.commands()[0].status,200);assert.equal(nodes(f.host,'data-inbox-task-id').length,0);assert.match(f.host.text(),/No hay tareas para estos filtros/);assert.equal(f.host.doc.activeElement?.isConnected,true);assert.ok(!f.host.doc.activeElement?.attributes['data-inbox-task-id']);
 const reload=f.wire.filter(q=>q.method==='GET'&&q.path.startsWith('/v1/tasks?')).at(-1);assert.equal(new URL(reload.path,'http://localhost').searchParams.get('status'),'open');const after=await f.facts();assert.equal(after.tasks[0].status,'blocked');assert.equal(after.audit_events.length,1);assert.equal(f.map.size,0);
});
test('Board HTTP cursor pagination accumulates only loaded unique rows and layout changes issue no GET',async t=>{
 const f=await boardHttpFixture(t);for(let i=0;i<28;i++)await f.seedTask({title:'T2083 Board '+i,status:['open','in_progress','blocked','done','cancelled'][i%5]});const before=await f.facts();await f.host.mount();assert.equal(nodes(f.host,'data-inbox-task-id').length,25);assert.match(f.host.text(),/Hay más tareas disponibles/);const offset=f.wire.length;await f.host.click('Lista');await f.host.click('Tablero Kanban');assert.equal(f.wire.length,offset);await f.host.click('Cargar más tareas');await waitInbox(()=>nodes(f.host,'data-inbox-task-id').length===29);
 const ids=nodes(f.host,'data-inbox-task-id').map(n=>n.attributes['data-inbox-task-id']);assert.equal(new Set(ids).size,29);assert.ok(!f.host.button('Cargar más tareas'));assert.equal(f.commands().length,0);assert.deepEqual(await f.facts(),before);assert.ok(f.wire.some(q=>new URL(q.path,'http://localhost').searchParams.has('cursor')));
});
test('Board HTTP a required checklist with a completed loaded prefix cannot complete until its real cursor is drained',async t=>{
 const f=await boardHttpFixture(t,{required:true});for(let i=0;i<101;i++)await admin.query('INSERT INTO task_checklist_items(id,agency_id,task_id,title,is_required,is_completed,completed_at,sort_order,created_by) VALUES($1,$2,$3,$4,true,true,now(),$5,$6)',[randomUUID(),f.agencyId,f.taskId,'T2083 required '+i,i,f.actor.id]);
 const before=await f.facts();await f.host.mount();await f.stage('done');assert.match(f.host.text(),/Revisa y completa la checklist requerida/);assert.ok(!f.host.button('Confirmar cambio'));assert.equal(f.commands().length,0);assert.deepEqual(await f.facts(),before);
 const read=f.wire.find(q=>q.path.includes('/checklist?'));assert.ok(read&&read.status===200);await f.host.click('Cargar más pasos');await waitInbox(()=>walkInbox(f.host.root).filter(n=>n.tagName==='INPUT'&&n.type==='checkbox'&&n.checked).length>=101);await f.stage('done');assert.ok(f.host.button('Confirmar cambio'));await f.host.click('Volver sin enviar');assert.equal(f.commands().length,0);assert.deepEqual(await f.facts(),before);
});
test('Board HTTP a fixture default Accounting role without tasks.read sees neither task data nor a task collection GET',async t=>{
 const f=await boardHttpFixture(t,{who:'accounting-a',defaultCaps:true});const before=await f.facts();await f.host.mount();assert.equal(nodes(f.host,'data-inbox-task-id').length,0);assert.doesNotMatch(f.host.text(),/PRIVATE/);assert.ok(f.host.button('Volver a verificar permisos'));assert.ok(!f.wire.some(q=>q.path.startsWith('/v1/tasks')));assert.equal(f.commands().length,0);assert.deepEqual(await f.facts(),before);
});
test('Board HTTP changing layout during an immutable review preserves the original command without reads or premature storage',async t=>{
 const f=await boardHttpFixture(t,{parent:'client'});await f.host.mount();await f.stage('blocked');const before=await f.facts(),offset=f.wire.length;
 await f.host.click('Lista');assert.ok(f.host.button('Confirmar cambio'));assert.equal(f.wire.length,offset);assert.equal(f.map.size,0);assert.equal(f.commands().length,0);assert.deepEqual(await f.facts(),before);
 await f.host.click('Confirmar cambio');assert.equal(f.commands().length,1);assert.deepEqual(JSON.parse(f.commands()[0].body),{status:'blocked'});assert.equal(f.commands()[0].ifMatch,'"1"');assert.equal(f.commands()[0].status,200);assert.equal(f.map.size,0);
 const refreshed=f.wire.length;await f.host.click('Tablero Kanban');assert.equal(f.wire.length,refreshed);const column=nodes(f.host,'data-inbox-stage').find(n=>n.attributes['data-inbox-stage']==='blocked');assert.ok(column.contains(f.card()));const after=await f.facts();assert.equal(after.tasks[0].client_id,f.clientId);assert.equal(after.audit_events.length,1);
});
