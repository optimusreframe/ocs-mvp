import {test} from 'node:test';
import assert from 'node:assert/strict';
import {syntheticInboxWrites,walkInbox,waitInbox} from './inbox-task-write-test-fixture.js';
const attr=(h,name)=>walkInbox(h.root).filter(n=>Object.hasOwn(n.attributes,name));
async function board(t,options={}){const h=syntheticInboxWrites(t,{initialLayout:'board',...options});await h.mount();return h}
async function stage(h,status='in_progress'){
 const select=attr(h,'data-inbox-move-select')[0];assert.ok(select&&!select.disabled);select.value=status;select.listeners.change();
 const button=attr(h,'data-inbox-review-move')[0];assert.equal(button.disabled,false);button.focus();button.listeners.click();
 await waitInbox(()=>h.button('Confirmar cambio')||/Revisa y completa|La tarea cambió|Relee la tarea/.test(h.text()));
}
test('Board groups the loaded subset in five accessible stages and preserves filter drafts without GET on layout switch',async t=>{
 const h=await board(t),before=h.calls.length;assert.equal(attr(h,'data-inbox-stage').length,5);assert.equal(attr(h,'data-inbox-task-id').length,1);assert.match(h.text(),/Tareas cargadas: 1/);
 const q=walkInbox(h.root).find(n=>n.name==='q');q.value='unsent private filter';const old=attr(h,'data-inbox-review-move')[0];
 await h.click('Lista');assert.equal(h.calls.length,before);assert.equal(walkInbox(h.root).find(n=>n.name==='q').value,'unsent private filter');
 old.listeners.click();assert.equal(h.writeCalls().length,0);assert.ok(!h.button('Confirmar cambio'));
 await h.click('Tablero Kanban');assert.equal(h.calls.length,before);assert.equal(walkInbox(h.root).find(n=>n.name==='q').value,'unsent private filter');
});
test('Board reads current detail then stages the original immutable review; cancellation sends nothing',async t=>{
 const h=await board(t);await stage(h);assert.ok(h.calls.some(c=>c.method==='task'));assert.equal(h.writeCalls().length,0);assert.equal(h.map.size,0);
 assert.equal(h.doc.activeElement?.attributes['data-task-command-heading'],'');assert.equal(h.doc.activeElement?.isConnected,true);await h.click('Volver sin enviar');assert.equal(h.writeCalls().length,0);assert.equal(h.map.size,0);assert.equal(h.getTask().status,'open');
});
test('Board confirmation writes once and the authoritative refresh moves the card',async t=>{
 const h=await board(t);await stage(h);await h.click('Confirmar cambio');assert.equal(h.writeCalls().length,1);assert.deepEqual(h.writeCalls()[0].fields,{status:'in_progress'});assert.equal(h.getTask().version,2);
 const column=attr(h,'data-inbox-stage').find(n=>n.attributes['data-inbox-stage']==='in_progress');assert.match(column.textContent,/PRIVATE original Task/);assert.equal(h.map.size,0);
});
test('Board committed ACK loss survives reload and resolves by existing GET without replay',async t=>{
 const h=await board(t);h.hooks.afterWrite=()=>{throw Error('Synthetic ACK lost')};await stage(h);await h.click('Confirmar cambio');assert.equal(h.map.size,1);await h.reload();assert.match(h.text(),/Las tareas aún no se han consultado/);assert.doesNotMatch(h.text(),/No hay tareas visibles/);
 await h.click('Consultar resultado');assert.equal(h.writeCalls().length,1);assert.equal(h.map.size,0);assert.equal(h.getTask().status,'in_progress');
});
test('Board denies an updated record rather than adopting its newer version into the reviewed action',async t=>{
 const h=await board(t),read=h.client.readTask;h.client.readTask=async id=>({...await read(id),version:2});const checks=h.client.readTaskChecklistPage;h.client.readTaskChecklistPage=async(...args)=>({...await checks(...args),taskVersion:2});await stage(h);assert.match(h.text(),/La tarea cambió/);assert.ok(!h.button('Confirmar cambio'));assert.equal(h.writeCalls().length,0);
});
test('Board completion requires the full required checklist, not just a completed loaded prefix',async t=>{
 const h=await board(t),read=h.client.readTask,list=h.client.readTasks,checks=h.client.readTaskChecklistPage;
 h.client.readTasks=async()=>{const p=await list();return {...p,items:p.items.map(r=>({...r,checklistRequired:true}))}};
 h.client.readTask=async id=>({...await read(id),checklistRequired:true});h.client.readTaskChecklistPage=async(...args)=>{const p=await checks(...args);return {...p,items:p.items.map(i=>({...i,isRequired:true,isCompleted:true})),nextCursor:'synthetic-unread-page'}};
 await h.refresh();await stage(h,'done');assert.match(h.text(),/Revisa y completa/);assert.ok(!h.button('Confirmar cambio'));assert.equal(h.writeCalls().length,0);
});
test('Board async preparation respects a newer user focus intention',async t=>{
 const h=await board(t);let enter,release;const ready=new Promise(r=>enter=r),held=new Promise(r=>release=r);h.hooks.read=async()=>{enter();await held};
 const select=attr(h,'data-inbox-move-select')[0];select.value='blocked';select.listeners.change();attr(h,'data-inbox-review-move')[0].listeners.click();await ready;
 h.doc.emit('keydown',h.doc.body);release();await waitInbox(()=>h.button('Confirmar cambio'));assert.notEqual(h.doc.activeElement?.attributes['data-task-command-heading'],'');assert.equal(h.writeCalls().length,0);
});
test('Board context replacement during preparation discards old data and never stages a review',async t=>{
 const h=await board(t);let enter,release;const ready=new Promise(r=>enter=r),held=new Promise(r=>release=r);h.hooks.read=async()=>{enter();await held};
 const select=attr(h,'data-inbox-move-select')[0];select.value='blocked';select.listeners.change();attr(h,'data-inbox-review-move')[0].listeners.click();await ready;h.replaceAuth();release();
 await waitInbox(()=>!/PRIVATE/.test(h.text()));assert.ok(!h.button('Confirmar cambio'));assert.equal(h.writeCalls().length,0);assert.equal(h.map.size,0);
});
for(const kind of ['reopen'])test('Board terminal cards use the existing detail reopen flow without ordinary move controls',async t=>{
 const h=await board(t,{kind});assert.equal(attr(h,'data-inbox-move-select').length,0);await h.open();assert.ok(h.button('Reabrir tarea'));assert.equal(h.writeCalls().length,0);
});
test('Readonly Board has no stage writer and never exposes an unauthorized task title',async t=>{
 const h=await board(t);h.setCaps(['tasks.read']);await h.reload();assert.equal(attr(h,'data-inbox-move-select').length,0);assert.equal(attr(h,'data-inbox-task-id').length,1);h.setCaps([]);await h.reload();assert.doesNotMatch(h.text(),/PRIVATE/);assert.equal(attr(h,'data-inbox-stage').length,0);
});
