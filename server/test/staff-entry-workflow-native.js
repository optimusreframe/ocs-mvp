import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';

export const intakeStages=['initial_inspection','desk_review','awaiting_report','closed'].map(key=>({key}));
export const intakeTransitions=[
  {key:'start_review',from:'initial_inspection',to:'desk_review'},
  {key:'require_estimate',from:'initial_inspection',to:'awaiting_report',requiredDocumentTypes:['estimate']},
  {key:'finish_review',from:'desk_review',to:'awaiting_report'},
  {key:'close',from:'initial_inspection',to:'closed'},
];

export async function verifyClaimWorkflow({admin,agencyId,claim,session,page,events,evidence,bundle,setWrite,holdWrite}){
  const root='/v1/claims/'+claim.id,route=root+'/transitions',originalVersion=claim.version;
  const panel=page.locator('[data-staff-claim-workflow]');
  const control=name=>page.locator('[data-staff-workflow-'+name+']');
  const transition=key=>panel.locator('[data-staff-workflow-transition="'+key+'"]');
  const press=async el=>{await el.focus();await el.press('Enter');};
  const writes=()=>events.filter(e=>e.path===route && e.method==='POST');
  const post=(key,version)=>session.request(route,{method:'POST',headers:{'content-type':'application/json',
    'idempotency-key':randomUUID(),'if-match':'"'+version+'"'},body:JSON.stringify({transitionKey:key})});
  const record=async()=>(await admin.query(`SELECT stage,status,version,workflow_id,workflow_version FROM claims
    WHERE id=$1 AND agency_id=$2`,[claim.id,agencyId])).rows[0];
  const audit=async()=>(await admin.query(`SELECT actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_type='claim'
    AND object_id=$2 AND event_type='claim.transitioned' ORDER BY occurred_at,id`,[agencyId,claim.id])).rows;
  const ref={clientId:claim.client_id,version:originalVersion+1,reopen:false};
  await admin.query(`INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions)
    VALUES($1,$2,$3,'published','initial_inspection',$4,$5)`,
    [claim.workflow_id,agencyId,claim.workflow_version+1,JSON.stringify(intakeStages),
      JSON.stringify([{key:'new_only',from:'initial_inspection',to:'awaiting_report'}])]);
  const pinned=await session.request(root+'/workflow');
  assert.equal(pinned.status,200);
  const definition=await pinned.json();
  assert.equal(definition.workflowVersion,claim.workflow_version);
  assert.deepEqual(definition.transitions.map(t=>t.key).sort(),['close','require_estimate','start_review']);
  assert.deepEqual(definition.transitions.find(t=>t.key==='require_estimate').missingDocumentTypes,['estimate']);
  assert.equal((await post('require_estimate',originalVersion)).status,422);
  assert.equal((await post('new_only',originalVersion)).status,409);
  const previous=await record();
  assert.deepEqual(await audit(),[]);
  await press(page.locator('[data-staff-manual-claim-detail="'+claim.id+'"]'));
  async function openPanel(){
    await page.locator('[data-staff-claim-summary="'+claim.id+'"]').waitFor();
    await press(control('open'));await panel.waitFor();
  }
  await openPanel();await transition('start_review').waitFor();
  assert.equal(await transition('require_estimate').isDisabled(),true);
  assert.equal(await transition('new_only').count(),0);
  assert.equal(await transition('close').count(),0);
  await press(transition('start_review'));await control('confirm').waitFor();
  assert.deepEqual(await record(),previous);assert.equal(writes().length,0);
  await page.screenshot({path:path.join(evidence,'workflow-review-320.png'),fullPage:true});
  // Another editor changes the actual Claim after the browser's revalidation, before its first POST reaches the API.
  let concurrentStatus;
  await page.route('**'+route,async request=>{
    const changed=await session.request(root,{method:'PATCH',headers:{'idempotency-key':randomUUID(),'if-match':'"'+originalVersion+'"',
      'content-type':'application/json'},body:JSON.stringify({lossDate:'2026-10-18'})});
    concurrentStatus=changed.status;
    await request.continue();
  },{times:1});
  const conflict=page.waitForResponse(res=>new URL(res.url()).pathname===route && res.request().method()==='POST');
  await press(control('confirm'));assert.equal((await conflict).status(),412);
  assert.equal(concurrentStatus,200);
  assert.deepEqual(await record(),{...previous,version:originalVersion+1});
  assert.deepEqual(await audit(),[]);
  await press(control('refresh'));await press(transition('start_review'));await control('confirm').waitFor();
  // Lose a different command before delivery. Only the explicit future fence may retire this unknown outcome.
  let undelivered;
  await page.route('**'+route,async request=>{
    undelivered=request.request().headers()['idempotency-key'];await request.abort('failed');
  },{times:1});
  await press(control('confirm'));await press(control('refresh'));
  await press(control('recover'));await control('prepare-fence').waitFor();
  const fencePath=root+'/command-write-intents/transition/cancel';
  const fences=()=>events.filter(e=>e.method==='POST'&&e.path===fencePath);
  assert.equal(fences().length,0);
  await press(control('prepare-fence'));await control('confirm-fence').waitFor();
  await press(control('cancel-fence'));assert.equal(fences().length,0);
  await press(control('prepare-fence'));await press(control('confirm-fence'));
  await transition('start_review').waitFor();
  assert.equal(fences().length,1);assert.equal(fences()[0].status,200);
  assert.equal(fences()[0].keyHash,createHash('sha256').update(undelivered).digest('hex'));
  const late=await session.request(route,{method:'POST',headers:{'content-type':'application/json','idempotency-key':undelivered,
    'if-match':'"'+ref.version+'"'},body:JSON.stringify({transitionKey:'start_review'})});
  assert.equal(late.status,409);assert.deepEqual(await record(),{...previous,version:ref.version});assert.deepEqual(await audit(),[]);
  await press(transition('start_review'));await control('confirm').waitFor();
  const committed=holdWrite(route);
  const outbound=page.waitForRequest(req=>new URL(req.url()).pathname===route&&req.method()==='POST');
  await press(control('confirm'));const req=await outbound;
  assert.equal(await committed,200);
  assert.equal(req.headers()['if-match'],'"'+ref.version+'"');
  assert.deepEqual(req.postDataJSON(),{transitionKey:'start_review'});
  const key=req.headers()['idempotency-key'],keyHash=createHash('sha256').update(key).digest('hex');
  const expected={...previous,stage:'desk_review',status:'open',version:originalVersion+2};
  assert.deepEqual(await record(),expected);
  const receipts=(await admin.query(`SELECT kind,expected_version,requires_reopen,state FROM claim_command_write_intents
    WHERE agency_id=$1 AND claim_id=$2 AND actor_id=$3 AND owner_membership_id=$4 AND key_hash=$5`,
    [agencyId,claim.id,session.principalId,session.membershipId,keyHash])).rows;
  assert.deepEqual(receipts,[{kind:'transition',expected_version:ref.version,requires_reopen:false,state:'committed'}]);
  const expectedAudit=[{actor_id:session.principalId,changes:{keyPresent:true,fromPresent:true,toPresent:true}}];
  assert.deepEqual(await audit(),expectedAudit);
  const slot='ocs.claim-command.v2:'+agencyId+':'+session.membershipId+':'+ claim.id;
  const marker=await page.evaluate(slot=>JSON.parse(sessionStorage.getItem(slot)),slot);
  assert.equal(marker.key,key);assert.equal(marker.claimId,claim.id);assert.equal(marker.version,ref.version);
  assert.doesNotMatch(JSON.stringify(marker),/start_review|desk_review|initial_inspection/);
  const purged=await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation='claim.transition' AND idempotency_key=$3",[agencyId,session.principalId,keyHash]);
  assert.equal(purged.rowCount,1);
  await setWrite(false);
  const intentPath=root+'/command-write-intents/transition';
  const denial=await session.request(intentPath+'?'+new URLSearchParams(ref),{headers:{'idempotency-key':key}});
  assert.equal(denial.status,403);assert.equal(Object.hasOwn(await denial.json(),'recordId'),false);
  const recoverStart=events.length;
  await page.reload();await press(page.locator('[data-staff-portfolio-open]'));
  await press(page.locator('[data-staff-claim-open="'+claim.id+'"]'));
  await openPanel();await transition('finish_review').waitFor();
  assert.equal(await transition('finish_review').isDisabled(),true);
  assert.equal(await control('recover').count(),0);
  assert.equal(await control('confirm').count(),0);
  assert.equal(await page.evaluate(slot=>JSON.parse(sessionStorage.getItem(slot)).key,slot),key);
  await setWrite(true);
  await page.reload();await press(page.locator('[data-staff-portfolio-open]'));
  await press(page.locator('[data-staff-claim-open="'+claim.id+'"]'));
  await openPanel();await press(control('recover'));
  await page.waitForFunction(slot=>sessionStorage.getItem(slot)===null,slot);
  await transition('finish_review').waitFor();
  const recovery=events.slice(recoverStart);
  assert.ok(recovery.every(e=>e.method==='GET'));
  assert.ok(recovery.some(e=>e.keyHash===keyHash && e.path===intentPath && e.status===200));
  assert.ok(recovery.some(e=>e.path===root+'/workflow' && e.status===200));
  assert.deepEqual(await record(),expected);assert.deepEqual(await audit(),expectedAudit);
  assert.deepEqual(writes().map(e=>e.status),[412,200]);assert.notEqual(writes()[0].keyHash,keyHash);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(evidence,'workflow-recovered-320.png'),fullPage:true});
  await writeFile(path.join(evidence,'workflow-verified.json'),JSON.stringify({bundle,claimId:claim.id,
    workflowId:definition.workflowId,pinnedVersion:definition.workflowVersion,newerVersion:definition.workflowVersion+1,
    missingEstimateStatus:422,unavailableTransitionStatus:409,stalePostStatus:412,committedPostStatus:200,
    unknownFencedWithExplicitConfirmation:true,lateOriginalPostStatus:409,expiredSnapshotPurged:true,originalReceiptRecovered:true,withdrawnCapabilityStatus:403,recoveryGetCount:recovery.length,
    transitionAuditCount:expectedAudit.length,final:expected,viewport:320},null,2));
}
