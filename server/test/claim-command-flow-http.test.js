import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {claimCommandFixture} from './claim-command-write-fixture.js';import {admin} from './staff-shared-view-api-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {prepareClaimCommand} from '../../src/claim-command-journal.js';import {createClaimCommandFlow} from '../../src/claim-command-flow.js';
function local(f,role='agency_admin'){
 const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},actor=f.h.actors[role==='adjuster'?'adjuster-a':'admin-a'],context={mode:'workspace-unavailable',selectedAgency:{agencyId:f.h.agency,membershipId:actor.membershipId,role}},options={getContext:()=>context,getStorage:()=>storage},wire=[];let lose=true;
 const origin='http://127.0.0.1:'+f.h.app.server.address().port,client=createStaffClaimsWorkspace({agencyId:f.h.agency,fetchImpl:async(path,options={})=>{const method=options.method??'GET',writer=method==='POST'&&/\/(assignments|transitions)$/.test(path),r=await fetch(origin+path,options);wire.push({method,path,status:r.status,writer});if(writer&&lose){lose=false;assert.equal(r.status,200);await r.arrayBuffer();throw TypeError('Synthetic ACK lost')}return r}});
 return{data,options,wire,client,command:prepareClaimCommand({kind:f.kind,claimId:f.claimId,...f.ref,fields:f.body})};
}
for(const scenario of ['assign','transition','reopen'])test('Claim durable flow HTTP '+scenario+': ACK loss, purge, reload/current and reviewed future fence',async t=>{
 const f=await claimCommandFixture(t,scenario),l=local(f),flow=createClaimCommandFlow(l.options),key=randomUUID();
 await assert.rejects(flow.write(l.client,l.command,key));assert.ok(flow.pending());assert.doesNotMatch(JSON.stringify([...l.data]),/PRIVATE|reason|transitionKey|assigneeMembershipId/);
 await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1',[f.h.agency]);const before=await f.facts();flow.dispose();
 const reload=createClaimCommandFlow(l.options);assert.equal(await reload.resolve(l.client,l.client.claimCommands()),true);assert.equal(reload.pending(),false);assert.deepEqual(await f.facts(),before);assert.equal(l.wire.filter(x=>x.writer).length,1);
 const nextKey=randomUUID(),future={...l.command,version:2,reopen:false,fields:f.kind==='assign'?f.body:{transitionKey:'close'}},next=prepareClaimCommand(future);
 reload.journal.retain({key:nextKey,kind:f.kind,claimId:f.claimId,clientId:f.clientId,version:2,reopen:false,digest:'a'.repeat(64)});
 assert.equal(await reload.resolve(l.client,l.client.claimCommands(),true),false);assert.equal(await reload.resolve(l.client,l.client.claimCommands()),false);assert.equal(reload.state.outcome,'unknown');assert.equal(await reload.resolve(l.client,l.client.claimCommands(),true),true);
 await assert.rejects(f.kind==='assign'?l.client.assign(f.claimId,2,next.fields.assigneeMembershipId,nextKey):l.client.transition(f.claimId,2,next.fields.transitionKey,nextKey),e=>e.status===409);assert.equal((await f.current({...f.ref,version:2,reopen:false})).body.version,2);
});
test('Claim reassignment removes prior assignee scope: committed lost ACK stays pending with 404, no second writer',async t=>{
 const f=await claimCommandFixture(t,'assign'),actor=f.h.actors['adjuster-a'];
 await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read','claims.assign'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);
 await admin.query('UPDATE clients SET created_by=$2 WHERE id=$1',[f.clientId,f.h.actors['admin-a'].id]);
 await admin.query('UPDATE claims SET created_by=$2,assignee_membership_id=$3 WHERE id=$1',[f.claimId,f.h.actors['admin-a'].id,actor.membershipId]);f.h.setActor(actor);
 const l=local(f,'adjuster'),flow=createClaimCommandFlow(l.options);await assert.rejects(flow.write(l.client,l.command,randomUUID()));const before=JSON.stringify([...l.data]);flow.dispose();const reload=createClaimCommandFlow(l.options);
 assert.equal(await reload.resolve(l.client,l.client.claimCommands()),false);assert.equal(reload.state.denialStatus,404);assert.equal(reload.state.outcome,'');assert.equal(JSON.stringify([...l.data]),before);assert.equal(l.wire.filter(x=>x.writer).length,1);
 const facts=await f.facts();assert.equal(facts.intents[0].state,'committed');assert.equal(facts.claims.find(x=>x.id===f.claimId).version,2);
});
