import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryActivitySource} from './staff-entry-home-source.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {waitShared,sharedText,flushShared} from './staff-shared-view-dom-fixture.js';
import {homeAgency as claimId,homeTaskId as id,homeMember as clientId,homeDeferred} from './staff-home-test-fixture.js';

function setup(t,config={}){
  const doc=sourceDocument('en'),target=doc.createElement('main');target.ownerDocument=doc;doc.body.append(target);
  const state={caps:['claims.read','activity.read','documents.read'],lost:0,expired:0,queries:0,version:2,policy:1,...config};
  const client={readCapabilitiesSnapshot:async()=>({role:'adjuster',capabilities:state.caps,accessPolicyVersion:state.policy,accessPolicy:{documentAccess:'standard_only',mortgageVisibility:'hidden'}}),
    read:async(parent,customer)=>{assert.equal(parent,claimId);assert.equal(customer,clientId);return {id:parent,clientId:customer,version:state.version};},
    readClaimDocument:async(parent,source)=>{assert.equal(parent,claimId);assert.equal(source,id);state.queries++;await state.held?.promise;
      if(state.status)throw Object.assign(Error(),{status:state.status});
      return {id,claimId,documentType:'photo',fileName:'<Synthetic file>.txt',classification:'internal',status:'metadata_only',byteSize:10,
        mediaType:'text/plain',visibility:'internal',policyholderId:'UNAUTHORIZED_HOLDER',version:2,scanStatus:'not_uploaded',...state.record};}};
  const view=mountStaffEntryActivitySource({target,client,claimId,clientId,source:{kind:'document',id,claimId},authorized:c=>c.accessPolicyVersion===1,current:()=>true,
    t:(_es,en)=>en,onSourceLost:()=>state.lost++,onSessionExpired:()=>state.expired++});t.after(()=>view.dispose());
  const by=k=>target.querySelectorAll('*').find(n=>Object.hasOwn(n.dataset,k));
  return {view,state,doc,by,text:()=>sharedText(target)};
}
test('a read-only document source renders authorized literal metadata by ID with focus and retries a transient GET',async t=>{
  const h=setup(t,{status:503});await waitShared(()=>h.by('staffHomeSourceRefresh'));assert.ok(!h.by('documentSourceHeading'));
  h.state.status=0;h.by('staffHomeSourceRefresh').events.click();await waitShared(()=>h.by('documentSourceHeading'));
  assert.equal(h.doc.activeElement,h.by('documentSourceHeading'));assert.equal(h.doc.activeElement.dataset.documentSourceId,id);
  assert.equal(h.doc.activeElement.textContent,'<Synthetic file>.txt');assert.doesNotMatch(h.text(),/UNAUTHORIZED_HOLDER/);
  assert.equal(h.state.queries,2);
});
test('classification, Mortgage, changed parent and unauthorized responses clear the exact source',async t=>{
  for(const config of [{record:{classification:'restricted'}},{record:{documentType:'mortgage_statement'}},{record:{claimId:clientId}},
    {record:{id:clientId}},{status:403},{status:404},{status:409},{status:401}]){
    const h=setup(t,config);await waitShared(()=>h.state.lost+h.state.expired===1);assert.ok(!h.by('documentSourceHeading'));
    assert.doesNotMatch(h.text(),/Synthetic file/);assert.equal(h.state.expired,config.status===401?1:0);
  }
});
test('a retained metadata response cannot remount the source or move focus after exit or revocation',async t=>{
  for(const leave of [true,false]){
    const held=homeDeferred(),h=setup(t,{held});await waitShared(()=>h.state.queries===1);
    const outside=h.doc.createElement('button');h.doc.body.append(outside);outside.focus();
    if(leave)h.view.dispose();else h.state.caps=h.state.caps.filter(k=>k!=='documents.read');
    held.resolve();await flushShared();assert.ok(!h.by('documentSourceHeading'));assert.equal(h.doc.activeElement,outside);
    assert.equal(h.state.lost,leave?0:1);
  }
});
test('note and calendar use typed source metadata, verified membership, exact Claim and agency time zone',async t=>{
  const common={id,claimId,title:'<Synthetic title>',version:2},at='2027-01-15T18:30:00Z';
  for(const kind of ['claim_note','calendar_event']){
    const doc=sourceDocument('es'),root=doc.createElement('main');root.ownerDocument=doc;doc.body.append(root);
    const calls=[],state={denied:0,lost:0};
    const caps={role:'adjuster',capabilities:['activity.read','claims.read',kind==='claim_note'?'notes.read':'calendar.read'],accessPolicy:{noteAccess:'standard_only'}};
    const client={readCapabilitiesSnapshot:async()=>caps,read:async(parent,customer)=>({id:parent,clientId:customer,version:2}),
      readNote:async(parent,key)=>{calls.push([parent,key]);return {...common,classification:'internal',status:'archived',body:'<Synthetic text>',createdAt:at,updatedAt:at};},
      readCalendarEvent:async(parent,key)=>{calls.push([parent,key]);return {...common,eventType:'inspection',status:'scheduled',description:'<Synthetic description>',
        location:'<Synthetic location>',startsAt:at,endsAt:'2027-01-15T19:30:00Z',assigneeMembershipId:null};},
      calendar:async()=>({context:async lane=>{assert.equal(lane,'events');return {timeZone:'America/Chicago',settingsVersion:1};}})};
    const handle=mountStaffEntryActivitySource({target:root,client,claimId,clientId,source:{kind,claimId,id},authorized:()=>true,current:()=>true,
      t:(es)=>es,onSessionExpired:()=>state.denied++,onSourceLost:()=>state.lost++});t.after(()=>handle.dispose());
    const key=kind==='claim_note'?'noteSourceId':'calendarSourceId';await waitShared(()=>doc.activeElement.dataset[key]===id);
    assert.deepEqual(calls,[[claimId,id]]);assert.equal(doc.activeElement.textContent,common.title);assert.equal(root.querySelectorAll('button').length,1);
    if(kind==='claim_note'){assert.match(sharedText(root),/Archivada/);assert.match(sharedText(root),/<Synthetic text>/);}
    else{assert.match(sharedText(root),/America\/Chicago/);assert.match(sharedText(root),/12:30/);assert.match(sharedText(root),/<Synthetic location>/);}
  }
});
test('Portal reads a closed source through its exact Claim, renders the public response literally and preserves agency isolation',async t=>{
  for(const language of ['es','en']){
    const doc=sourceDocument(language),target=doc.createElement('main');target.ownerDocument=doc;doc.body.append(target);
    const row={id,claimId,title:'<Source>',category:'appointment',status:'closed',body:'<b>Literal body</b>',response:'<em>Public answer</em>',
      policyholderId:clientId,createdAt:'2026-10-01T12:00:00Z',updatedAt:'2026-11-02T12:00:00Z',version:3};
    const caps={role:'adjuster',capabilities:['activity.read','claims.read','portal_requests.read']};let held,calls=0,lost=0;
    const client={readCapabilitiesSnapshot:async()=>caps,read:async(parent,customer)=>({id:parent,clientId:customer,version:1}),readPortalRequest:async(parent,ref)=>{
      assert.equal(parent,claimId);assert.equal(ref,id);calls++;await held?.promise;return row;}};
    const view=mountStaffEntryActivitySource({target,client,claimId,clientId,source:{kind:'portal_request',claimId,id},authorized:()=>true,current:()=>true,
      t:(es,en)=>language==='en'?en:es,onSessionExpired:()=>assert.fail(),onSourceLost:()=>lost++});t.after(()=>view.dispose());
    await waitShared(()=>doc.activeElement.dataset.portalRequestSourceId===id);
    assert.equal(doc.activeElement.textContent,row.title);assert.equal(target.querySelectorAll('[data-portal-request-source-response]')[0].textContent,row.response);
    assert.equal(target.querySelectorAll('[data-portal-request-source-body]')[0].textContent,row.body);
    assert.match(sharedText(target),language==='es'?/Cita · Cerrada/:/Appointment · Closed/);
    assert.equal(target.querySelectorAll('button').length,1);
    held=homeDeferred();target.querySelectorAll('button')[0].events.click();await waitShared(()=>calls===2);
    caps.capabilities=['claims.read','activity.read'];held.resolve();await waitShared(()=>lost===1);
    assert.doesNotMatch(sharedText(target),/Public answer|Literal body/);assert.equal(target.querySelectorAll('[data-portal-request-source-heading]').length,0);
  }
});
