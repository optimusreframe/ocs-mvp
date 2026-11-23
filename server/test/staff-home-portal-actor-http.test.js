import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture, admin, pool } from './staff-shared-view-api-fixture.js';
import { buildApp } from '../app.js';
import { createStaffClaimsWorkspace } from '../../src/staff-claims-workspace.js';
import { createStaffHomeWorkspace } from '../../src/staff-home-workspace.js';
import { sharedDocument, sharedText, waitShared } from '../../src/staff-shared-view-dom-fixture.js';

async function seed(env, owner) {
  const client=randomUUID(),property=randomUUID(),workflow=randomUUID(),claim=randomUUID(),party=randomUUID();
  await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,'Synthetic Portal client','active',$3)",[client,env.agency,owner.id]);
  await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'100 Synthetic Way','Orlando','FL','32801','active')",[property,env.agency,client]);
  await admin.query(`INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions) VALUES($1,$2,1,'published','intake','[{"key":"intake"}]','[]')`,[workflow,env.agency]);
  await admin.query("INSERT INTO claims(id,agency_id,client_id,property_id,claim_number,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by) VALUES($1,$2,$3,$4,$5,'water','2026-11-13','FL','intake','open',$6,1,$7)",[claim,env.agency,client,property,'OCS-PORTAL-'+claim,workflow,owner.id]);
  await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,'PRIVATE policyholder name','active')",[party,env.agency,client]);
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[env.agency,claim,party]);
  const identity=env.actors['admin-a'].id; // A real dual-role principal must still be attributed to Portal.
  await admin.query("INSERT INTO policyholder_portal_identities(agency_id,policyholder_id,identity_id,status) VALUES($1,$2,$3,'active')",[env.agency,party,identity]);
  const portal=await buildApp({pool,documentRoot:process.env.OCS_LOCAL_DOCUMENT_ROOT,resolvePortalIdentity:()=>({id:identity,agencyId:env.agency,policyholderId:party})});
  const origin=await portal.listen({host:'127.0.0.1',port:0});
  try {
    const response=await fetch(new URL(`/v1/portal/claims/${claim}/requests`,origin),{method:'POST',headers:{'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify({category:'general',title:'PRIVATE request title',body:'PRIVATE request body'})});
    assert.equal(response.status,201,await response.clone().text());
    const request=await response.json();
    return {client,claim,party,identity,requestId:request.id};
  } finally {await portal.close();}
}

test('Home resolves actual Portal request authors to bounded public claim parties and redacts retired, foreign or unauthorized references over HTTP',async t=>{
 const h=await fixture(t,{seedViews:false}),foreign=await fixture(t,{seedViews:false}),reader=h.actors['adjuster-a'];
 await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read','clients.read','tasks.read','activity.read','portal_requests.read'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[h.agency]);
 const own=await seed(h,reader),away=await seed(foreign,foreign.actors['adjuster-a']);
 // An event forged with the foreign principal cannot resolve through another tenant's binding.
 const unknownEvent=randomUUID();
 await admin.query("INSERT INTO audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) VALUES($1,$2,$3,'portal_request.created','portal_request',$4,'success',$5,'synthetic-negative')",[unknownEvent,h.agency,away.identity,own.requestId,{claimId:own.claim,category:'general'}]);
 const ledger=async()=>(await admin.query('SELECT id,actor_id,event_type,object_id,changes FROM audit_events WHERE agency_id=$1 ORDER BY id',[h.agency])).rows,before=await ledger();
 h.setActor(reader);const origin=await h.app.listen({host:'127.0.0.1',port:0}),wire=[];
 const client=createStaffClaimsWorkspace({agencyId:h.agency,fetchImpl:async(path,options)=>{const response=await fetch(new URL(path,origin),options);wire.push({path,method:options.method??'GET',status:response.status});return response}});
 const doc=sharedDocument('en'),auth={mode:'workspace-unavailable',selectedAgency:{agencyId:h.agency,membershipId:reader.membershipId,role:reader.role}},home=createStaffHomeWorkspace({client,document:doc,getContext:()=>auth});t.after(()=>home.dispose());h.queries.length=0;home.mount(doc.body);await waitShared(()=>home.controller.state.verified&&!home.controller.state.busy);
 const read=()=>home.controller.state.summary.activity.items,ownEvent=read().find(r=>r.id!==unknownEvent);
 assert.ok(ownEvent);assert.deepEqual(ownEvent.actorReference,{kind:'portal',policyholderId:own.party});assert.equal(read().find(r=>r.id===unknownEvent).actorReference,null);
 assert.equal(h.queries.filter(q=>q.startsWith('SELECT e.id AS "eventId",ph.id AS "policyholderId"')).length,1);
 const raw=await h.app.inject({method:'GET',url:'/v1/dashboard/summary'});assert.equal(raw.statusCode,200);
 for(const secret of[own.identity,away.identity,away.requestId,away.party,'PRIVATE'])assert.ok(!raw.body.includes(secret),secret);
 assert.deepEqual(ownEvent.sourceReference,{kind:'portal_request',id:own.requestId});const source=await client.readPortalRequest(own.claim,own.requestId);assert.equal(source.id,own.requestId);assert.equal(source.claimId,own.claim);assert.deepEqual(Object.keys(ownEvent.sourceReference).sort(),['id','kind']);
 assert.match(sharedText(doc.body),new RegExp('Customer portal · '+own.party));doc.documentElement.lang='es';home.mount(doc.body);assert.match(sharedText(doc.body),new RegExp('Portal del cliente · '+own.party));
 for(const[sql,restore,args]of[
  ["UPDATE policyholder_portal_identities SET status='revoked' WHERE agency_id=$1 AND policyholder_id=$2","UPDATE policyholder_portal_identities SET status='active' WHERE agency_id=$1 AND policyholder_id=$2",[h.agency,own.party]],
  ["UPDATE auth_principals SET status='suspended' WHERE id=$1","UPDATE auth_principals SET status='active' WHERE id=$1",[own.identity]],
  ["UPDATE policyholders SET status='archived',version=version+1 WHERE agency_id=$1 AND id=$2","UPDATE policyholders SET status='active',version=version+1 WHERE agency_id=$1 AND id=$2",[h.agency,own.party]],
 ]){
  await admin.query(sql,args);await home.controller.refresh();assert.equal(read().find(r=>r.id===ownEvent.id).actorReference,null,'retired Portal never falls back to dual-role Staff');assert.doesNotMatch(sharedText(doc.body),new RegExp(own.party));await admin.query(restore,args);await home.controller.refresh();assert.deepEqual(read().find(r=>r.id===ownEvent.id).actorReference,{kind:'portal',policyholderId:own.party});
 }
 // A valid binding to another party on the same claim must not identify the request author.
 const otherParty=randomUUID();await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,'PRIVATE other party','active')",[otherParty,h.agency,own.client]);await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[h.agency,own.claim,otherParty]);await admin.query('UPDATE policyholder_portal_identities SET policyholder_id=$3 WHERE agency_id=$1 AND policyholder_id=$2',[h.agency,own.party,otherParty]);await home.controller.refresh();assert.equal(read().find(r=>r.id===ownEvent.id).actorReference,null);await admin.query('UPDATE policyholder_portal_identities SET policyholder_id=$3 WHERE agency_id=$1 AND policyholder_id=$2',[h.agency,otherParty,own.party]);
 for(const capability of['portal_requests.read','activity.read']){
  await admin.query("UPDATE agency_role_capabilities SET capabilities=array_remove(capabilities,$2),version=version+1 WHERE agency_id=$1 AND role='adjuster'",[h.agency,capability]);h.queries.length=0;await home.controller.refresh();assert.deepEqual(read(),[]);assert.equal(h.queries.filter(q=>q.includes('ph.id AS "policyholderId"')).length,0);await admin.query("UPDATE agency_role_capabilities SET capabilities=array_append(capabilities,$2),version=version+1 WHERE agency_id=$1 AND role='adjuster'",[h.agency,capability]);
 }
 await admin.query('UPDATE claims SET created_by=$3,version=version+1 WHERE agency_id=$1 AND id=$2',[h.agency,own.claim,h.actors['admin-a'].id]);h.queries.length=0;await home.controller.refresh();assert.deepEqual(read(),[]);assert.equal(h.queries.filter(q=>q.includes('ph.id AS "policyholderId"')).length,0);assert.deepEqual(await ledger(),before);assert.ok(wire.every(r=>r.method==='GET'));
 console.log('PASS H actual Portal POST producer→audit→Home HTTP/SDK/UI EN/ES; public party only, dual-role/revoked principal+binding+party, foreign identity, permissions and claim scope; bounded query, no Home writes. Fixture mutations intentional; not native/OIDC/staging/production.');
});
