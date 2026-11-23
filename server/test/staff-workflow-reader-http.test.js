import {test} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {fixture,admin} from './staff-shared-view-api-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {workflowDom,wfWait} from '../../src/staff-workflow-test-fixture.js';
async function setup(t,{who='admin-a',caps=['workflows.manage'],many=false,legacy=false}={}){
 const f=await fixture(t,{seedViews:false}),actor=f.actors[who];f.setActor(actor);const agencyId=f.agency,draftId=randomUUID(),workflowId=randomUUID();
 const setCaps=values=>admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[agencyId,actor.role,values]);if(actor.role!=='agency_admin')await setCaps(caps);
 const stages=[{key:'intake',label:'PRIVATE <em>Intake</em>'},{key:'review',label:'Review'}],transitions=[{key:'review',from:'intake',to:'review',requiredDocumentTypes:['estimate']}];
 for(let v=1;v<=(many?28:1);v++)await admin.query("INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions) VALUES($1,$2,$3,'published','intake',$4,$5)",[workflowId,agencyId,v,JSON.stringify(legacy?stages.map(({key})=>({key})):stages),JSON.stringify(legacy?transitions.map(({requiredDocumentTypes,...edge})=>edge):transitions)]);
 for(let i=0;i<(many?28:1);i++)await admin.query("INSERT INTO agency_workflow_drafts(id,agency_id,name,initial_stage,stages,transitions,status,version,created_by,updated_by) VALUES($1,$2,$3,'intake',$4,$5,'draft',1,$6,$6)",[i===0?draftId:randomUUID(),agencyId,'T2084 PRIVATE draft '+i+' <b>literal</b>',JSON.stringify(stages),JSON.stringify(transitions),actor.id]);
 const origin=await f.app.listen({host:'127.0.0.1',port:0}),wire=[],hooks={},auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId:actor.membershipId,role:actor.role}};
 const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(path,options={})=>{const q={path,method:options.method??'GET',body:options.body,ifMatch:options.headers?.['if-match']};wire.push(q);await hooks.before?.(q);let response=await fetch(new URL(path,origin),options);q.status=response.status;return hooks.after?await hooks.after(q,response)??response:response}}),sdk=await client.workflows();
 const host=workflowDom(t,{sdk,capabilities:()=>client.readCapabilitiesSnapshot(),getContext:()=>auth});
 const facts=async()=>{const out={};for(const table of['agency_workflow_drafts','claim_workflows','claims','audit_events','idempotency_records'])out[table]=(await admin.query('SELECT to_jsonb(t) AS row FROM '+table+' t WHERE agency_id=$1 ORDER BY to_jsonb(t)::text',[agencyId])).rows;return out};
 return{...f,actor,agencyId,draftId,workflowId,wire,hooks,host,setCaps,facts,auth};
}
test('Workflow actual authenticated view loads literal configuration/history and conditional preview over TCP without persisted effects',async t=>{
 const f=await setup(t);await f.host.settle();const before=await f.facts();await f.host.click('Ver configuración');await wfWait(()=>f.host.reader.view().detail);await f.host.click('Validar conectividad');await wfWait(()=>f.host.reader.view().preview);assert.equal(f.host.doc.activeElement.dataset.staffWorkflowPreview,'');assert.match(f.host.text(),/PRIVATE draft 0 <b>literal<\/b>/);assert.equal(f.host.all().filter(n=>['b','em'].includes(n.tagName)).length,0);assert.equal(f.host.reader.view().versions.items.length,1);
 const posts=f.wire.filter(q=>q.method==='POST');assert.equal(posts.length,1);assert.equal(posts[0].path,'/v1/agency/workflow-drafts/'+f.draftId+'/preview');assert.equal(posts[0].status,200);assert.equal(posts[0].ifMatch,'"1"');assert.equal(posts[0].body,'{}');assert.deepEqual(await f.facts(),before);
});
test('Workflow delegated manage-only can read and preview but the server does not authorize publishing',async t=>{
 const f=await setup(t,{who:'assistant-a'});await f.host.settle();const before=await f.facts();await f.host.click('Ver configuración');await wfWait(()=>f.host.reader.view().detail);await f.host.click('Validar conectividad');await wfWait(()=>f.host.reader.view().preview);assert.equal(f.host.reader.view().preview.publishAuthorized,false);assert.equal(f.host.reader.view().preview.publishEnabled,false);assert.deepEqual(await f.facts(),before);assert.ok(!f.host.button('Publicar versión'));
});
test('Workflow publish-only grant does not grant manage or disclose a draft collection',async t=>{
 const f=await setup(t,{who:'adjuster-a',caps:['workflows.publish']});await wfWait(()=>!f.host.reader.view().checking);assert.equal(f.host.reader.view().authorized,false);assert.doesNotMatch(f.host.text(),/PRIVATE/);assert.ok(!f.wire.some(q=>q.path.includes('/workflow-')));
});
test('Workflow server read revocation redacts detail/history/preview and explicit recheck restores current reads only',async t=>{
 const f=await setup(t,{who:'adjuster-a'});await f.host.settle();await f.host.click('Ver configuración');await wfWait(()=>f.host.reader.view().detail);const before=await f.facts();await f.setCaps([]);await f.host.click('Validar conectividad');await wfWait(()=>!f.host.reader.view().authorized);assert.doesNotMatch(f.host.text(),/PRIVATE/);assert.equal(f.host.reader.view().versions,null);assert.equal(f.wire.filter(q=>q.method==='POST').at(-1).status,403);assert.deepEqual(await f.facts(),before);await f.setCaps(['workflows.manage']);await f.host.click('Verificar acceso');await f.host.settle();assert.ok(f.host.reader.view().drafts.items.length);assert.equal(f.wire.filter(q=>q.method==='POST').length,1);
});
test('Workflow real cursors paginate proposals and immutable history with no duplicate or cross-family adoption',async t=>{
 const f=await setup(t,{many:true});await f.host.settle();const before=await f.facts();assert.equal(f.host.reader.view().drafts.items.length,25);assert.equal(f.host.reader.view().versions.items.length,25);await f.host.click('Cargar más borradores');await wfWait(()=>f.host.reader.view().drafts.items.length===28);await f.host.click('Cargar versiones anteriores');await wfWait(()=>f.host.reader.view().versions.items.length===28);assert.equal(new Set(f.host.reader.view().drafts.items.map(v=>v.id)).size,28);assert.equal(new Set(f.host.reader.view().versions.items.map(v=>v.id+':'+v.version)).size,28);assert.equal(f.host.reader.view().versions.items.filter(v=>v.isCurrent).length,1);assert.equal(f.wire.filter(q=>q.method==='POST').length,0);assert.deepEqual(await f.facts(),before);
});
test('Workflow preview rejects an intervening version change with412 and performs no activation',async t=>{
 const f=await setup(t);await f.host.settle();await f.host.click('Ver configuración');await wfWait(()=>f.host.reader.view().detail);await admin.query('UPDATE agency_workflow_drafts SET version=version+1 WHERE agency_id=$1 AND id=$2',[f.agencyId,f.draftId]);const before=await f.facts();await f.host.click('Validar conectividad');await wfWait(()=>!f.host.reader.view().loadingPreview);assert.equal(f.wire.filter(q=>q.method==='POST').at(-1).status,412);assert.equal(f.host.reader.view().preview,null);assert.equal(f.host.reader.view().detailError,'changed');assert.deepEqual(await f.facts(),before);
});
test('Workflow malformed upstream graph is rejected by the actual SDK without claiming an authorized empty result',async t=>{
 const f=await setup(t);await f.host.settle();const before=await f.facts();f.hooks.after=async(q,response)=>{if(q.path.includes('/workflow-drafts?')){const body=await response.json();body.items[0].initialStage='absent';return new Response(JSON.stringify(body),{status:200})}};await f.host.reader.load('drafts');assert.equal(f.host.reader.view().draftsError,'readFailed');assert.equal(f.host.reader.view().drafts.items.length,1);assert.deepEqual(await f.facts(),before);
});

test('Workflow legacy immutable snapshots use existing label fallback and optional document types without rewriting history',async t=>{
 const f=await setup(t,{legacy:true});await f.host.settle();const before=await f.facts();await f.host.reader.load('versions');const record=f.host.reader.view().versions.items[0];assert.equal(record.stages[0].label,'intake');assert.deepEqual(record.transitions[0].requiredDocumentTypes,[]);assert.equal(before.claim_workflows[0].row.stages[0].label,undefined);assert.deepEqual(await f.facts(),before);
});
