import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {buildApp} from '../app.js';
import {demoActors} from '../actors.js';
import {assertOcsTestDatabaseUrl,localAdminDatabaseUrl,localAppDatabaseUrl} from '../db/local-config.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
const pool=new pg.Pool({connectionString:assertOcsTestDatabaseUrl(localAppDatabaseUrl(),'ocs_app').href,max:4});
const admin=new pg.Pool({connectionString:assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin').href,max:2});
after(async()=>{await pool.end();await admin.end();});
const actor=demoActors['accounting-a'],agency=actor.agencyId,base='/v1/client-views',sha=value=>createHash('sha256').update(value).digest('hex');
const fields=name=>({name,configuration:{schemaVersion:1,q:'Synthetic literal <b>Client</b>',status:'all',sort:'name_desc',columns:['displayName','phone']}});
async function counts(){const out={};for(const table of ['clients','claims','tasks','calendar_events'])out[table]=Number((await admin.query(`SELECT count(*) FROM ${table} WHERE agency_id=$1`,[agency])).rows[0].count);return out;}

test('ClientView SDK recovers committed HTTP ACK loss for read-only Accounting and preserves minimal durable SQL state',async()=>{
 const capabilities=(await admin.query('SELECT capabilities FROM agency_role_capabilities WHERE agency_id=$1 AND role=$2',[agency,actor.role])).rows[0].capabilities;assert.ok(capabilities.includes('clients.read')&&!capabilities.includes('clients.write')&&!capabilities.includes('claims.read'));
 const before=await counts(),transport=await buildApp({pool,documentRoot:process.env.OCS_LOCAL_DOCUMENT_ROOT,globalRateLimitMax:10000}),address=await transport.listen({host:'127.0.0.1',port:0});assert.equal(new URL(address).hostname,'127.0.0.1');const key=randomUUID(),fenceKey=randomUUID(),wire=[];let lostCreate=false,lostFence=false,forwardedCreates=0;
 const sdk=createStaffClaimsWorkspace({agencyId:agency,fetchImpl:async(path,options)=>{
  wire.push({path,method:options.method??'GET'});assert.equal(options.headers['x-ocs-agency-id'],agency);assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');
  const response=await fetch(new URL(path,address),{...options,headers:{...options.headers,'x-ocs-demo-actor':'accounting-a'}});
  if(path===base&&options.method==='POST')forwardedCreates++;
  if(path===base&&options.method==='POST'&&options.headers['idempotency-key']===key&&!lostCreate){lostCreate=true;assert.equal(response.status,201);await response.arrayBuffer();throw Error('Synthetic lost create ACK after commit');}
  if(path===base+'/creation-intent/cancel'&&options.headers['idempotency-key']===fenceKey&&!lostFence){lostFence=true;assert.equal(response.status,200);await response.arrayBuffer();throw Error('Synthetic lost fence ACK after commit');}
  return response;
 }});
 try{
  const input=fields('Synthetic Accounting ClientView');await assert.rejects(()=>sdk.createPersonalClientView(input,key),/lost create ACK/);assert.equal(forwardedCreates,1);
  const intent=await sdk.readPersonalClientViewCreationIntent(key);assert.equal(intent.state,'created');const view=await sdk.readPersonalClientView(intent.viewId);assert.equal(view.name,input.name);assert.ok(Object.isFrozen(view)&&Object.isFrozen(view.configuration.columns));assert.equal(forwardedCreates,1);
  assert.ok((await sdk.listPersonalClientViews()).items.some(row=>row.id===view.id));assert.deepEqual(await sdk.cancelPersonalClientViewCreationIntent(key),intent);
  const revised=await sdk.updatePersonalClientView(view.id,1,fields('Synthetic revised ClientView'),randomUUID());assert.equal(revised.version,2);const replay=await sdk.createPersonalClientView(input,key);assert.equal(replay.id,view.id);assert.equal(replay.version,2);assert.equal(replay.name,revised.name);
  const deleted=await sdk.deletePersonalClientView(view.id,2,randomUUID());assert.deepEqual(deleted,{id:view.id,status:'deleted',version:3});await assert.rejects(()=>sdk.readPersonalClientView(view.id),error=>error.status===404&&error.message.includes('vista de clientes'));
  const snapshots=(await admin.query("SELECT response_body FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation LIKE 'staff-client-view.%' AND response_body->>'id'=$3",[agency,actor.id,view.id])).rows;
  await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation LIKE 'staff-client-view.%' AND response_body->>'id'=$3",[agency,actor.id,view.id]);assert.deepEqual(await sdk.readPersonalClientViewCreationIntent(key),{state:'deleted',viewId:null});await assert.rejects(()=>sdk.createPersonalClientView(input,key),error=>error.status===404);
  assert.deepEqual(await sdk.readPersonalClientViewCreationIntent(fenceKey),{state:'unknown',viewId:null});await assert.rejects(()=>sdk.cancelPersonalClientViewCreationIntent(fenceKey),/lost fence ACK/);assert.deepEqual(await sdk.readPersonalClientViewCreationIntent(fenceKey),{state:'cancelled',viewId:null});assert.deepEqual(await sdk.cancelPersonalClientViewCreationIntent(fenceKey),{state:'cancelled',viewId:null});await assert.rejects(()=>sdk.createPersonalClientView(fields('Synthetic fenced ClientView'),fenceKey),error=>error.status===409);
  const rows=(await admin.query('SELECT id,name,configuration,status,version FROM staff_client_views WHERE agency_id=$1 AND owner_actor_id=$2 AND creation_key_hash=$3',[agency,actor.id,sha(key)])).rows;
  const fences=(await admin.query('SELECT id FROM staff_client_view_creation_cancellations WHERE agency_id=$1 AND owner_actor_id=$2 AND key_hash=$3',[agency,actor.id,sha(fenceKey)])).rows;
  const audits=(await admin.query("SELECT event_type,changes FROM audit_events WHERE agency_id=$1 AND actor_id=$2 AND (object_id=$3 OR object_id=ANY($4::uuid[])) AND event_type LIKE 'staff_client_view.%' ORDER BY occurred_at",[agency,actor.id,view.id,fences.map(row=>row.id)])).rows,after=await counts();
  const summary={synthetic:true,transport:'HTTP loopback; not native browser',actorRole:actor.role,clientsReadOnly:true,lostCreateAck:lostCreate,lostFenceAck:lostFence,createRequestsBeforeResolverRecovery:1,explicitCreateReplays:2,fencedLateCreateRequests:1,forwardedCreates,snapshotsBeforePurge:snapshots.length,snapshotKeys:snapshots.map(row=>Object.keys(row.response_body)),views:rows,fences:fences.length,audits,businessCountsBefore:before,businessCountsAfter:after,wireRequests:wire.length};console.log('ClientView SDK HTTP SQL summary: '+JSON.stringify(summary));
  assert.deepEqual(rows,[{id:view.id,name:null,configuration:null,status:'deleted',version:3}]);assert.equal(fences.length,1);assert.equal(snapshots.length,3);assert.ok(snapshots.every(row=>JSON.stringify(row.response_body)===JSON.stringify({id:view.id})));assert.deepEqual(audits.map(row=>row.event_type),['staff_client_view.created','staff_client_view.updated','staff_client_view.deleted','staff_client_view.creation_intent_cancelled']);assert.ok(audits.every(row=>JSON.stringify(row.changes)==='{}'));assert.deepEqual(after,before);assert.equal(forwardedCreates,4);
 }finally{await transport.close();}
});
