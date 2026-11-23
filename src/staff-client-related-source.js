import{captureStaffHomeClaimFocus,staffHomeClaimFocusCurrent}from'./staff-home-claim-focus.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const changed=()=>Object.assign(Error('The related record changed.'),{status:404});
export async function openStaffClientRelatedSource(context,client,{clientId,row,kind},proof,{openTask,document:doc=globalThis.document}={}){
 if(!['claim','task','document','claim_note','calendar_event'].includes(kind)||!uuid.test(clientId||'')||!row||!proof())return false;
 const auth=context.staffAuthSession.snapshot,agency=auth.selectedAgency?.agencyId,member=auth.selectedAgency?.membershipId,role=auth.selectedAgency?.role;
 const current=()=>proof()&&context.staffAuthSession.snapshot===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency?.agencyId===agency&&auth.selectedAgency?.membershipId===member&&auth.selectedAgency?.role===role&&context.staffClaimsView==='client-directory';
 const id=row.objectId??row.id,claimId=kind==='claim'?row.claimId??row.id:row.claimId;if(!uuid.test(id||'')||claimId!==null&&!uuid.test(claimId||''))return false;
 const required=['clients.read',...(claimId?['claims.read']:[]),...(kind==='task'?['tasks.read']:kind==='document'?['documents.read']:kind==='claim_note'?['notes.read']:kind==='calendar_event'?['calendar.read']:[])];
 const focus=captureStaffHomeClaimFocus(doc,{selector:kind==='document'?'[data-document-source-heading]':kind==='claim_note'?'[data-note-source-heading]':kind==='calendar_event'?'[data-calendar-source-heading]':'h1'});
 try{
  if(!current())return false;const caps=await client.readCapabilitiesSnapshot();if(!current())return false;if(caps.role!==role)throw Object.assign(Error(),{status:401});if(!required.every(k=>caps.capabilities.includes(k)))throw Object.assign(Error(),{status:403});
  if(kind==='task'&&claimId===null){const task=await client.readTask(id);if(!current())return false;if(task.id!==id||task.clientId!==clientId||task.claimId!==null)throw changed();if(typeof openTask!=='function')return false;await openTask(id,current);return true}
  const claim=await client.read(claimId);if(!current())return false;if(claim.id!==claimId||claim.clientId!==clientId||kind==='claim'&&id!==claimId)throw changed();
  if(kind==='task'){const task=await client.readTask(id);if(!current())return false;if(task.id!==id||task.claimId!==claimId||task.clientId!==null)throw changed();if(typeof openTask!=='function')return false;await openTask(id,current);return true}
  const options={};if(kind==='document'){await client.readClaimDocument(claimId,id);options.sourceDocumentId=id}else if(kind==='claim_note'){await client.readNote(claimId,id);options.sourceNoteId=id}else if(kind==='calendar_event'){await client.readCalendarEvent(claimId,id);options.sourceCalendarEventId=id}
  if(!current())return false;await context.loadStaffClaimDetail(claimId,clientId,options);focus.finish(()=>staffHomeClaimFocusCurrent(context,auth,claimId,clientId),context.staffAuthGate);return true;
 }finally{focus.cancel()}
}
