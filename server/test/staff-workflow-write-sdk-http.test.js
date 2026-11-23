import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,admin} from './staff-shared-view-api-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {prepareWorkflowDraftCommand} from '../../src/staff-workflow-sdk.js';
import {createWorkflowWriteJournal,workflowCommandDigest} from '../../src/staff-workflow-write-journal.js';
const graph={name:'T2086 PRIVATE <b>literal</b>',initialStage:'intake',stages:[{key:'intake',label:'PRIVATE Intake'},{key:'review',label:'Review'}],transitions:[{key:'review',from:'intake',to:'review',requiredDocumentTypes:['estimate']}]};
const cmd=(patch={})=>prepareWorkflowDraftCommand({kind:'create',targetId:null,version:null,key:randomUUID(),fields:graph,...patch});
const ref=c=>({kind:c.kind,targetId:c.targetId,version:c.version,key:c.key});
async function setup(t,{who='admin-a'}={}){
 const f=await fixture(t,{seedViews:false}),actor=f.actors[who];f.setActor(actor);if(actor.role!=='agency_admin')await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.agency,actor.role,['workflows.manage']]);
 const origin=await f.app.listen({host:'127.0.0.1',port:0}),wire=[],hooks={};
 const client=createStaffClaimsWorkspace({agencyId:f.agency,fetchImpl:async(path,options={})=>{const q={path,method:options.method??'GET',body:options.body,headers:options.headers};wire.push(q);const response=await fetch(new URL(path,origin),options);q.status=response.status;return hooks.after?await hooks.after(q,response)??response:response}}),sdk=await client.workflows();
 const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},auth={mode:'workspace-unavailable',selectedAgency:{agencyId:f.agency,membershipId:actor.membershipId,role:actor.role}},journalOptions={getContext:()=>auth,getStorage:()=>storage},journal=createWorkflowWriteJournal(journalOptions);
 const facts=async()=>{const out={};for(const table of ['agency_workflow_drafts','claim_workflows','claims','workflow_draft_write_intents','idempotency_records'])out[table]=(await admin.query('SELECT to_jsonb(t) row FROM '+table+' t WHERE agency_id=$1 ORDER BY to_jsonb(t)::text',[f.agency])).rows;out.audit=(await admin.query("SELECT event_type,changes FROM audit_events WHERE agency_id=$1 AND event_type<>'authorization.denied' ORDER BY occurred_at,id",[f.agency])).rows;return out};
 const retain=async c=>journal.retain({...ref(c),digest:await workflowCommandDigest(c)});
 return {...f,actor,sdk,wire,hooks,journal,journalOptions,store,facts,retain};
}
test('Workflow real authenticated SDK creates, edits, no-ops and archives with exact nonce/ETag and no claim activation',async t=>{
 const h=await setup(t),c=cmd(),created=await h.sdk.writeDraft(c);assert.equal(created.version,1);assert.equal(created.status,'draft');assert.equal(created.name,graph.name);
 const edit=cmd({kind:'update',targetId:created.id,version:1,fields:{...graph,name:'T2086 edited'}}),updated=await h.sdk.writeDraft(edit);assert.equal(updated.version,2);
 const noop=cmd({kind:'update',targetId:created.id,version:2,fields:edit.fields});assert.equal((await h.sdk.writeDraft(noop)).version,2);
 const archive=cmd({kind:'update',targetId:created.id,version:2,fields:{status:'archived'}});assert.equal((await h.sdk.writeDraft(archive)).version,3);
 const facts=await h.facts();assert.equal(facts.agency_workflow_drafts.length,1);assert.equal(facts.workflow_draft_write_intents.length,4);assert.equal(facts.audit.length,3);assert.equal(facts.claim_workflows.length,0);assert.equal(facts.claims.length,0);assert.equal(h.wire[0].headers['if-match'],undefined);assert.equal(h.wire[1].headers['if-match'],'"1"');assert.equal(h.wire[3].body,'{"status":"archived"}');
 assert.equal((await h.sdk.writeIntent(ref(archive))).recordId,created.id);
});
test('Workflow lost create ACK survives journal reload and snapshot purge; GET proves commit without duplicate or fields in storage',async t=>{
 const h=await setup(t),c=cmd(),marker=await h.retain(c);h.hooks.after=q=>{if(q.method==='POST')throw Error('Synthetic lost ACK')};await assert.rejects(h.sdk.writeDraft(c));h.hooks.after=null;
 await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1',[h.agency]);const before=await h.facts(),reloaded=createWorkflowWriteJournal(h.journalOptions);assert.deepEqual(reloaded.read().marker,marker);const intent=await h.sdk.writeIntent(ref(marker));assert.equal(intent.state,'committed');assert.equal(intent.recordId,before.agency_workflow_drafts[0].row.id);assert.deepEqual(await h.facts(),before);assert.doesNotMatch(JSON.stringify([...h.store.values()]),/PRIVATE|stages|transitions/);
 const detail=await h.sdk.detail(intent.recordId);assert.equal(detail.name,graph.name);assert.deepEqual(await h.facts(),before);assert.equal(h.wire.filter(q=>q.method==='POST').length,1);reloaded.retire(marker);assert.equal(reloaded.pending(),false);
});
test('Workflow exact same in-memory replay after purge returns the current record without a second create',async t=>{
 const h=await setup(t),c=cmd(),first=await h.sdk.writeDraft(c);await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1',[h.agency]);const before=await h.facts(),again=await h.sdk.writeDraft(c);assert.equal(again.id,first.id);assert.deepEqual(await h.facts(),before);assert.equal(h.wire[0].body,h.wire[1].body);assert.equal(h.wire[0].headers['idempotency-key'],h.wire[1].headers['idempotency-key']);
});
test('Workflow unknown is read-only; an explicit fence seals cancellation and prevents a late SDK writer',async t=>{
 const h=await setup(t),c=cmd(),marker=await h.retain(c),before=await h.facts();assert.equal((await h.sdk.writeIntent(ref(marker))).state,'unknown');assert.deepEqual(await h.facts(),before);assert.equal(h.journal.pending(),true);assert.equal((await h.sdk.cancelWriteIntent(ref(marker))).state,'cancelled');const sealed=await h.facts();assert.equal((await h.sdk.cancelWriteIntent(ref(marker))).state,'cancelled');assert.deepEqual(await h.facts(),sealed);await assert.rejects(h.sdk.writeDraft(c),e=>e.status===409);assert.deepEqual(await h.facts(),sealed);assert.equal(sealed.audit.length,1);assert.deepEqual(sealed.audit[0].changes,{});assert.equal(sealed.agency_workflow_drafts.length,0);
});
test('Workflow fence after a commit returns committed and never archives or reverts the draft',async t=>{
 const h=await setup(t),c=cmd(),created=await h.sdk.writeDraft(c),before=await h.facts(),result=await h.sdk.cancelWriteIntent(ref(c));assert.equal(result.state,'committed');assert.equal(result.recordId,created.id);assert.deepEqual(await h.facts(),before);
});
test('Workflow stale ETag retains correlation without an update fact; lookup/fence use the original version',async t=>{
 const h=await setup(t),created=await h.sdk.writeDraft(cmd()),stale=cmd({kind:'update',targetId:created.id,version:1,fields:{status:'archived'}});await h.retain(stale);await h.sdk.writeDraft(cmd({kind:'update',targetId:created.id,version:1,fields:{...graph,name:'Other editor'}}));const before=await h.facts();await assert.rejects(h.sdk.writeDraft(stale),e=>e.status===412);assert.equal((await h.sdk.writeIntent(ref(stale))).state,'unknown');assert.deepEqual(await h.facts(),before);assert.equal(h.journal.pending(),true);assert.equal((await h.sdk.cancelWriteIntent(ref(stale))).state,'cancelled');await assert.rejects(h.sdk.writeIntent({...ref(stale),version:2}),e=>e.status===409);
});
test('Workflow current manage revocation blocks SDK replay, lookup and fence after commit/purge without disclosing graph',async t=>{
 const h=await setup(t,{who:'adjuster-a'}),c=cmd();await h.sdk.writeDraft(c);await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1',[h.agency]);const before=await h.facts();await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['workflows.publish']::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[h.agency]);for(const run of [()=>h.sdk.writeDraft(c),()=>h.sdk.writeIntent(ref(c)),()=>h.sdk.cancelWriteIntent(ref(c))])await assert.rejects(run(),e=>e.status===403&&!e.message.includes('PRIVATE'));assert.deepEqual(await h.facts(),before);
});
test('Workflow legacy lookup cannot authorize a fence; only the original exact request promotes the legacy snapshot',async t=>{
 const h=await setup(t),c=cmd(),created=await h.sdk.writeDraft(c);await admin.query('DELETE FROM workflow_draft_write_intents WHERE agency_id=$1',[h.agency]);const before=await h.facts();assert.equal((await h.sdk.writeIntent(ref(c))).state,'legacy');assert.deepEqual(await h.facts(),before);await assert.rejects(h.sdk.cancelWriteIntent(ref(c)),e=>e.status===409);assert.deepEqual(await h.facts(),before);assert.equal((await h.sdk.writeDraft(c)).id,created.id);assert.equal((await h.sdk.writeIntent(ref(c))).state,'committed');const after=await h.facts();assert.deepEqual(after.agency_workflow_drafts,before.agency_workflow_drafts);assert.deepEqual(after.audit,before.audit);assert.equal(after.workflow_draft_write_intents.length,1);
});
test('Workflow malformed success after a committed update remains unresolved until explicit GET recovery',async t=>{
 const h=await setup(t),created=await h.sdk.writeDraft(cmd()),c=cmd({kind:'update',targetId:created.id,version:1,fields:{status:'archived'}}),marker=await h.retain(c);h.hooks.after=async(q,response)=>q.method==='PATCH'?new Response(JSON.stringify({...await response.json(),version:0}),{status:200}):response;await assert.rejects(h.sdk.writeDraft(c));assert.equal(h.journal.matches(marker),true);h.hooks.after=null;const before=await h.facts(),result=await h.sdk.writeIntent(ref(marker));assert.equal(result.state,'committed');assert.equal((await h.sdk.detail(result.recordId)).status,'archived');assert.deepEqual(await h.facts(),before);assert.equal(h.wire.filter(q=>q.method==='PATCH').length,1);
});
test('Workflow lost fence acknowledgement reload resolves cancelled by GET with one fence audit and zero drafts',async t=>{
 const h=await setup(t),c=cmd(),marker=await h.retain(c);h.hooks.after=q=>{if(q.path.endsWith('/cancel'))throw Error('Synthetic lost fence ACK')};await assert.rejects(h.sdk.cancelWriteIntent(ref(c)));h.hooks.after=null;const reloaded=createWorkflowWriteJournal(h.journalOptions),before=await h.facts();assert.equal((await h.sdk.writeIntent(ref(reloaded.read().marker))).state,'cancelled');assert.deepEqual(await h.facts(),before);assert.equal(before.audit.length,1);assert.equal(before.agency_workflow_drafts.length,0);reloaded.retire(marker);
});
test('Workflow semantic no-op ignores JSONB object key order but preserves meaningful stage/document array changes',async t=>{
 const h=await setup(t),created=await h.sdk.writeDraft(cmd()),noChange=cmd({kind:'update',targetId:created.id,version:1,fields:graph});
 const before=await h.facts();assert.equal((await h.sdk.writeDraft(noChange)).version,1);const unchanged=await h.facts();assert.deepEqual(unchanged.agency_workflow_drafts,before.agency_workflow_drafts);assert.deepEqual(unchanged.audit,before.audit);assert.equal(unchanged.workflow_draft_write_intents.length,2);
 const reordered=cmd({kind:'update',targetId:created.id,version:1,fields:{...graph,stages:[...graph.stages].reverse()}});const changed=await h.sdk.writeDraft(reordered);assert.equal(changed.version,2);assert.equal(changed.stages[0].key,'review');
 const required=cmd({kind:'update',targetId:created.id,version:2,fields:{...reordered.fields,transitions:[{...graph.transitions[0],requiredDocumentTypes:['estimate','photos']}]}});assert.equal((await h.sdk.writeDraft(required)).version,3);const after=await h.facts();assert.equal(after.audit.length,3);assert.deepEqual(after.audit.filter(v=>v.event_type==='agency.workflow_draft.updated').map(v=>v.changes.changedFields).sort(),[['stages'],['transitions']].sort());
});
