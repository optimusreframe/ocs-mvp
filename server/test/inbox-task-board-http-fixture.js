import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,admin} from './staff-shared-view-api-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {inboxWriteDom,walkInbox,waitInbox} from '../../src/inbox-task-write-test-fixture.js';
export const nodes=(host,attr)=>walkInbox(host.root).filter(n=>Object.hasOwn(n.attributes,attr));
export async function boardHttpFixture(t,{who='adjuster-a',parent='agency',readonly=false,defaultCaps=false,required=false}={}){
 const h=await fixture(t,{seedViews:false}),actor=h.actors[who];h.setActor(actor);
 const agencyId=h.agency,taskId=randomUUID(),clientId=randomUUID(),claimId=randomUUID(),propertyId=randomUUID(),workflowId=randomUUID();
 const setCaps=values=>admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[agencyId,actor.role,values]);
 if(actor.role!=='agency_admin'&&!defaultCaps)await setCaps(['tasks.read',...(!readonly?['tasks.write']:[]),'clients.read','claims.read']);
 await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,'T2083 Synthetic client','active',$3)",[clientId,agencyId,actor.id]);
 await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'Synthetic Way','Orlando','FL','32801','active')",[propertyId,agencyId,clientId]);
 await admin.query(`INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions) VALUES($1,$2,1,'published','intake','[{"key":"intake"}]','[]')`,[workflowId,agencyId]);
 await admin.query("INSERT INTO claims(id,agency_id,client_id,property_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by,claim_number) VALUES($1,$2,$3,$4,'fire','2026-09-01','FL','intake','open',$5,1,$6,'T2083-SYNTHETIC')",[claimId,agencyId,clientId,propertyId,workflowId,actor.id]);
 const parents={claimId:parent==='claim'?claimId:null,clientId:parent==='client'?clientId:null};
 async function seedTask({id=randomUUID(),title='T2083 PRIVATE Board <em>literal</em>',status='open',checklistRequired=false}={}){
  await admin.query('INSERT INTO tasks(id,agency_id,claim_id,client_id,title,assignee_membership_id,priority,status,created_by,checklist_required) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[id,agencyId,parents.claimId,parents.clientId,title,actor.membershipId,'normal',status,actor.id,checklistRequired]);return id;
 }
 await seedTask({id:taskId,checklistRequired:required});
 const origin=await h.app.listen({host:'127.0.0.1',port:0}),wire=[],hooks={},map=new Map();
 const storage={get length(){return map.size},key:i=>[...map.keys()][i]??null,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId:actor.membershipId,role:actor.role}};
 const sdk=createStaffClaimsWorkspace({agencyId,fetchImpl:async(path,options={})=>{
  const q={path,method:options.method??'GET',key:options.headers?.['idempotency-key'],ifMatch:options.headers?.['if-match'],body:options.body};wire.push(q);await hooks.before?.(q);
  const response=await fetch(new URL(path,origin),options);q.status=response.status;await hooks.after?.(q,response);return response;
 }});
 const host=inboxWriteDom(t,{client:sdk,getContext:()=>auth,storage,initialLayout:'board'});
 const facts=async()=>{const out={};for(const table of ['tasks','task_checklist_items','task_write_intents','idempotency_records','audit_events'])out[table]=(await admin.query('SELECT to_jsonb(t) AS row FROM '+table+' t WHERE agency_id=$1 ORDER BY to_jsonb(t)::text',[agencyId])).rows.map(v=>v.row);return out};
 const commands=()=>wire.filter(q=>['PATCH','POST','PUT','DELETE'].includes(q.method));
 const card=id=>nodes(host,'data-inbox-task-id').find(n=>n.attributes['data-inbox-task-id']===(id??taskId));
 async function stage(status='in_progress',id=taskId){
  const item=card(id);assert.ok(item,'Authorized loaded card exists');const select=walkInbox(item).find(n=>Object.hasOwn(n.attributes,'data-inbox-move-select'));assert.ok(select&&!select.disabled);
  select.value=status;select.listeners.change();const button=walkInbox(item).find(n=>Object.hasOwn(n.attributes,'data-inbox-review-move'));assert.equal(button.disabled,false);button.focus();button.listeners.click();
  await waitInbox(()=>host.button('Confirmar cambio')||/Revisa y completa|La tarea cambió|Relee la tarea/.test(host.text()));
 }
 function filter({status='',q=''}={}){const form=walkInbox(host.root).find(n=>n.className==='staff-task-filters');form.elements.namedItem('q').value=q;form.elements.namedItem('status').value=status;form.listeners.submit({preventDefault(){}})}
 return{h,actor,agencyId,taskId,clientId,claimId,parents,setCaps,seedTask,wire,hooks,map,host,facts,commands,card,stage,filter,sdk,auth};
}
