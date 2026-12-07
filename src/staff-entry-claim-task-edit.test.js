import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStaffEntryClaimTasks } from './staff-entry-claim-tasks.js';
import { sharedDocument, waitShared, sharedText } from './staff-shared-view-dom-fixture.js';

const claimId='61111111-1111-4111-8111-111111111111', clientId='21111111-1111-4111-8111-111111111111';
const taskId='81111111-1111-4111-8111-111111111111', agencyId='11111111-1111-4111-8111-111111111111';
const first={membershipId:'31111111-1111-4111-8111-111111111111',role:'adjuster',displayLabel:'Synthetic current member'};
const next={membershipId:'41111111-1111-4111-8111-111111111111',role:'assistant',displayLabel:'Synthetic next member'};
const precise='2026-11-01T01:30:12.987654-04:00';

function setup(t) {
  const doc=sharedDocument('en'), target=doc.createElement('main'); target.ownerDocument=doc;doc.body.append(target);
  const map=new Map(), ledger=new Map(), writes=[], receipts=[], pages=[];
  const storage={get length(){return map.size;},key:i=>[...map.keys()][i]??null,
    getItem:key=>map.get(key)??null,setItem:(k,v)=>map.set(k,v),removeItem:key=>map.delete(key)};
  const auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId:first.membershipId,role:'adjuster'}};
  const state={caps:['claims.read','tasks.read','tasks.write'],role:'adjuster',parentVersion:1,next,
    row:{id:taskId,claimId,clientId:null,title:'Original synthetic task',priority:'normal',status:'open',version:3,
      assigneeMembershipId:first.membershipId,assigneeReference:{...first,membershipVersion:1},dueAt:precise,checklistRequired:false}};
  const client={
    async readCapabilitiesSnapshot(){return{role:state.role,capabilities:state.caps,accessPolicyVersion:1,accessPolicy:{claimScope:'assigned_or_created',taskScope:'assigned_or_created'}};},
    async read(){return{id:claimId,clientId,version:state.parentVersion};},
    async readTasks(){return{items:state.denied?[]:[structuredClone(state.row)],nextCursor:null};},
    async readTask(){if(state.denied)throw Object.assign(Error('Task unavailable'),{status:404});return structuredClone(state.row);},
    async readTaskAssignees(id,{cursor}) {assert.equal(id,claimId);pages.push(cursor);
      return cursor?{items:state.next?[state.next]:[],nextCursor:null}:{items:[first],nextCursor:'page2'};},
    async updateTask(id,tid,version,fields,key){
      writes.push({id,tid,version,fields,key});
      if(state.rejectBefore)throw Error('Connection lost before delivery');
      assert.equal(state.row.version,version);
      state.row={...state.row,...fields,version:version+1};
      if(fields.assigneeMembershipId)state.row.assigneeReference={...next,membershipVersion:1};
      ledger.set(key,'committed');
      if(state.loseScope)state.denied=true;
      if(state.drop)throw Error('Lost response');
      return structuredClone(state.row);
    },
    async readTaskWriteIntent(id,input,key){receipts.push({id,input,key});
      return{taskId:id,...input,state:ledger.get(key)??'unknown',recordId:ledger.has(key)?taskId:null};},
  };
  let view;
  function mount() {
    view?.dispose();
    view=mountStaffEntryClaimTasks({target,client,claimId,clientId,role:'adjuster',getContext:()=>auth,getStorage:()=>storage,
      current:()=>true,t:(_es,en)=>en,onSessionExpired:()=>assert.fail('Unexpected session expiry')});
  }
  mount();t.after(()=>view.dispose());
  const button=label=>target.querySelectorAll('button').find(b=>b.textContent===label);
  const click=async label=>{await waitShared(()=>button(label));button(label).events.click();};
  const field=name=>target.querySelectorAll('*').find(n=>n.name===name);
  const edit=async()=>{await click(state.row.title);await click('Edit task');await waitShared(()=>field('title'));};
  return {state,map,writes,pages,receipts,click,field,edit,mount,button,text:()=>sharedText(target)};
}

test('review only changed fields, page eligible choices and reconcile a lost edit receipt by original version after reload',async t=>{
  const f=setup(t);await f.edit();
  assert.equal(f.field('dueAt').value,'2026-11-01T05:30:12.987');
  await f.click('Review task changes');assert.ok(f.text().includes('There are no changes to review.'));
  f.field('title').value='Changed synthetic task';f.field('priority').value='urgent';
  await f.click('More assignees');await waitShared(()=>f.field('assigneeMembershipId')?.children.some(i=>i.value===next.membershipId));
  assert.equal(f.field('title').value,'Changed synthetic task');assert.equal(f.field('priority').value,'urgent');
  f.field('assigneeMembershipId').value=next.membershipId;
  await f.click('Review task changes');
  assert.equal(f.writes.length,0);assert.match(f.text(),/Original synthetic task → Changed synthetic task/);
  assert.ok(f.text().includes(first.membershipId));assert.ok(f.text().includes(next.membershipId));
  f.state.drop=true;await f.click('Confirm task change');await waitShared(()=>f.button('Retry'));
  const [attempt]=f.writes;
  assert.equal(attempt.version,3);assert.deepEqual(attempt.fields,{title:'Changed synthetic task',priority:'urgent',assigneeMembershipId:next.membershipId});
  assert.equal(f.state.row.dueAt,precise);assert.deepEqual(f.pages,[null,'page2','page2']);
  assert.doesNotMatch(JSON.stringify([...f.map]),/Changed synthetic|Synthetic next|urgent|987654/);
  f.state.row={...f.state.row,title:'Later synthetic title',version:8};
  f.state.caps=['tasks.read','claims.read'];f.mount();
  await f.click(f.state.row.title);await f.click('Check original operation');
  await waitShared(()=>f.text().includes('Change confirmed.'));
  assert.equal(f.receipts.at(-1).key,attempt.key);assert.deepEqual(f.receipts.at(-1).input,{kind:'update',version:3,itemId:null});
  assert.ok(f.text().includes('Later synthetic title'));assert.equal(f.map.size,0);assert.equal(f.writes.length,1);
  assert.equal(f.button('Edit task'),undefined);
});

test('a UTC deadline can be changed at DST overlap and removed explicitly, including on a terminal task',async t=>{
  const f=setup(t); f.state.row.status='done';await f.edit();
  f.field('dueAt').value='2026-11-01T06:30:29.123';
  await f.click('Review task changes');assert.ok(f.text().includes('2026-11-01T06:30:29.123Z'));
  await f.click('Confirm task change');await waitShared(()=>f.text().includes('Change confirmed.'));
  assert.deepEqual(f.writes[0].fields,{dueAt:'2026-11-01T06:30:29.123Z'}); assert.equal(f.state.row.status,'done');
  await f.click('Edit task');await waitShared(()=>f.field('title'));f.field('dueAt').value='';
  await f.click('Review task changes');await f.click('Confirm task change');await waitShared(()=>f.writes.length===2);
  assert.deepEqual(f.writes[1].fields,{dueAt:null});
});

test('eligibility, read/write permissions, scope and task versions are verified again at confirmation',async t=>{
  for (const change of [
    f=>{f.state.next=null;},f=>{f.state.next={...next,displayLabel:'Different identity label'};},
    f=>{f.state.caps=['tasks.read','claims.read'];},f=>{f.state.role='assistant';},
    f=>f.state.row.version++,f=>f.state.parentVersion++,
  ]) {
    const f=setup(t);await f.edit();await f.click('More assignees');
    await waitShared(()=>f.field('assigneeMembershipId')?.children.some(o=>o.value===next.membershipId));
    f.field('assigneeMembershipId').value=next.membershipId;await f.click('Review task changes');
    change(f);await f.click('Confirm task change');await waitShared(()=>f.button('Retry'));
    assert.equal(f.writes.length,0);assert.equal(f.map.size,0);assert.doesNotMatch(f.text(),/Synthetic next member/);
  }
});

test('reassignment outside the current scope withdraws details and keeps the correlation without an inferred result',async t=>{
  const f=setup(t);await f.edit();await f.click('More assignees');
  await waitShared(()=>f.field('assigneeMembershipId')?.children.some(o=>o.value===next.membershipId));
  f.field('assigneeMembershipId').value=next.membershipId;await f.click('Review task changes');
  f.state.loseScope=true;await f.click('Confirm task change');await waitShared(()=>f.button('Retry'));
  assert.equal(f.writes.length,1);assert.equal(f.receipts.length,0);assert.equal(f.map.size,1);
  assert.doesNotMatch(f.text(),/Original synthetic task|Synthetic next|Change confirmed/);
  await f.click('Retry');await waitShared(()=>f.text().includes('No visible tasks'));
  assert.equal(f.writes.length,1);
});

test('exact edit retry uses the original key and fields after a negative read, with fresh assignee eligibility',async t=>{
  const f=setup(t);await f.edit();await f.click('More assignees');
  await waitShared(()=>f.field('assigneeMembershipId')?.children.some(o=>o.value===next.membershipId));
  f.field('assigneeMembershipId').value=next.membershipId;f.field('title').value='Changed for retry';
  await f.click('Review task changes');f.state.rejectBefore=true;await f.click('Confirm task change');
  await waitShared(()=>f.button('Retry'));await f.click('Retry');await f.click(f.state.row.title);await f.click('Check original operation');
  await f.click('Review exact retry');assert.ok(f.text().includes(next.membershipId));f.state.rejectBefore=false;
  await f.click('Confirm task change');await waitShared(()=>f.text().includes('Change confirmed.'));
  assert.deepEqual(f.writes[0],f.writes[1]);assert.equal(f.map.size,0);assert.equal(f.pages.filter(c=>c==='page2').length,3);
});

test('invalid or normalized dates and unlisted assignees cannot enter the edit review',async t=>{
  const f=setup(t);await f.edit();
  f.field('title').value='Would otherwise be valid';
  f.field('dueAt').value='2026-02-30T01:30';
  await f.click('Review task changes');
  assert.ok(f.text().includes('Check the UTC due date.'));assert.equal(f.button('Confirm task change'),undefined);
  f.field('dueAt').value='';
  f.field('assigneeMembershipId').value=next.membershipId;
  await f.click('Review task changes');
  assert.ok(f.text().includes('Choose an assignee from the list.'));assert.equal(f.button('Confirm task change'),undefined);
  assert.equal(f.writes.length,0);assert.equal(f.map.size,0);
});
