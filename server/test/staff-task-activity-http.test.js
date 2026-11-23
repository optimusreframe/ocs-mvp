import test from'node:test';import assert from'node:assert/strict';
import{boardHttpFixture}from'./inbox-task-board-http-fixture.js';
import{walkInbox,waitInbox}from'../../src/inbox-task-write-test-fixture.js';
for(const who of ['admin-a','adjuster-a','assistant-a'])for(const parent of ['agency','client','claim'])test('Authenticated Task activity consumer reads '+parent+' Task for '+who+' with current read scope and no writes',async t=>{
 const f=await boardHttpFixture(t,{who,parent,readonly:true});if(who!=='admin-a')await f.setCaps(['tasks.read','activity.read',...(parent==='client'?['clients.read']:[])]);
 const seeded=await f.h.request('PATCH','/v1/tasks/'+f.taskId,{who:'admin-a',payload:{priority:'high'},headers:{'idempotency-key':crypto.randomUUID(),'if-match':'"1"'}});assert.equal(seeded.r.statusCode,200,seeded.r.body);f.h.setActor(f.actor);const before=await f.facts();
 await f.host.mount();await f.host.click('Ver tarea');await waitInbox(()=>f.host.button('Ver actividad de la tarea'));await f.host.click('Ver actividad de la tarea');await waitInbox(()=>f.host.text().includes('1 eventos registrados'));
 const section=walkInbox(f.host.root).find(n=>Object.hasOwn(n.dataset,'taskActivity'));assert.ok(section);assert.doesNotMatch(section.textContent,/PRIVATE|T2083|task.updated|changes|actorId/);assert.equal(f.commands().length,0);assert.ok(f.wire.some(e=>e.path.startsWith('/v1/tasks/'+f.taskId+'/activity?')&&e.status===200));assert.deepEqual(await f.facts(),before);
 if(who!=='admin-a'){
  await f.setCaps(['tasks.read',...(parent==='client'?['clients.read']:[])]);await f.host.click('Actualizar actividad de la tarea');await waitInbox(()=>f.host.text().includes('Sus datos se retiraron.'));assert.ok(walkInbox(f.host.root).some(n=>Object.hasOwn(n.attributes,'data-inbox-detail-title')));assert.equal(walkInbox(f.host.root).filter(n=>Object.hasOwn(n.dataset,'taskActivityEvent')).length,0);assert.equal(f.commands().length,0);
 }
});

test('Task activity entry and old rows retire during an unsent Task review and return only as a fresh read entry',async t=>{
 const f=await boardHttpFixture(t,{who:'admin-a',parent:'agency'});await f.host.mount();await f.host.click('Ver tarea');await waitInbox(()=>f.host.form('edit'));await f.host.click('Ver actividad de la tarea');await waitInbox(()=>f.host.text().includes('0 eventos registrados'));
 f.host.stage('update');await waitInbox(()=>f.host.button('Confirmar cambio'));assert.equal(f.host.button('Ver actividad de la tarea'),undefined);assert.equal(walkInbox(f.host.root).filter(n=>Object.hasOwn(n.dataset,'taskActivity')).length,0);assert.equal(f.commands().length,0);
 await f.host.click('Volver sin enviar');await waitInbox(()=>f.host.button('Ver actividad de la tarea'));assert.equal(walkInbox(f.host.root).filter(n=>Object.hasOwn(n.dataset,'taskActivityEvent')).length,0);assert.equal(f.commands().length,0);
});
