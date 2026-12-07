import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';

export const archiveTransitions=[
  {key:'close_review',from:'desk_review',to:'closed'},
  {key:'reopen_review',from:'closed',to:'desk_review'},
];

export async function verifyClaimArchive({admin,agencyId,claim,siblingId,session,page,events,evidence,bundle,holdWrite}){
  const root='/v1/claims/'+claim.id,route=root+'/transitions';
  const requestReason='Synthetic confidential review '+randomUUID();
  const slot='ocs.claim-command.v2:'+agencyId+':'+session.membershipId+':'+ claim.id;
  const press=async element=>{await element.focus();await element.press('Enter');};
  const ui=name=>page.locator('[data-staff-workflow-'+name+']');
  const close=page.locator('[data-staff-workflow-close="close_review"]');
  const reopen=page.locator('[data-staff-workflow-reopen="reopen_review"]');
  const reason=page.locator('[data-staff-workflow-reopen-reason="reopen_review"]');
  const portfolio=page.locator('[data-staff-portfolio-status]');
  const row=id=>page.locator('[data-staff-claim-open="'+id+'"]');
  const browserWrites=()=>events.filter(e=>e.method==='POST'&&e.path===route);
  const startCount=browserWrites().length;
  const args=[agencyId,claim.id];
  const query=async sql=>(await admin.query(sql,args)).rows;
  const record=async()=>(await query('SELECT stage,status,version,workflow_id,workflow_version FROM claims WHERE agency_id=$1 AND id=$2'))[0];
  const audits=()=>query("SELECT id,actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='claim.transitioned' ORDER BY occurred_at,id");
  const links=async()=>(await query(`SELECT client_id,property_id,policy_id,
    ARRAY(SELECT policyholder_id FROM claim_policyholders WHERE agency_id=$1 AND claim_id=$2 ORDER BY policyholder_id) AS holders,
    ARRAY(SELECT id FROM tasks WHERE agency_id=$1 AND claim_id=$2 ORDER BY id) AS tasks,
    ARRAY(SELECT id FROM documents WHERE agency_id=$1 AND claim_id=$2 ORDER BY id) AS documents
    FROM claims WHERE agency_id=$1 AND id=$2`))[0];
  const taskId=randomUUID(),documentId=randomUUID();
  await admin.query("INSERT INTO tasks(id,agency_id,claim_id,title,priority,status,created_by,assignee_membership_id) VALUES($1,$2,$3,'Synthetic archive task','normal','open',$4,$5)",[taskId,agencyId,claim.id,session.principalId,session.membershipId]);
  await admin.query(`INSERT INTO documents(id,agency_id,claim_id,document_type,file_name,media_type,classification,scan_status,status,visibility,created_by)
    VALUES($1,$2,$3,'other','Synthetic archive.pdf','application/pdf','internal','not_uploaded','metadata_only','internal',$4)`,[documentId,agencyId,claim.id,session.principalId]);
  const relationships=await links(),before=await record(),history=await audits();
  assert.equal(relationships.client_id,claim.client_id);assert.equal(relationships.property_id,claim.property_id);
  assert.equal(relationships.policy_id,claim.policy_id);assert.deepEqual(relationships.holders,claim.holders);
  assert.ok(relationships.tasks.includes(taskId));assert.ok(relationships.documents.includes(documentId));
  assert.equal(before.stage,'desk_review');assert.equal(before.status,'open');assert.equal(history.length,1);
  function post(body,version){
    return session.request(route,{method:'POST',headers:{'idempotency-key':randomUUID(),'if-match':'"'+version+'"','content-type':'application/json'},body:JSON.stringify(body)});
  }
  async function grantReopen(enabled){
    const caps=['clients.read','claims.read','claims.write','activity.read',...(enabled?['claims.reopen']:[])];
    const update=await admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[caps,agencyId]);
    assert.equal(update.rowCount,1);
  }
  async function list(status){
    const loaded=page.waitForResponse(res=>{const url=new URL(res.url());return url.pathname==='/v1/claims'&&url.searchParams.get('status')===status;});
    await portfolio.selectOption(status);
    const response=await loaded;assert.equal(response.status(),200);
    const items=(await response.json()).items;
    assert.ok(items.every(item=>item.status===status));
    return items.map(item=>item.id);
  }
  async function home(){await page.reload();await press(page.locator('[data-staff-portfolio-open]'));await row(claim.id).waitFor();}
  async function detail(){await press(row(claim.id));await press(ui('open'));}
  await press(close);await ui('confirm').waitFor();await press(ui('cancel'));
  assert.equal(browserWrites().length,startCount);assert.deepEqual(await record(),before);
  await press(close);await ui('confirm').waitFor();
  // A second editor updates the Claim after the browser validates the command.
  let concurrent;
  await page.route('**'+route,async intercepted=>{
    concurrent=await session.request(root,{method:'PATCH',headers:{'if-match':'"'+before.version+'"','idempotency-key':randomUUID(),'content-type':'application/json'},
      body:JSON.stringify({lossDate:'2026-10-19'})});await intercepted.continue();
  },{times:1});
  const ack=()=>page.waitForResponse(res=>new URL(res.url()).pathname===route&&res.request().method()==='POST');
  const conflict=ack();await press(ui('confirm'));assert.equal((await conflict).status(),412);assert.equal(concurrent.status,200);
  assert.deepEqual(await record(),{...before,version:before.version+1});assert.deepEqual(await audits(),history);
  await press(ui('refresh'));await press(close);
  const closure=ack();await press(ui('confirm'));const closedResponse=await closure;
  assert.equal(closedResponse.status(),200);assert.deepEqual(closedResponse.request().postDataJSON(),{transitionKey:'close_review'});
  const closed={...before,version:before.version+2,stage:'closed',status:'closed'};
  assert.deepEqual(await record(),closed);assert.deepEqual(await links(),relationships);
  const closedHistory=await audits();assert.deepEqual(closedHistory.slice(0,-1),history);
  assert.equal(closedHistory.length,history.length+1);assert.equal(closedHistory.at(-1).actor_id,session.principalId);
  assert.deepEqual(closedHistory.at(-1).changes,{fromPresent:true,keyPresent:true,toPresent:true});
  await home();assert.equal(await portfolio.inputValue(),'');
  const search=page.locator('input[type=search][name=q]');
  const queryText='Synthetic Client A';await search.fill(queryText);await search.press('Enter');await row(claim.id).waitFor();
  const openItems=await list('open');await row(siblingId).waitFor();
  assert.ok(openItems.includes(siblingId));assert.ok(!openItems.includes(claim.id));assert.equal(await row(claim.id).count(),0);
  const closedItems=await list('closed');await row(claim.id).waitFor();
  assert.ok(closedItems.includes(claim.id));assert.ok(!closedItems.includes(siblingId));assert.equal(await row(siblingId).count(),0);
  await page.screenshot({path:path.join(evidence,'archive-closed-portfolio-320.png'),fullPage:true});
  await detail();await ui('refresh').waitFor();
  assert.equal(await reason.count(),0);assert.equal(await reopen.count(),0);
  assert.equal((await post({transitionKey:'reopen_review',reason:requestReason},closed.version)).status,403);
  await grantReopen(true);await press(ui('refresh'));await reason.waitFor();
  assert.equal(await reopen.isDisabled(),true);
  assert.equal((await post({transitionKey:'reopen_review'},closed.version)).status,422);
  await reason.fill(requestReason);await press(reopen);await ui('confirm').waitFor();await press(ui('cancel'));
  assert.deepEqual(await audits(),closedHistory);assert.deepEqual(await record(),closed);
  assert.equal(browserWrites().length,startCount+2);
  await reason.fill(requestReason);await press(reopen);
  const commit=holdWrite(route),sent=page.waitForRequest(req=>new URL(req.url()).pathname===route&&req.method()==='POST');
  await press(ui('confirm'));const command=await sent;
  assert.deepEqual(command.postDataJSON(),{transitionKey:'reopen_review',reason:requestReason});
  assert.equal(command.headers()['if-match'],'"'+closed.version+'"');assert.equal(await commit,200);
  const nonce=command.headers()['idempotency-key'],hash=createHash('sha256').update(nonce).digest('hex');
  const marker=await page.evaluate(slot=>JSON.parse(sessionStorage.getItem(slot)),slot);
  assert.equal(marker.reopen,true);assert.equal(marker.version,closed.version);assert.equal(marker.key,nonce);
  assert.ok(!JSON.stringify(marker).includes(requestReason));
  const saved={...before,version:closed.version+1};
  assert.deepEqual(await record(),saved);assert.deepEqual(await links(),relationships);
  const after=await audits();assert.equal(after.length,closedHistory.length+1);assert.deepEqual(after.slice(0,-1),closedHistory);
  assert.equal(after.at(-1).actor_id,session.principalId);assert.deepEqual(after.at(-1).changes,{fromPresent:true,keyPresent:true,toPresent:true,reasonPresent:true});
  const activity=await session.request(root+'/activity?limit=100');assert.equal(activity.status,200);
  const feed=await activity.json();assert.ok(!JSON.stringify(feed).includes(requestReason));
  assert.deepEqual(feed.items.filter(e=>e.eventType==='claim.transitioned').map(e=>e.id),after.map(e=>e.id).reverse());
  const intentPath=root+'/command-write-intents/transition';
  const ref='?'+new URLSearchParams({clientId:claim.client_id,version:closed.version,reopen:true});
  const receipt=await admin.query('SELECT * FROM claim_command_write_intents WHERE agency_id=$1 AND claim_id=$2 AND key_hash=$3',[agencyId,claim.id,hash]);
  assert.equal(receipt.rowCount,1);assert.equal(receipt.rows[0].state,'committed');assert.equal(receipt.rows[0].requires_reopen,true);
  assert.ok(!JSON.stringify(receipt.rows).includes(requestReason));
  // Return directly to the filtered portfolio that opened this Claim, while its acknowledgement is still outstanding.
  const returned=page.waitForResponse(res=>{
    const url=new URL(res.url());return url.pathname==='/v1/claims'&&url.searchParams.get('q')===queryText&&url.searchParams.get('status')==='closed';
  });
  await press(page.getByRole('button',{name:/Volver a la cartera|Back to portfolio/i}));
  const pageResponse=await returned;assert.equal(pageResponse.status(),200);
  assert.ok(!(await pageResponse.json()).items.some(item=>item.id===claim.id));
  await page.locator('[data-staff-manual-claim-open]').waitFor();
  assert.equal(await portfolio.inputValue(),'closed');assert.equal(await search.inputValue(),queryText);
  assert.equal(await row(claim.id).count(),0);
  const returnedOpen=await list('open');assert.ok(returnedOpen.includes(claim.id));await row(claim.id).waitFor();
  assert.equal(await search.inputValue(),queryText);
  await grantReopen(false);
  const denied=await session.request(intentPath+ref,{headers:{'idempotency-key':nonce}});assert.equal(denied.status,403);
  const boundary=events.length;await home();await detail();await ui('refresh').waitFor();
  assert.equal(await ui('recover').count(),0);assert.equal(await page.evaluate(slot=>JSON.parse(sessionStorage.getItem(slot)).key,slot),nonce);
  await grantReopen(true);await press(ui('refresh'));await press(ui('recover'));
  await page.waitForFunction(slot=>sessionStorage.getItem(slot)===null,slot);await close.waitFor();
  const recovery=events.slice(boundary);
  assert.ok(recovery.every(e=>e.method==='GET'));assert.ok(recovery.some(e=>e.path===intentPath&&e.status===200&&e.keyHash===hash));
  assert.deepEqual(browserWrites().slice(startCount).map(e=>e.status),[412,200,200]);
  assert.deepEqual(await audits(),after);assert.deepEqual(await links(),relationships);assert.deepEqual(await record(),saved);
  assert.ok(!(await page.locator('body').innerText()).includes(requestReason));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(evidence,'archive-reopened-detail-320.png'),fullPage:true});
  await home();const reopenedItems=await list('open');assert.ok(reopenedItems.includes(claim.id));await row(claim.id).waitFor();
  assert.ok(!(await list('closed')).includes(claim.id));
  await grantReopen(false);
  await writeFile(path.join(evidence,'archive-verified.json'),JSON.stringify({bundle,claimId:claim.id,workflowVersion:before.workflow_version,
    closedVersion:closed.version,reopenedVersion:saved.version,conflictStatus:412,missingCapabilityStatus:403,missingReasonStatus:422,
    reopenReceiptAfterRevocationStatus:403,ackRecoveredFromOriginalKey:true,recoveryGetCount:recovery.length,
    activityHistoryVerified:true,oneCloseAudit:true,oneReopenAudit:true,reasonProjection:'presence-only',relationsPreserved:true,documentCoverage:'metadata record and claim link',directReturnPreservedQueryAndStatus:true,viewport:320},null,2));
}
