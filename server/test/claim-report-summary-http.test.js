import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {fixture,admin} from './staff-shared-view-api-fixture.js';
const openApi=parse(readFileSync(new URL('../openapi.yaml',import.meta.url),'utf8')),ajv=new Ajv2020({strict:false,allErrors:true});addFormats(ajv);ajv.addSchema({$id:'urn:ocs:report-contract',components:{schemas:openApi.components.schemas}});const validate=ajv.getSchema('urn:ocs:report-contract#/components/schemas/ClaimReportSummary');
const path='/v1/reports/claims/summary';
async function reportFixture(t){
 const h=await fixture(t,{seedViews:false}),a=h.actors,workflow=randomUUID(),clients=[],properties=[];
 await admin.query("INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions) VALUES($1,$2,1,'published','intake',$3,$4)",[workflow,h.agency,JSON.stringify([{key:'intake'},{key:'closed'}]),JSON.stringify([{key:'close',from:'intake',to:'closed'}])]);
 for(const[creator,status]of[[a['adjuster-a'],'active'],[a['assistant-a'],'active'],[a['admin-a'],'deleted']]){
  const client=randomUUID(),property=randomUUID();clients.push(client);properties.push(property);
  await admin.query('INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,$3,$4,$5)',[client,h.agency,'Synthetic PRIVATE report client',status,creator.id]);
  await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'Synthetic PRIVATE Way','Synthetic','FL','32801','active')",[property,h.agency,client]);
 }
 async function seed({client=0,creator='admin-a',assignee=null,status='open',loss='fire',region='FL',created='2026-01-01T00:00:00Z'}={}){
  const id=randomUUID();await admin.query("INSERT INTO claims(id,agency_id,client_id,property_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by,assignee_membership_id,created_at) VALUES($1,$2,$3,$4,$5,'2020-06-15',$6,$7,$8,$9,1,$10,$11,$12)",[id,h.agency,clients[client],properties[client],loss,region,status==='closed'?'closed':'intake',status,workflow,a[creator].id,assignee?a[assignee].membershipId:null,created]);return id;
 }
 const ids=[];
 ids.push(await seed({assignee:'adjuster-a'}));
 ids.push(await seed({creator:'adjuster-a',status:'closed',loss:'wind',region:'GA',created:'2026-01-31T23:59:59.999999Z'}));
 ids.push(await seed({client:1,creator:'assistant-a',loss:'water',created:'2026-01-15T12:00:00Z'}));
 ids.push(await seed({client:2,loss:'mold',region:'NY'}));
 ids.push(await seed({created:'2026-02-01T00:00:00Z'}));
 ids.push(await seed({loss:'other',created:'2025-12-31T23:59:59.999999Z'}));
 h.setActor(a['admin-a']);const origin=await h.app.listen({host:'127.0.0.1',port:0});
 const get=async(query='',who='admin-a')=>{h.setActor(a[who]);const r=await fetch(origin+path+query);const body=await r.json();if(r.status===200){assert.equal(validate(body),true,JSON.stringify(validate.errors));assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(body.totalCount,body.statusCounts.open+body.statusCounts.closed);assert.equal(body.totalCount,Object.values(body.lossTypeCounts).reduce((a,b)=>a+b,0));assert.equal(body.totalCount,body.regionCounts.reduce((a,b)=>a+b.count,0));}return{status:r.status,body,r}};
 return{h,a,workflow,clients,properties,ids,origin,get,seed};
}
async function ledger(agency){return (await admin.query("SELECT (SELECT count(*)::int FROM audit_events WHERE agency_id=$1) AS audit,(SELECT count(*)::int FROM idempotency_records WHERE agency_id=$1) AS idem,(SELECT count(*)::int FROM claim_exports WHERE agency_id=$1) AS exports,(SELECT count(*)::int FROM claim_export_jobs WHERE agency_id=$1) AS jobs",[agency])).rows[0]}
const dates='?fromDate=2026-01-01&toDate=2026-01-31';
test('Claim reporting summary uses only authorized tenant records and leaves all write ledgers unchanged',async t=>{
 const f=await reportFixture(t),foreign=await reportFixture(t),before=await ledger(f.h.agency),r=await f.get();assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.totalCount,5);assert.deepEqual(r.body.statusCounts,{open:4,closed:1});assert.deepEqual(r.body.lossTypeCounts,{water:1,mold:0,wind:1,hurricane:0,fire:2,other:1});assert.deepEqual(r.body.regionCounts,[{region:'FL',count:4},{region:'GA',count:1}]);assert.equal(r.body.dateBasis,'created_at_utc');assert.equal(r.body.source,'tenant_api');assert.deepEqual(r.body.appliedFilters,{fromDate:null,toDate:null,assigneeMembershipId:null,lossType:null,region:null});assert.ok(Date.parse(r.body.generatedAt)<=Date.now());assert.doesNotMatch(JSON.stringify(r.body),/PRIVATE|"(?:clientId|claimId|membershipId|downloadUrl|contact|policy|mortgage|createdBy)"/i);assert.deepEqual(await ledger(f.h.agency),before);assert.equal((await foreign.get()).body.totalCount,5);
 const reduced=await f.get('','adjuster-a');assert.equal(reduced.status,200);assert.equal(reduced.body.totalCount,2);assert.deepEqual(reduced.body.statusCounts,{open:1,closed:1});assert.equal((await f.get('','assistant-a')).body.totalCount,1);
});
test('Claim report UTC creation dates and combined filters reconcile with the existing private export writer',async t=>{
 const f=await reportFixture(t),r=await f.get(dates);assert.equal(r.status,200);assert.equal(r.body.totalCount,3);assert.equal((await f.get(dates+'&region=GA&lossType=wind')).body.totalCount,1);assert.equal((await f.get(dates+'&assigneeMembershipId='+f.a['adjuster-a'].membershipId)).body.totalCount,1);assert.equal((await f.get('?fromDate=2020-06-01&toDate=2020-06-30')).body.totalCount,0,'loss dates do not define this report period');
 f.h.setActor(f.a['admin-a']);const exportResponse=await fetch(f.origin+'/v1/exports/claims',{method:'POST',headers:{'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify({fromDate:'2026-01-01',toDate:'2026-01-31'})});const exported=await exportResponse.json();assert.equal(exportResponse.status,201,JSON.stringify(exported));assert.equal(exported.rowCount,r.body.totalCount);assert.deepEqual(exported.appliedFilters,r.body.appliedFilters);assert.equal(exported.externalServices,false);
});
test('Claim report empty and inaccessible assignee filters never grant records or enumerate membership',async t=>{
 const f=await reportFixture(t),foreign=await reportFixture(t);
 for(const query of ['?region=ZZ','?assigneeMembershipId='+randomUUID(),'?assigneeMembershipId='+foreign.a['admin-a'].membershipId]){const r=await f.get(query,'adjuster-a');assert.equal(r.status,200);assert.equal(r.body.totalCount,0);assert.deepEqual(r.body.regionCounts,[]);assert.ok(Object.values(r.body.lossTypeCounts).every(n=>n===0));}
});
test('Claim report rejects invalid date pairs, ranges and unsupported filters at the HTTP boundary',async t=>{
 const f=await reportFixture(t);
 for(const q of ['?fromDate=2026-01-01','?fromDate=2026-02-30&toDate=2026-03-01','?fromDate=2026-02-01&toDate=2026-01-01','?fromDate=2024-01-01&toDate=2026-01-01','?lossType=alien','?region=fl','?assigneeMembershipId=not-a-uuid','?claimId='+f.ids[0],'?limit=1','?region=FL&region=GA'])assert.equal((await f.get(q)).status,400,q);
 assert.equal((await f.get('?fromDate=2024-02-29&toDate=2025-03-01')).status,200,'valid leap day with a 366-day distance is allowed');
});
test('Claim report current capabilities and scope are enforced without widening default Accounting access',async t=>{
 const f=await reportFixture(t);assert.equal((await f.get('','accounting-a')).status,403);await admin.query("UPDATE agency_role_capabilities SET capabilities=array_remove(capabilities,'claims.read'),version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);assert.equal((await f.get('','adjuster-a')).status,403);
 await admin.query("UPDATE agency_role_capabilities SET capabilities=array_append(capabilities,'claims.read'),version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);await admin.query("UPDATE claims SET assignee_membership_id=NULL WHERE agency_id=$1 AND id=$2",[f.h.agency,f.ids[0]]);assert.equal((await f.get('','adjuster-a')).body.totalCount,1,'fresh scope excludes the unassigned Claim created by another actor');
});
test('Claim report rechecks capabilities, Admin membership, agency and principal after the admission decision',async t=>{
 for(const scenario of ['capability','admin membership','admin agency','admin principal']){
  const f=await reportFixture(t),who=scenario==='capability'?'adjuster-a':'admin-a';f.h.setActor(f.a[who]);
  // The first COMMIT follows the complete onRequest authorization decision.
  // Holding set_config would only test admission, not the route's recheck.
  const held=f.h.hold('COMMIT'),pending=fetch(f.origin+path);await held.ready;
  try{
   assert.ok(f.h.queries.some(sql=>sql.includes('FROM memberships m JOIN agencies a')),'admission already read the active membership');
   if(scenario==='capability')await admin.query("UPDATE agency_role_capabilities SET capabilities=array_remove(capabilities,'claims.read'),version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);
   else if(scenario==='admin membership')await admin.query("UPDATE memberships SET status='suspended' WHERE agency_id=$1 AND id=$2",[f.h.agency,f.a[who].membershipId]);
   else if(scenario==='admin agency')await admin.query("UPDATE agencies SET status='suspended' WHERE id=$1",[f.h.agency]);
   else await admin.query("UPDATE auth_principals SET status='suspended' WHERE id=$1",[f.a[who].id]);
  }finally{held.release()}
  const r=await pending;assert.equal(r.status,scenario==='capability'?403:401,scenario);assert.doesNotMatch(await r.text(),/totalCount|PRIVATE/);assert.equal(f.h.queries.some(sql=>sql.includes('/* claim-report-summary */')),false,'no aggregate executes after authority is lost');
 }
});
test('Claim report counts more than one thousand Claims without export truncation',async t=>{
 const f=await reportFixture(t);await admin.query("INSERT INTO claims(id,agency_id,client_id,property_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by) SELECT gen_random_uuid(),$1,$2,$3,'hurricane','2020-01-01','TX','intake','open',$4,1,$5 FROM generate_series(1,1001)",[f.h.agency,f.clients[0],f.properties[0],f.workflow,f.a['admin-a'].id]);const before=await ledger(f.h.agency),r=await f.get('?region=TX');assert.equal(r.status,200);assert.equal(r.body.totalCount,1001);assert.equal(r.body.lossTypeCounts.hurricane,1001);assert.deepEqual(await ledger(f.h.agency),before);
});
test('Claim report totals and all breakdowns describe one SQL snapshot during a concurrent change',async t=>{
 const f=await reportFixture(t);f.h.setActor(f.a['admin-a']);const held=f.h.hold('/* claim-report-summary */'),pending=fetch(f.origin+path+dates);await held.ready;try{await admin.query("UPDATE claims SET status='closed',stage='closed',loss_type='wind',region='GA' WHERE agency_id=$1 AND id=$2",[f.h.agency,f.ids[0]])}finally{held.release()}const first=await pending,body=await first.json();assert.equal(first.status,200,JSON.stringify(body));assert.equal(validate(body),true,JSON.stringify(validate.errors));assert.deepEqual(body.statusCounts,{open:2,closed:1});assert.equal(body.lossTypeCounts.fire,1);assert.deepEqual(body.regionCounts,[{region:'FL',count:2},{region:'GA',count:1}]);const fresh=await f.get(dates);assert.deepEqual(fresh.body.statusCounts,{open:1,closed:2});assert.equal(fresh.body.lossTypeCounts.fire,0);assert.deepEqual(fresh.body.regionCounts,[{region:'FL',count:1},{region:'GA',count:2}]);
});
test('Claim report accepts only current Staff session cookies and never calls an external identity provider',async t=>{
 const [{buildApp},{createOpaqueSessionToken},{pool}]=await Promise.all([import('../app.js'),import('../auth/session-cookie.js'),import('./staff-shared-view-api-fixture.js')]);const f=await reportFixture(t),actor=f.a['adjuster-a'],issuer='https://report-id.example.invalid',appOrigin='https://report-app.example.invalid',subject='synthetic-'+randomUUID(),session=createOpaqueSessionToken();let idpCalls=0;
 await admin.query("INSERT INTO auth_identity_bindings(issuer,subject,principal_id,status,verified_at) VALUES($1,$2,$3,'active',clock_timestamp())",[issuer,subject,actor.id]);await admin.query("INSERT INTO auth_sessions(session_hash,issuer,subject,principal_id,purpose,expires_at,authenticated_at,authenticated_acr,authenticated_amr) VALUES($1,$2,$3,$4,'staff',clock_timestamp()+interval '1 hour',clock_timestamp(),'synthetic-mfa',ARRAY['mfa'])",[session.tokenHash,issuer,subject,actor.id]);
 const app=await buildApp({pool,documentRoot:process.env.OCS_LOCAL_DOCUMENT_ROOT,globalRateLimitMax:10000,oidcAuth:{issuer,clientId:'synthetic-report',authorizationEndpoint:issuer+'/authorize',tokenEndpoint:issuer+'/token',jwksUri:issuer+'/jwks',redirectUri:appOrigin+'/v1/auth/oidc/callback',appOrigin,cookieKey:Buffer.alloc(32,61),requiredAcr:'synthetic-mfa',requiredAmr:['mfa'],fetchImpl:async()=>{idpCalls++;throw Error('External IdP calls are not authorized')}}});t.after(()=>app.close());const address=await app.listen({host:'127.0.0.1',port:0}),headers={'x-ocs-agency-id':f.h.agency,cookie:'__Host-ocs_session='+session.token};
 const before=await ledger(f.h.agency),positive=await fetch(address+path,{headers}),body=await positive.json();assert.equal(positive.status,200,JSON.stringify(body));assert.equal(validate(body),true,JSON.stringify(validate.errors));assert.equal(body.totalCount,2);assert.deepEqual(await ledger(f.h.agency),before);
 const forged=await fetch(address+path,{headers:{'x-ocs-agency-id':f.h.agency,'x-ocs-demo-actor':'admin-a'}});assert.equal(forged.status,401);assert.doesNotMatch(await forged.text(),/totalCount|PRIVATE/);
 await admin.query('UPDATE auth_sessions SET revoked_at=clock_timestamp() WHERE session_hash=$1',[session.tokenHash]);const revoked=await fetch(address+path,{headers});assert.equal(revoked.status,401);assert.doesNotMatch(await revoked.text(),/totalCount|PRIVATE/);assert.equal(idpCalls,0);
});
