import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setupClaimTaskHttp } from './staff-claim-task-command-http-fixture.js';
import { admin } from './staff-shared-view-api-fixture.js';
import { mountStaffEntryClaimTasks } from '../../src/staff-entry-claim-tasks.js';
import { sharedDocument, sharedText, waitShared } from '../../src/staff-shared-view-dom-fixture.js';

test('Staff claim task panel pages and opens authorized assignments, then retires revoked task or claim access', async t => {
  const f = await setupClaimTaskHttp(t);
  const { claimId, clientId, actor, h } = f;
  const other = h.actors['admin-a'];
  await f.setCaps(['claims.read','tasks.read']);
  await admin.query("UPDATE agency_access_policies SET task_scope='assigned_or_created', claim_scope='assigned_or_created' WHERE agency_id=$1 AND role='adjuster'", [h.agency]);
  await admin.query(`INSERT INTO tasks(id,agency_id,claim_id,title,assignee_membership_id,priority,status,created_by)
    SELECT gen_random_uuid(),$1,$2,'Assigned synthetic task ' || n,$3,'normal','open',$4 FROM generate_series(1,25) n`, [h.agency, claimId, actor.membershipId, other.id]);
  await admin.query(`INSERT INTO tasks(id,agency_id,claim_id,title,assignee_membership_id,priority,status,created_by)
    VALUES ($1,$2,$3,'HIDDEN OTHER ASSIGNEE',$4,'normal','open',$5),($6,$2,$7,'HIDDEN OTHER CLAIM',$8,'normal','open',$5)`,
    [randomUUID(), h.agency, claimId, other.membershipId, other.id, randomUUID(), f.otherClaimId, actor.membershipId]);

  const doc = sharedDocument('en'), target = doc.createElement('div');
  target.ownerDocument = doc; doc.body.append(target);
  let claimLost = false;
  const handle = mountStaffEntryClaimTasks({ target, client: f.sdk, claimId, clientId, role: actor.role,
    current: () => true, t: (es,en) => en, onClaimAccessLost: () => { claimLost = true; }, onSessionExpired: () => assert.fail('Unexpected expired session') });
  t.after(handle.dispose);
  const buttons = () => target.querySelectorAll('button');
  const button = label => buttons().find(node => node.textContent === label);
  const tasks = () => target.querySelectorAll('[data-staff-claim-task-open]');
  await waitShared(() => tasks().length === 25);
  assert.doesNotMatch(sharedText(target), /HIDDEN/);
  const first = tasks()[0], id = first.dataset.staffClaimTaskOpen;
  await admin.query("UPDATE tasks SET status='in_progress',version=version+1 WHERE agency_id=$1 AND id=$2", [h.agency, id]);
  first.events.click();
  await waitShared(() => target.querySelectorAll('[data-staff-claim-task-detail]').length);
  assert.match(sharedText(target), /In progress/);
  button('Back to tasks').events.click();
  await waitShared(() => tasks().length === 25);
  button('Next page').events.click();
  await waitShared(() => tasks().length === 1);
  assert.doesNotMatch(sharedText(target), /HIDDEN/);
  assert.ok(f.wire.some(entry => entry.path.startsWith('/v1/tasks?') && new URL(entry.path,'http://localhost').searchParams.get('cursor')));
  await f.setCaps(['claims.read']);
  button('Previous page').events.click();
  await waitShared(() => button('Retry'));
  assert.equal(tasks().length, 0); assert.equal(claimLost, false);
  assert.doesNotMatch(sharedText(target), /T2075|Assigned synthetic/);
  await f.setCaps(['claims.read','tasks.read']);
  await admin.query('UPDATE claims SET created_by=$2,assignee_membership_id=$3,version=version+1 WHERE id=$1', [claimId, other.id, other.membershipId]);
  button('Retry').events.click();
  await waitShared(() => claimLost);
  assert.equal(sharedText(target).trim(), '');
  assert.ok(f.wire.every(entry => entry.method === 'GET'));
});

async function writePanel(t) {
  const f = await setupClaimTaskHttp(t);
  const caps=['claims.read','tasks.read','tasks.write','tasks.reopen'];
  await f.setCaps(caps);
  const doc=sharedDocument('en'), target=doc.createElement('div');
  doc.body.append(target);
  target.ownerDocument=doc;
  const options={target,client:f.sdk,claimId:f.claimId,clientId:f.clientId,role:f.actor.role,
    getContext:()=>f.c.staffAuthSession.snapshot,getStorage:()=>f.storage,
    current:()=>true,t:(es,en)=>en,onSessionExpired:()=>assert.fail('Unexpected expired session')};
  let handle=mountStaffEntryClaimTasks(options);
  t.after(()=>handle.dispose());
  const find=label=>target.querySelectorAll('button').find(b=>b.textContent===label);
  async function until(predicate) {
    const deadline=Date.now()+16000;
    while (!predicate() && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,10));
    assert.ok(predicate(), 'Observed panel: '+sharedText(target)+'; recent HTTP: '+JSON.stringify(f.wire.slice(-5).map(({method,path,status})=>({method,path,status}))));
  }
  const click=async label=>{await until(()=>Boolean(find(label)));find(label).events.click();};
  const open=()=>click('T2075 PRIVATE actual Claim Task');
  const reload=()=>{handle.dispose();f.reload();handle=mountStaffEntryClaimTasks(options);};
  return {...f,doc,target,find,click,open,reload,caps,until};
}

test('Staff task confirms a reviewed transition, reconciles a lost committed ACK after reload and reopens by original version',async t=>{
  const f=await writePanel(t);
  await f.open();
  await f.click('Change to Completed');
  assert.equal(f.commands().length,0);
  f.hooks.after=q=>{if(q.method==='PATCH')throw Error('Synthetic lost ACK');};
  await f.click('Confirm task change');
  await f.until(()=>f.find('Retry'));
  assert.equal((await f.facts()).task.status,'done');
  assert.equal(f.map.size,1);
  assert.doesNotMatch(JSON.stringify([...f.map]),/PRIVATE|reason|Completed/);
  f.hooks.after=null;
  f.reload();
  await f.open();
  await f.click('Check original operation');
  await f.until(()=>f.find('Review reopening'));
  assert.equal(f.commands().length,1);
  assert.equal(f.map.size,0);
  f.target.querySelectorAll('textarea')[0].value='Reviewed synthetic reopening';
  await f.click('Review reopening');
  await f.click('Confirm task change');
  await f.until(()=>f.find('Change to Completed'));
  const facts=await f.facts();
  assert.equal(facts.task.status,'open');assert.equal(facts.task.version,3);
  assert.deepEqual(facts.intents.map(i=>[i.kind,i.state,i.expected_version]),[['update','committed',1],['reopen','committed',2]]);
  assert.equal(f.map.size,0);
});

test('Staff task retries only the reviewed original or durably cancels an unknown command after reload',async t=>{
  const f=await writePanel(t);
  await f.open();
  await f.click('Change to Blocked');
  let drop=true;
  f.hooks.before=q=>{if(q.method==='PATCH' && drop){drop=false;throw Error('Synthetic pre-admission loss');}};
  await f.click('Confirm task change');await f.until(()=>f.find('Retry'));
  await f.click('Retry');await f.open();await f.click('Check original operation');
  await f.click('Review exact retry');
  await f.click('Confirm task change');
  await f.until(()=>f.find('Change to Open'));
  assert.equal(f.commands().length,2);
  assert.equal(f.commands()[0].key,f.commands()[1].key);
  assert.equal(f.commands()[0].body,f.commands()[1].body);
  drop=true;
  await f.click('Change to Open');await f.click('Confirm task change');
  await f.until(()=>f.find('Retry'));
  f.reload();await f.open();await f.click('Check original operation');
  await f.until(()=>f.find('Review cancellation of this attempt'));
  assert.equal(f.find('Review exact retry'),undefined);
  await f.click('Review cancellation of this attempt');await f.click('Confirm cancellation of this attempt');
  await f.until(()=>f.find('Change to Open'));
  assert.equal((await f.facts()).task.status,'blocked');
  assert.equal((await f.facts()).task.version,2);
  assert.equal(f.map.size,0);
});

test('Staff task abandons a stale version or withdrawn write capability before dispatch',async t=>{
  const f=await writePanel(t);await f.open();await f.click('Change to Blocked');
  await admin.query("UPDATE tasks SET status='in_progress',version=version+1 WHERE id=$1 AND agency_id=$2",[f.taskId,f.h.agency]);
  await f.click('Confirm task change');await f.until(()=>f.find('Retry'));
  assert.equal(f.commands().length,0);assert.equal(f.map.size,0);
  await f.click('Retry');await f.open();await f.click('Change to Blocked');
  await f.setCaps(['claims.read','tasks.read']);await f.click('Confirm task change');
  await f.until(()=>f.find('Retry'));
  assert.equal(f.commands().length,0);assert.equal(f.map.size,0);
  await f.click('Retry');await f.open();await f.until(()=>f.find('Back to tasks'));
  assert.equal(f.find('Change to Blocked'),undefined);
});

async function reviewCreation(f,title,label='Create task') {
  await f.click(label);
  await f.until(()=>f.find('Review new task'));
  const control=name=>f.target.querySelectorAll('*').find(n=>n.name===name);
  assert.ok(control('assigneeMembershipId').children.some(option=>option.value===f.h.actors['admin-a'].membershipId));
  control('title').value=title;
  control('assigneeMembershipId').value=f.h.actors['admin-a'].membershipId;
  control('priority').value='high';
  await f.click('Review new task');
  await f.until(()=>f.find('Confirm task creation'));
}
const creationWrites=f=>f.wire.filter(q=>q.method==='POST' && q.path==='/v1/tasks');
const creationRows=async(f,title)=>(await admin.query(`SELECT t.id,t.claim_id,t.assignee_membership_id,t.priority,t.version,r.actor_id
  FROM tasks t LEFT JOIN task_creation_receipts r ON r.agency_id=t.agency_id AND r.task_id=t.id
  WHERE t.agency_id=$1 AND t.title=$2`,[f.h.agency,title])).rows;

test('Claim task creation reviews an eligible assignment and recovers its committed nonce after reloading',async t=>{
  const f=await writePanel(t),title='Synthetic reviewed task with lost ACK';
  await reviewCreation(f,title);
  assert.deepEqual(await creationRows(f,title),[]);
  assert.equal(creationWrites(f).length,0);
  f.hooks.after=q=>{if(q.path==='/v1/tasks' && q.method==='POST')throw Error('Synthetic committed response lost');};
  await f.click('Confirm task creation');
  await f.until(()=>f.find('Retry'));
  const [row]=await creationRows(f,title);
  assert.equal(row.claim_id,f.claimId);assert.equal(row.assignee_membership_id,f.h.actors['admin-a'].membershipId);
  assert.equal(row.actor_id,f.actor.id);assert.equal(row.priority,'high');assert.equal(row.version,1);
  assert.equal(f.map.size,1);assert.doesNotMatch(JSON.stringify([...f.map]),/Synthetic reviewed/);
  f.hooks.after=null;f.reload();
  await f.click('Check original creation');
  await f.until(()=>sharedText(f.target).includes('Task created.'));
  assert.equal(f.map.size,0);assert.equal(creationWrites(f).length,1);
  assert.equal(f.wire.filter(q=>q.method==='GET' && q.path.startsWith('/v1/tasks/creation-intent?')).at(-1).key,creationWrites(f)[0].key);
});

test('Claim creation rejects changed permissions, and an unknown intent only accepts the original fields or an explicit cancellation',async t=>{
  const f=await writePanel(t),title='Synthetic task still unknown';
  await reviewCreation(f,title);
  await f.setCaps(['claims.read','tasks.read']);
  await f.click('Confirm task creation');await f.until(()=>f.find('Retry'));
  assert.equal(creationWrites(f).length,0);assert.equal(f.map.size,0);
  await f.setCaps(f.caps);await f.click('Retry');
  await reviewCreation(f,title);
  f.hooks.before=q=>{if(q.path==='/v1/tasks' && q.method==='POST')throw Error('Synthetic admission lost');};
  await f.click('Confirm task creation');await f.until(()=>f.find('Retry'));
  f.hooks.before=null;f.reload();await f.click('Check original creation');
  await reviewCreation(f,'Synthetic modified task','Re-enter original fields');
  await f.click('Confirm task creation');await f.until(()=>f.find('Retry'));
  assert.equal(creationWrites(f).length,1);assert.equal(f.map.size,1);
  await f.click('Retry');await f.click('Check original creation');await f.click('Review cancellation of creation');
  await f.click('Confirm cancellation of creation');await f.until(()=>f.find('Create task'));
  assert.equal(f.map.size,0);assert.deepEqual(await creationRows(f,title),[]);
});

test('Claim creation repeats the exact reviewed fields and nonce after reload and refuses an assignee who is no longer eligible',async t=>{
  const f=await writePanel(t),title='Synthetic original task creation';
  await reviewCreation(f,title);
  let drop=true;
  f.hooks.before=q=>{if(drop && q.path==='/v1/tasks' && q.method==='POST'){drop=false;throw Error('Synthetic request not admitted');}};
  await f.click('Confirm task creation');await f.until(()=>f.find('Retry'));
  f.reload();await f.click('Check original creation');await reviewCreation(f,title,'Re-enter original fields');
  await f.click('Confirm task creation');await f.until(()=>sharedText(f.target).includes('Task created.'));
  const [attempt,retry]=creationWrites(f);
  assert.equal(attempt.key,retry.key);assert.equal(attempt.body,retry.body);
  assert.equal((await creationRows(f,title)).length,1);assert.equal(f.map.size,0);
  await f.click('Back to tasks');await reviewCreation(f,'Synthetic unassigned task');
  await admin.query("UPDATE memberships SET status='suspended' WHERE id=$1 AND agency_id=$2",[f.h.actors['admin-a'].membershipId,f.h.agency]);
  await f.click('Confirm task creation');await f.until(()=>f.find('Retry'));
  assert.equal(creationWrites(f).length,2);assert.equal(f.map.size,0);
});
