import assert from 'node:assert/strict';

export async function verifyStaffEntryTaskCreation({page,agencyId,actor,claimId,admin}) {
  const panel=page.locator('[data-staff-claim-tasks]');
  const click=name=>panel.getByRole('button',{name,exact:true}).click();
  const title='Synthetic Staff reviewed task creation';
  const matches=async()=>(await admin.query(`SELECT t.id,t.status,t.priority,t.version,t.claim_id,t.assignee_membership_id,
    t.checklist_required,r.actor_id FROM tasks t LEFT JOIN task_creation_receipts r ON r.agency_id=t.agency_id AND r.task_id=t.id
    WHERE t.agency_id=$1 AND t.title=$2`,[agencyId,title])).rows;
  const traffic=[];
  const collect=response=>{
    const request=response.request(),url=new URL(request.url());
    if(url.pathname==='/v1/tasks/creation-intent' || url.pathname==='/v1/tasks' && request.method()==='POST')
      traffic.push({path:url.pathname,method:request.method(),claimId:url.searchParams.get('claimId'),key:request.headers()['idempotency-key'],status:response.status()});
  };
  page.on('response',collect);
  try {
    await click('Volver a las tareas');
    await click('Crear tarea');
    await panel.getByLabel('Título',{exact:true}).fill(title);
    const selector=panel.getByLabel('Responsable de la tarea');
    const assignment=await selector.locator('option').evaluateAll(options=>options.find(o=>o.value && !o.disabled)?.value);
    assert.ok(assignment,'The live claim catalog supplies an eligible assignee');
    await selector.selectOption(assignment);
    await panel.getByLabel('Prioridad').selectOption('high');
    await click('Revisar nueva tarea');
    await panel.getByRole('heading',{name:'Revisar nueva tarea'}).waitFor();
    assert.deepEqual(await matches(),[]);
    assert.deepEqual(traffic,[]);
    await click('Confirmar creación de tarea');
    await panel.getByText('Tarea creada.',{exact:true}).waitFor();
    const rows=await matches();
    assert.equal(rows.length,1);
    const [{id,...row}]=rows;
    await panel.locator('[data-staff-claim-task-detail="'+id+'"]').waitFor();
    assert.deepEqual(row,{status:'open',priority:'high',version:1,claim_id:claimId,assignee_membership_id:assignment,
      checklist_required:false,actor_id:actor.id});
    assert.deepEqual(traffic.map(({method,path,claimId,status})=>({method,path,claimId,status})),[
      {method:'GET',path:'/v1/tasks/creation-intent',claimId,status:200},
      {method:'POST',path:'/v1/tasks',claimId:null,status:201},
      {method:'GET',path:'/v1/tasks/creation-intent',claimId,status:200},
    ]);
    assert.ok(traffic[1].key);
    assert.ok(traffic.every(q=>q.key===traffic[1].key));
  } finally {page.off('response',collect);}
}
