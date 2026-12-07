import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);

test('Dedicated portfolio isolates adjacent claims and assigns only to a currently eligible member with a durable receipt',{timeout:210000},async t=>{
  const {page,session,origin,bundle,hashes,events,errors,external,fixture,holdRead,holdWrite,reserveReadWindow}=await createStaffBrowserFixture(t,evidence);
  const a=ids.claim,b='d2315000-0000-4000-8000-000000000004',base=id=>'/v1/claims/'+id;
  const full=['claims.read','claims.write','claims.assign','clients.read','tasks.read','documents.read','activity.read'];
  const access=values=>admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[values,ids.agency]);
  await access(full);
  const other=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin});
  t.after(()=>other.close());
  await admin.query("UPDATE agency_access_policies SET claim_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await admin.query("UPDATE agency_role_capabilities SET capabilities=array_remove(capabilities,'claims.read'),version=version+1 WHERE agency_id=$1 AND role='accounting'",[ids.agency]);
  async function member(role,label){
    const user=randomUUID(),id=randomUUID();await admin.query('INSERT INTO auth_principals(id) VALUES($1)',[user]);
    await admin.query("INSERT INTO memberships(id,agency_id,user_id,display_label,role,status) VALUES($1,$2,$3,$4,$5,'active')",[id,ids.agency,user,label,role]);return id;
  }
  const eligible=await member('adjuster','Synthetic eligible'),expired=await member('adjuster','Synthetic expired'),deniedRole=await member('accounting','Synthetic denied');
  for(const [id,days] of [[eligible,20],[expired,-1]]){
    await admin.query("INSERT INTO adjuster_licenses(id,agency_id,membership_id,region,status,valid_from,expires_at) VALUES($1,$2,$3,'FL','active',CURRENT_DATE-40,CURRENT_DATE+$4::int)",[randomUUID(),ids.agency,id,days]);
  }
  await admin.query(`WITH people AS (INSERT INTO auth_principals(id)
    SELECT gen_random_uuid() FROM generate_series(1,52) RETURNING id), listed AS (SELECT id,row_number() OVER(ORDER BY id) AS n FROM people)
    INSERT INTO memberships(id,agency_id,user_id,display_label,role,status)
    SELECT ('ffffeeee-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,$1,id,'Synthetic paged member '||n,'agency_admin','active' FROM listed`,[ids.agency]);
  const tasks={};for(const [id,label,creator] of [[a,'A',other.principalId],[b,'B',session.principalId]]){
    await admin.query("UPDATE claims SET claim_number=$3,region='FL',stage='review',created_by=$4,assignee_membership_id=$5 WHERE agency_id=$1 AND id=$2",[ids.agency,id,'SYN-ASSIGN-'+label,creator,session.membershipId]);
    tasks[id]=randomUUID();
    await admin.query("INSERT INTO tasks(id,agency_id,claim_id,title,assignee_membership_id,created_by,due_at,priority,status) VALUES($1,$2,$3,$4,$5,$6,now(),'normal','open')",[tasks[id],ids.agency,id,'Synthetic task '+label,session.membershipId,session.principalId]);
  }
  const docTitle='Synthetic document B.pdf';
  await admin.query("INSERT INTO documents(id,agency_id,claim_id,document_type,file_name,media_type,classification,scan_status,status,visibility,created_by) VALUES($1,$2,$3,'other',$4,'application/pdf','internal','not_uploaded','metadata_only','internal',$5)",[randomUUID(),ids.agency,b,docTitle,session.principalId]);
  const dbRows=async(sql)=> (await admin.query(sql,[ids.agency,[a,b]])).rows;
  const relationships=async()=>({
    claims:await dbRows('SELECT id,client_id,policy_id,property_id,workflow_id,workflow_version,stage,status FROM claims WHERE agency_id=$1 AND id=ANY($2::uuid[]) ORDER BY id'),
    tasks:await dbRows('SELECT to_jsonb(t) AS row FROM tasks t WHERE agency_id=$1 AND claim_id=ANY($2::uuid[]) ORDER BY id'),
    holders:await dbRows('SELECT claim_id,policyholder_id FROM claim_policyholders WHERE agency_id=$1 AND claim_id=ANY($2::uuid[]) ORDER BY claim_id,policyholder_id'),
    docs:await dbRows('SELECT claim_id,id,policyholder_id,visibility_revision,content_version FROM documents WHERE agency_id=$1 AND claim_id=ANY($2::uuid[]) ORDER BY id')});
  const links=await relationships();assert.ok(links.tasks.length>=2&&links.holders.length>=2&&links.docs.length>=2);
  const assignments=()=>dbRows("SELECT id,object_id,actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=ANY($2::uuid[]) AND event_type='claim.assigned' ORDER BY occurred_at,id");
  const initialAudits=await assignments();
  const record=async id=>(await admin.query('SELECT version,assignee_membership_id FROM claims WHERE agency_id=$1 AND id=$2',[ids.agency,id])).rows[0];
  const send=(id,member,version,key=randomUUID())=>session.request(base(id)+'/assignments',{method:'POST',headers:{'content-type':'application/json','idempotency-key':key,'if-match':'"'+version+'"'},body:JSON.stringify({assigneeMembershipId:member})});
  const press=async l=>{await l.focus();await l.press('Enter');},sel=name=>page.locator('[data-staff-'+name+']');
  const act=name=>sel('claim-assign-'+name),choice=id=>page.locator('[data-staff-claim-assign-choice="'+id+'"]');
  const row=id=>page.locator('[data-staff-claim-open="'+id+'"]'),summary=id=>page.locator('[data-staff-claim-summary="'+id+'"]');
  const wire=(method,path)=>page.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname===path);
  const tasksButton=page.getByRole('button',{name:'Tareas del expediente',exact:true}),docsButton=page.getByRole('button',{name:'Documentos del expediente',exact:true});
  async function open(id,fromProfile=false){if(fromProfile)await press(sel('portfolio-open'));await press(row(id));await summary(id).waitFor();}
  async function refresh(id){const done=wire('GET',base(id)+'/summary');await press(sel('claim-refresh'));assert.equal((await done).status(),200);await summary(id).waitFor();}
  async function enter(id,owner){await press(act('open'));await press(choice(owner));await act('confirm').waitFor();}
  await page.goto(origin);await open(a,true);await press(tasksButton);
  const taskA=page.locator('[data-staff-claim-task-open="'+tasks[a]+'"]');await taskA.waitFor();const old=await taskA.elementHandle();
  const held=holdRead('/v1/tasks');await press(tasksButton);assert.equal(await held.received,200);
  try{await press(sel('claim-back-portfolio'));await open(b);}finally{held.release();}
  await press(tasksButton);
  const taskB=page.locator('[data-staff-claim-task-open="'+tasks[b]+'"]');await taskB.waitFor();
  const offset=events.length;await old.evaluate(n=>n.click());await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  assert.ok(!events.slice(offset).some(e=>e.path===base(a)+'/summary'||e.path==='/v1/tasks/'+tasks[a]||e.method!=='GET'));
  assert.equal(await taskA.count(),0);await summary(b).waitFor();assert.equal(await summary(a).count(),0);
  await access(full.filter(c=>c!=='tasks.read'));await refresh(b);assert.equal(await tasksButton.count(),0);assert.equal(await taskB.count(),0);
  await access(full);await refresh(b);
  await press(docsButton);await page.getByText(docTitle,{exact:false}).waitFor();
  const lateDoc=holdRead(base(b)+'/documents'),docStart=events.length;
  try{
    await press(page.getByRole('button',{name:'Actualizar documentos',exact:true}));assert.equal(await lateDoc.received,200);
    await access(full.filter(c=>c!=='documents.read'));
  }finally{lateDoc.release();}
  await page.getByText('No se pudo verificar la lista de documentos.',{exact:true}).waitFor();
  assert.equal(await page.getByText(docTitle,{exact:false}).count(),0);await summary(b).waitFor();
  await press(tasksButton);await taskB.waitFor();assert.equal(await summary(a).count(),0);
  assert.ok(events.slice(docStart).every(e=>e.method==='GET'));
  await refresh(b);assert.equal(await docsButton.count(),0);assert.equal(await page.getByText(docTitle,{exact:false}).count(),0);
  await press(tasksButton);await taskB.waitFor();
  await access(full.filter(c=>c!=='claims.assign'));await refresh(b);assert.equal(await act('open').count(),0);await sel('claim-edit-open').waitFor();
  assert.equal((await session.request(base(b)+'/assignees')).status,403);
  assert.equal((await send(b,eligible,(await record(b)).version)).status,403);
  await access(full.filter(c=>c!=='claims.write'));await refresh(b);assert.equal(await sel('claim-edit-open').count(),0);await act('open').waitFor();
  const flow=wire('GET',base(b)+'/workflow');await press(sel('workflow-open'));assert.equal((await flow).status(),200);
  await sel('workflow-refresh').waitFor();assert.equal(await page.locator('[data-staff-workflow-transition]:enabled,[data-staff-workflow-close]:enabled').count(),0);
  const start=await record(b),list=wire('GET',base(b)+'/assignees');
  await press(act('open'));const eligiblePage=await (await list).json();
  assert.ok(eligiblePage.items.some(m=>m.membershipId===eligible&&m.role==='adjuster'));
  for(const [id,status] of [[expired,409],[deniedRole,422]]){
    assert.ok(!eligiblePage.items.some(m=>m.membershipId===id));assert.equal(await choice(id).count(),0);
    assert.equal((await send(b,id,start.version)).status,status);
  }
  assert.deepEqual(await record(b),start);assert.deepEqual(await assignments(),initialAudits);
  assert.ok(eligiblePage.nextCursor);
  const later=wire('GET',base(b)+'/assignees');await press(act('next'));const nextPage=await (await later).json();
  assert.ok(nextPage.items.length>0&&!nextPage.nextCursor);
  const paged=nextPage.items.at(-1);assert.ok(!eligiblePage.items.some(row=>row.membershipId===paged.membershipId));
  await press(choice(paged.membershipId));await act('confirm').waitFor();await press(act('back'));
  await press(choice(eligible));await act('confirm').waitFor();
  await admin.query("UPDATE adjuster_licenses SET version=version+1,expires_at=CURRENT_DATE-1 WHERE agency_id=$1 AND membership_id=$2",[ids.agency,eligible]);
  await press(act('confirm'));await act('refresh').waitFor();
  assert.deepEqual(await record(b),start);assert.ok(!events.some(e=>e.method==='POST'));
  await admin.query("UPDATE adjuster_licenses SET version=version+1,expires_at=CURRENT_DATE+20 WHERE agency_id=$1 AND membership_id=$2",[ids.agency,eligible]);
  await press(act('refresh'));
  await press(choice(eligible));await act('confirm').waitFor();
  const target=base(b)+'/assignments',intent=base(b)+'/command-write-intents/assign';
  let capture,mode=null;const beforeDispatch=Promise.withResolvers();
  await page.route(origin+target,async route=>{
    const req=route.request();capture={key:req.headers()['idempotency-key'],version:Number(req.headers()['if-match'].replaceAll('"','')),body:req.postDataJSON()};
    if(mode==='before'){beforeDispatch.resolve(capture);return route.abort('failed');}
    if(mode==='stale'){mode=null;const response=await other.request(base(b),{method:'PATCH',headers:{'content-type':'application/json','idempotency-key':randomUUID(),'if-match':'"'+capture.version+'"'},body:JSON.stringify({lossType:'hurricane'})});assert.equal(response.status,200);}
    return route.continue();
  });
  const lost=holdWrite(target);await press(act('confirm'));assert.equal(await lost,200);
  assert.deepEqual(capture.body,{assigneeMembershipId:eligible});assert.equal(capture.version,start.version);
  const committed={version:start.version+1,assignee_membership_id:eligible};assert.deepEqual(await record(b),committed);
  await page.reload();await open(b,true);await press(act('open'));const recoveryStart=events.length,ack=wire('GET',intent);await press(act('recover'));
  assert.equal((await (await ack).json()).state,'committed');await act('saved').waitFor();assert.ok(events.slice(recoveryStart).every(e=>e.method==='GET'));
  const after=await assignments();assert.equal(after.length,initialAudits.length+1);assert.equal(after.at(-1).actor_id,session.principalId);assert.deepEqual(after.at(-1).changes,{assigneeMembershipId:eligible});
  await reserveReadWindow(70);
  await press(act('refresh'));await press(choice(other.membershipId));mode='stale';
  const stale=wire('POST',target);await press(act('confirm'));assert.equal((await stale).status(),412);
  assert.deepEqual(await record(b),{...committed,version:committed.version+1});assert.deepEqual(await assignments(),after);
  await press(act('refresh'));await press(choice(other.membershipId));mode='before';await press(act('confirm'));const original=await beforeDispatch.promise;mode=null;
  await page.reload();await open(b,true);await press(act('open'));const pending=wire('GET',intent);await press(act('recover'));
  assert.equal((await (await pending).json()).state,'unknown');
  await press(act('prepare-fence'));const fence=wire('POST',intent+'/cancel');await press(act('confirm-fence'));assert.equal((await (await fence).json()).state,'cancelled');await act('saved').waitFor();
  assert.equal((await send(b,other.membershipId,original.version,original.key)).status,409);assert.deepEqual(await assignments(),after);
  await press(sel('claim-back-portfolio'));await open(a);
  const earlier=await record(a);await enter(a,eligible);
  const assignA=base(a)+'/assignments',scope=session.membershipId;
  const currentSlot='ocs.claim-command.v2:'+ids.agency+':'+scope+':'+a,legacySlot='ocs.claim-command.v1:'+ids.agency+':'+scope;
  const handoff=page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname===assignA);
  const discarded=holdWrite(assignA);await press(act('confirm'));assert.equal(await discarded,200);
  const sent=await handoff,originalKey=sent.headers()['idempotency-key'];assert.equal(sent.headers()['if-match'],'"'+earlier.version+'"');
  const originalMarker=await page.evaluate(({currentSlot,legacySlot})=>{
    const raw=sessionStorage.getItem(currentSlot);if(!raw)return null;
    sessionStorage.setItem(legacySlot,raw);sessionStorage.removeItem(currentSlot);return raw;
  },{currentSlot,legacySlot});
  assert.ok(originalMarker,'Fresh assignment retained a claim-scoped marker');
  assert.ok(JSON.parse(originalMarker).key===originalKey);assert.equal(JSON.parse(originalMarker).claimId,a);
  await page.reload();await press(sel('portfolio-open'));await row(b).waitFor();assert.equal(await row(a).count(),0);
  assert.equal((await session.request(base(a)+'/summary')).status,404);assert.equal((await session.request(base(a)+'/assignees')).status,404);
  const retiredIntent=base(a)+'/command-write-intents/assign?'+new URLSearchParams({clientId:ids.client,version:String(earlier.version),reopen:'false'});
  assert.equal((await session.request(retiredIntent,{headers:{'idempotency-key':originalKey}})).status,404);
  const unchangedMarker=async()=>assert.ok(await page.evaluate(({legacySlot,originalMarker})=>sessionStorage.getItem(legacySlot)===originalMarker,{legacySlot,originalMarker}));
  await unchangedMarker();assert.deepEqual(await record(a),{version:earlier.version+1,assignee_membership_id:eligible});
  await reserveReadWindow(100);
  await access(full);const bStart=events.length;
  await open(b);await press(sel('claim-edit-open'));await page.locator('[data-staff-claim-edit-field="lossType"]').waitFor();
  await press(sel('workflow-open'));await sel('workflow-refresh').waitFor();
  const move=page.locator('[data-staff-workflow-transition]:enabled,[data-staff-workflow-close]:enabled').first();
  await press(move);await sel('workflow-confirm').waitFor();await press(sel('workflow-cancel'));
  await enter(b,other.membershipId);const bAck=wire('POST',target);await press(act('confirm'));assert.equal((await bAck).status(),200);await act('saved').waitFor();
  await summary(b).waitFor();assert.equal(await summary(a).count(),0);await unchangedMarker();
  assert.ok(events.slice(bStart).every(e=>!e.path.startsWith(base(a))));assert.deepEqual(await relationships(),links);
  const complete=await assignments();assert.equal(complete.length,initialAudits.length+3);
  assert.deepEqual(complete.slice(-3).map(r=>[r.object_id,r.actor_id,r.changes]),[[b,eligible],[a,eligible],[b,other.membershipId]].map(([id,owner])=>[id,session.principalId,{assigneeMembershipId:owner}]));
  await admin.query("UPDATE agency_access_policies SET claim_scope='agency_wide',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await press(sel('claim-back-portfolio'));await open(a);
  await press(sel('claim-edit-open'));await sel('claim-edit-refresh').waitFor();assert.equal(await page.locator('[data-staff-claim-edit-field]').count(),0);
  await press(sel('workflow-open'));await sel('workflow-refresh').waitFor();assert.equal(await move.count(),0);
  await press(act('open'));const restoring=wire('GET',base(a)+'/command-write-intents/assign');await press(act('recover'));const restored=await restoring;
  assert.ok(restored.request().headers()['idempotency-key']===originalKey);assert.equal((await restored.json()).state,'committed');await act('saved').waitFor();
  assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),legacySlot),null);
  assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),currentSlot),null);
  // B is still in scope. Remove only claims.read after PostgreSQL has returned a
  // 200 for B during confirmation; the browser must discard that old projection.
  await reserveReadWindow(45);
  await press(sel('claim-back-portfolio'));await open(b);await enter(b,eligible);
  const oldConfirm=await act('confirm').elementHandle(),beforeRevocation=events.length,priorB=await record(b);
  const lateB=holdRead(base(b)+'/summary');
  try{
    await press(act('confirm'));assert.equal(await lateB.received,200);
    await access(full.filter(cap=>cap!=='claims.read'));
  }finally{lateB.release();}
  await page.getByText('No se pudo verificar el acceso a estos expedientes. Vuelve a buscar.',{exact:true}).waitFor();
  const probe=await session.request(base(b)+'/summary');assert.equal(probe.status,403);
  const noRead=await session.request('/v1/agency/my-capabilities');
  assert.equal(noRead.status,200);const remaining=(await noRead.json()).capabilities;
  assert.ok(!remaining.includes('claims.read')&&full.filter(cap=>cap!=='claims.read').every(cap=>remaining.includes(cap)));
  assert.equal(await page.locator('[data-staff-claim-summary],[data-staff-claim-assign],[data-staff-claim-edit-open],[data-staff-claim-assign-open],[data-staff-workflow-open],[data-staff-claim-task-open],[data-staff-claim-refresh]').count(),0);
  assert.equal(await docsButton.count(),0);assert.equal(await tasksButton.count(),0);
  const visible=await page.locator('body').innerText();
  for(const value of ['SYN-ASSIGN-B','Synthetic eligible',docTitle,'Synthetic task B'])assert.ok(!visible.includes(value));
  const staleStart=events.length;await oldConfirm.evaluate(n=>{n.click();n.focus();});
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  assert.ok(await oldConfirm.evaluate(n=>!n.isConnected&&document.activeElement!==n));
  assert.equal(events.length,staleStart);assert.ok(events.slice(beforeRevocation).every(event=>event.method==='GET'));
  assert.deepEqual(await record(b),priorB);
  assert.deepEqual(await assignments(),complete);assert.deepEqual(await relationships(),links);
  assert.deepEqual(events.filter(e=>e.method!=='GET').map(e=>[e.path,e.status]),[[target,200],[target,412],[intent+'/cancel',200],[assignA,200],[target,200]]);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(fixture.providerCalls,0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await writeFile(path.join(evidence,'assignment-verified.json'),JSON.stringify({bundle,hashes,claimA:a,claimB:b,
    delayedAResultDiscarded:true,retiredAActionInert:true,
    adjacentClaimCoverage:{chromiumHeldReads:['tasks'],domHeldReads:['tasks','documents','workflow','edit','assignment']},
    selectiveDocumentRevocationB:{heldPageResponse:200,oldFilenameWithdrawn:true,summaryRetained:true,taskBReadable:true,mutations:0},
    explicitReadRevocationB:{heldSummaryResponse:200,deniedSummary:probe.status,otherCapabilitiesPreserved:true,reviewAndClaimWithdrawn:true,staleConfirmationInert:true,mutations:0},
    selectivePanelAuthority:['tasks.read','documents.read','claims.assign','claims.write'],
    assignmentWithoutClaimWrite:true,eligibleMember:eligible,secondPageReviewed:true,eligibilityWithdrawnAtConfirmation:true,expiredLicenseRejected:409,unreadableRoleRejected:422,staleVersion:412,
    lostAckRecoveredByGet:true,lateFencedPost:409,scopeLostAfterHandoff:404,assignmentAudits:3,legacyARecoveredByOriginalNonce:true,claimBIndependent:true,sameClaimPeersBlocked:true,
    unchangedRelationships:{tasks:links.tasks.length,documents:links.docs.length,policyholders:links.holders.length},reads:events.filter(e=>e.method==='GET').length,writes:5},null,2));
});
