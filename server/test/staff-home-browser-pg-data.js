import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {assertSafeAuditChanges} from '../audit-changes.js';

const otherActor='81111111-1111-4111-8111-111111111114',otherMember='71111111-1111-4111-8111-111111111114';
export const foreignAgency='11111111-1111-4111-8111-222222222222';
export const homeReadCaps=['claims.read','clients.read','tasks.read','notes.read','documents.read','calendar.read','portal_requests.read','activity.read'];
export async function seedHome(staff){
  const sources={claim:ids.claim,task:randomUUID(),document:randomUUID(),claim_note:randomUUID(),calendar_event:randomUUID(),portal_request:randomUUID()},events=[];
  await admin.query("UPDATE memberships SET role='adjuster',display_label='T2339 Synthetic reader',version=version+1 WHERE id=$1",[staff.membershipId]);
  await admin.query("UPDATE agency_role_capabilities SET capabilities=$2,version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency,homeReadCaps]);
  await admin.query("UPDATE agency_access_policies SET claim_scope='assigned_or_created',client_scope='assigned_or_created',task_scope='assigned_or_created',note_access='standard_only',document_access='standard_only' WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await admin.query('UPDATE claims SET created_by=$2,assignee_membership_id=$3 WHERE agency_id=$1 AND id=$4',[ids.agency,staff.principalId,staff.membershipId,ids.claim]);
  await admin.query('UPDATE claims SET created_by=$2,assignee_membership_id=$3 WHERE agency_id=$1 AND id<>$4',[ids.agency,otherActor,otherMember,ids.claim]);
  await admin.query("INSERT INTO tasks(id,agency_id,claim_id,title,assignee_membership_id,due_at,priority,status,created_by) VALUES($1,$2,$3,'T2339 exact source task',$4,now()+interval '12 hours','normal','open',$5)",[sources.task,ids.agency,ids.claim,staff.membershipId,staff.principalId]);
  await admin.query("INSERT INTO documents(id,agency_id,claim_id,document_type,file_name,media_type,classification,scan_status,status,visibility,created_by,created_at) VALUES($1,$2,$3,'other','T2339 exact source.pdf','application/pdf','internal','not_uploaded','metadata_only','internal',$4,now()-interval '1 day')",[sources.document,ids.agency,ids.claim,staff.principalId]);
  for(let i=0;i<26;i++)await admin.query("INSERT INTO documents(id,agency_id,claim_id,document_type,file_name,media_type,classification,scan_status,status,visibility,created_by) VALUES($1,$2,$3,'other',$4,'application/pdf','internal','not_uploaded','metadata_only','internal',$5)",[randomUUID(),ids.agency,ids.claim,'T2339 later document '+i+'.pdf',staff.principalId]);
  await admin.query("INSERT INTO claim_notes(id,agency_id,claim_id,title,body,classification,created_by) VALUES($1,$2,$3,'T2339 exact source note','T2339 permitted source note body','internal',$4)",[sources.claim_note,ids.agency,ids.claim,staff.principalId]);
  await admin.query("INSERT INTO calendar_events(id,agency_id,claim_id,title,event_type,starts_at,ends_at,assignee_membership_id,status,created_by) VALUES($1,$2,$3,'T2339 exact source event','inspection',now()+interval '180 days',now()+interval '180 days 1 hour',$4,'scheduled',$5)",[sources.calendar_event,ids.agency,ids.claim,staff.membershipId,staff.principalId]);
  await admin.query("INSERT INTO portal_requests(id,agency_id,claim_id,policyholder_id,category,title,body,status) VALUES($1,$2,$3,$4,'general','T2339 exact source request','T2339 permitted request body','new')",[sources.portal_request,ids.agency,ids.claim,ids.holder]);
  await admin.query("INSERT INTO policyholder_portal_identities(agency_id,policyholder_id,identity_id,status) VALUES($1,$2,$3,'active') ON CONFLICT DO NOTHING",[ids.agency,ids.holder,staff.principalId]);
  const shapes={claim:['claim.created',{stagePresent:true,workflowVersion:1}],task:['task.created',{checklistRequired:false}],document:['document.metadata_registered',{status:'metadata_only',visibility:'internal',version:1}],claim_note:['claim_note.created',{changedFields:['title','body','classification'],visibility:'internal'}],calendar_event:['calendar_event.created',{claimId:ids.claim,eventType:'inspection'}],portal_request:['portal_request.created',{claimId:ids.claim,category:'general'}]};
  async function event(agency,actor,kind,id,offset){const eventId=randomUUID(),[type,changes]=shapes[kind];assertSafeAuditChanges(type,changes);await admin.query("INSERT INTO audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id,occurred_at) VALUES($1,$2,$3,$4,$5,$6,'success',$7,'T2339 synthetic precondition',now()+$8*interval '1 second')",[eventId,agency,actor,type,kind,id,changes,offset]);return eventId;}
  for(const[kind,id]of Object.entries(sources))events.push({id:await event(ids.agency,staff.principalId,kind,id,events.length),kind,sourceId:id});
  const hiddenNote=randomUUID(),hiddenTask=randomUUID(),hiddenDoc=randomUUID(),hiddenCalendar=randomUUID();
  await admin.query("INSERT INTO claim_notes(id,agency_id,claim_id,title,body,classification,created_by) VALUES($1,$2,$3,'PRIVATE hidden note','PRIVATE restricted body','restricted',$4)",[hiddenNote,ids.agency,ids.claim,otherActor]);
  await admin.query("INSERT INTO tasks(id,agency_id,claim_id,title,assignee_membership_id,priority,status,created_by) VALUES($1,$2,$3,'PRIVATE hidden task',$4,'normal','open',$5)",[hiddenTask,ids.agency,ids.claim,otherMember,otherActor]);
  await admin.query("INSERT INTO documents(id,agency_id,claim_id,document_type,file_name,media_type,classification,scan_status,status,visibility,created_by) VALUES($1,$2,$3,'other','PRIVATE hidden.pdf','application/pdf','restricted','not_uploaded','metadata_only','internal',$4)",[hiddenDoc,ids.agency,ids.claim,otherActor]);
  await admin.query("INSERT INTO calendar_events(id,agency_id,claim_id,title,event_type,starts_at,ends_at,assignee_membership_id,created_by) VALUES($1,$2,$3,'PRIVATE hidden calendar','inspection',now(),now()+interval '1 hour',$4,$5)",[hiddenCalendar,ids.agency,ids.claim,otherMember,otherActor]);
  const hiddenClaim=(await admin.query('SELECT id FROM claims WHERE agency_id=$1 AND id<>$2 LIMIT 1',[ids.agency,ids.claim])).rows[0]?.id;assert.ok(hiddenClaim);
  const hidden=[await event(ids.agency,otherActor,'claim_note',hiddenNote,20),await event(ids.agency,otherActor,'task',hiddenTask,21),await event(ids.agency,otherActor,'document',hiddenDoc,22),await event(ids.agency,otherActor,'calendar_event',hiddenCalendar,23),await event(ids.agency,otherActor,'claim',hiddenClaim,24)];
  const foreign=(await admin.query('SELECT id FROM claims WHERE agency_id=$1 LIMIT 1',[foreignAgency])).rows[0];assert.ok(foreign);hidden.push(await event(foreignAgency,'81111111-1111-4111-8111-222222222222','claim',foreign.id,25));
  return{sources,events,hidden};
}
export async function homeBusiness(){
  const tables=['claims','clients','tasks','claim_notes','documents','calendar_events','portal_requests','idempotency_records','approval_requests','agency_integration_inbox_drafts','agency_integration_inbox_events'];const out={};
  for(const table of tables)out[table]=(await admin.query('SELECT to_jsonb(t) AS row FROM '+table+' t WHERE agency_id=ANY($1::uuid[]) ORDER BY to_jsonb(t)::text',[[ids.agency,foreignAgency]])).rows;
  return out;
}
export async function homeAudits(){return(await admin.query('SELECT id,event_type,object_id,changes FROM audit_events WHERE agency_id=ANY($1::uuid[]) ORDER BY id',[[ids.agency,foreignAgency]])).rows;}

