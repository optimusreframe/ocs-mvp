import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export async function verifyStaffEntryTaskEdit({page,admin,agencyId,actor,claimId,taskId,nextAssignee}) {
  const tasks=page.locator('[data-staff-claim-tasks]');
  const taskPath='/v1/tasks/'+taskId;
  const taskRow=async()=>(await admin.query(`SELECT title,priority,due_at AS "dueAt",assignee_membership_id AS "assignee",
    status,version,checklist_required AS "checklistRequired" FROM tasks WHERE agency_id=$1 AND claim_id=$2 AND id=$3`,
    [agencyId,claimId,taskId])).rows[0];
  const before=await taskRow();
  assert.equal(before.assignee,actor.membershipId);
  assert.notEqual(nextAssignee,before.assignee);
  const eligible=(await admin.query("SELECT id FROM memberships WHERE agency_id=$1 AND id=$2 AND status='active'",[agencyId,nextAssignee])).rowCount;
  assert.equal(eligible,1);
  const commandCount=async()=>(await admin.query('SELECT count(*)::int AS count FROM task_write_intents WHERE agency_id=$1 AND actor_id=$2 AND task_id=$3',
    [agencyId,actor.id,taskId])).rows[0].count;
  const priorCommands=await commandCount();
  const traffic=[];
  const collect=response=>{
    const u=new URL(response.url());
    if(u.pathname===taskPath && response.request().method()==='PATCH' || u.pathname===taskPath+'/write-intent')traffic.push(response);
  };
  page.on('response',collect);
  try {
    const catalogResponse=page.waitForResponse(r=>{
      const url=new URL(r.url());
      return r.request().method()==='GET' && url.pathname==='/v1/tasks/assignees' && url.searchParams.get('claimId')===claimId;
    });
    await tasks.locator('[data-staff-task-edit]').click();
    const catalog=await catalogResponse;
    assert.equal(catalog.status(),200);
    const {items}=await catalog.json();
    const select=tasks.locator('[name=assigneeMembershipId]');
    await select.locator('option[value="'+nextAssignee+'"]').waitFor({state:'attached'});
    const shown=await select.locator('option').evaluateAll(options=>options.filter(o=>o.value && !o.disabled).map(o=>o.value));
    assert.ok(shown.includes(nextAssignee));
    assert.ok(shown.every(id=>items.some(m=>m.membershipId===id)),'Every selectable membership belongs to the claim-scoped catalog');
    const title='Synthetic reassigned Staff task';
    const dueInput='2031-07-14T14:38',dueAt=dueInput+':00.000Z';
    await tasks.locator('[name=title]').fill(title);
    await tasks.locator('[name=priority]').selectOption('high');
    await tasks.locator('[name=dueAt]').fill(dueInput);
    await select.selectOption(nextAssignee);
    await tasks.locator('[data-staff-task-edit-review]').click();
    const confirm=tasks.locator('[data-staff-task-change-confirm]');
    await confirm.waitFor();
    const review=await tasks.innerText();
    for(const field of [before.title,title,nextAssignee,dueAt])assert.ok(review.includes(field),'Review includes the original title, selected assignment and changed fields');
    assert.match(review,/Normal\s*→\s*Alta/);
    assert.deepEqual(await taskRow(),before);
    assert.equal(await commandCount(),priorCommands);
    assert.equal(traffic.filter(r=>r.request().method()==='PATCH').length,0);
    await confirm.click();
    await tasks.getByText('Cambio confirmado.',{exact:true}).waitFor();
    await tasks.locator('[data-staff-claim-task-detail="'+taskId+'"]').filter({hasText:title}).waitFor();
    assert.deepEqual(await taskRow(),{...before,title,priority:'high',dueAt:new Date(dueAt),assignee:nextAssignee,version:before.version+1});
    assert.deepEqual(traffic.map(r=>[r.request().method(),new URL(r.url()).pathname,r.status()]),[
      ['PATCH',taskPath,200],['GET',taskPath+'/write-intent',200],
    ]);
    const [patch,ack]=traffic;
    const key=patch.request().headers()['idempotency-key'];
    assert.ok(key && ack.request().headers()['idempotency-key']===key);
    assert.equal(patch.request().headers()['if-match'],'"'+before.version+'"');
    assert.deepEqual(patch.request().postDataJSON(),{title,priority:'high',dueAt,assigneeMembershipId:nextAssignee});
    assert.deepEqual(await ack.json(),{taskId,kind:'update',itemId:null,version:before.version,state:'committed',recordId:taskId});
    const {rows}=await admin.query(`SELECT expected_version,kind,state,record_id FROM task_write_intents
      WHERE agency_id=$1 AND actor_id=$2 AND task_id=$3 AND key_hash=$4`,
      [agencyId,actor.id,taskId,createHash('sha256').update(key).digest('hex')]);
    assert.deepEqual(rows,[{expected_version:before.version,kind:'update',state:'committed',record_id:taskId}]);
    assert.equal(await commandCount(),priorCommands+1);
  } finally {page.off('response',collect);}
}
