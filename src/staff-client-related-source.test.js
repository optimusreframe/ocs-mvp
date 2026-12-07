import{test}from'node:test';import assert from'node:assert/strict';import{openStaffClientRelatedSource}from'./staff-client-related-source.js';import{sourceDocument}from'./staff-document-source-test-fixture.js';import{homeDeferred}from'./staff-home-test-fixture.js';
const clientId='21111111-1111-4111-8111-111111111111',claimId='61111111-1111-4111-8111-111111111111',id='93333333-3333-4333-8333-333333333333',other='94444444-4444-4444-8444-444444444444';const tick=()=>new Promise(r=>setImmediate(r));
function fixture(){const doc=sourceDocument('en'),gate=doc.createElement('section');doc.body.append(gate);let owner=true;const auth={mode:'workspace-unavailable',selectedAgency:{agencyId:clientId,membershipId:id,role:'adjuster'}},ctx={staffAuthSession:{snapshot:auth},staffClaimsView:'client-directory',staffAuthGate:gate},calls=[],caps=['clients.read','claims.read','tasks.read','documents.read','notes.read','calendar.read'];const client={async readCapabilitiesSnapshot(){calls.push(['caps']);return{role:'adjuster',capabilities:caps}},async read(c){calls.push(['claim',c]);return{id:c,clientId}},async readTask(r){calls.push(['task',r]);return{id:r,clientId:null,claimId}},async readClaimDocument(c,r){calls.push(['document',c,r]);return{id:r,claimId:c}},async readNote(c,r){calls.push(['note',c,r]);return{id:r,claimId:c}},async readCalendarEvent(c,r){calls.push(['calendar',c,r]);return{id:r,claimId:c}}};ctx.loadStaffClaimDetail=async(c,cl,options)=>{calls.push(['open',c,cl,options]);ctx.staffClaimsView='detail';ctx.staffClaimsDetail={id:c,clientId:cl};ctx.staffClaimsRequestedClaimId=c;ctx.staffClaimsSelectedClientId=cl;ctx.staffClaimsLoading=false;ctx.staffCapabilitiesVerified=true;ctx.staffClaimDetailReadIdentity={current:()=>true,claimId:c,clientId:cl};gate.replaceChildren();const h=doc.createElement(options.sourceDocumentId||options.sourceNoteId||options.sourceCalendarEventId?'h4':'h1');h.textContent='Current source';if(options.sourceDocumentId)h.dataset.documentSourceHeading='';if(options.sourceNoteId)h.dataset.noteSourceHeading='';if(options.sourceCalendarEventId)h.dataset.calendarSourceHeading='';gate.append(h)};
 const options={document:doc,openTask:async(r,proof)=>{assert.equal(proof(),true);calls.push(['openTask',r])}};return{doc,ctx,auth,client,calls,caps,options,proof:()=>owner,setOwner:v=>owner=v};
}
test('Typed related Claim/Document/Note/Calendar sources re-read exact child and parent Client binding, then focus current Source',async()=>{for(const[kind,field]of[['claim',null],['document','sourceDocumentId'],['claim_note','sourceNoteId'],['calendar_event','sourceCalendarEventId']]){const h=fixture(),row=kind==='claim'?{id:claimId,clientId}:{id,claimId,clientId};assert.equal(await openStaffClientRelatedSource(h.ctx,h.client,{clientId,row,kind},h.proof,h.options),true);assert.equal(h.calls[0][0],'caps');assert.deepEqual(h.calls[1],['claim',claimId]);const opened=h.calls.find(c=>c[0]==='open');assert.equal(opened[1],claimId);assert.equal(opened[2],clientId);assert.deepEqual(opened[3],field?{[field]:id}:{});assert.equal(h.doc.activeElement.textContent,'Current source')}});
test('Activity UUID belongs to audit; objectId, not eventid, selects the current source',async()=>{const h=fixture();await openStaffClientRelatedSource(h.ctx,h.client,{clientId,kind:'claim_note',row:{id:other,objectId:id,claimId}},h.proof,h.options);assert.deepEqual(h.calls.find(c=>c[0]==='note'),['note',claimId,id]);assert.equal(h.calls.find(c=>c[0]==='open')[3].sourceNoteId,id)});
test('Direct client Task opens its exact Inbox without inventing Claim and with no claims.read dependency',async()=>{const h=fixture();h.caps.splice(h.caps.indexOf('claims.read'),1);h.client.readTask=async r=>{h.calls.push(['task',r]);return{id:r,clientId,claimId:null}};assert.equal(await openStaffClientRelatedSource(h.ctx,h.client,{clientId,kind:'task',row:{id,claimId:null,clientId}},h.proof,h.options),true);assert.ok(!h.calls.some(c=>c[0]==='claim'));assert.deepEqual(h.calls.at(-1),['openTask',id])});
test('Claim Tasks cannot be mistaken for direct Client Tasks and wrong-parent sources never open',async()=>{for(const scenario of['claimParent','directTask','claimTask']){const h=fixture();let row={id:claimId,clientId},kind='claim';if(scenario==='claimParent')h.client.read=async c=>({id:c,clientId:other});else if(scenario==='directTask'){kind='task';row={id,clientId,claimId:null}}else{kind='task';row={id,objectId:id,claimId};h.client.readTask=async r=>({id:r,clientId:other,claimId:null})}await assert.rejects(openStaffClientRelatedSource(h.ctx,h.client,{clientId,row,kind},h.proof,h.options),e=>e.status===404);assert.ok(!h.calls.some(c=>['open','openTask'].includes(c[0])))}});
test('Current source capabilities deny before record dispatch, including Mortgage-unrelated document permission loss',async()=>{for(const kind of['claim','task','document','claim_note','calendar_event']){const h=fixture();h.caps.length=0;await assert.rejects(openStaffClientRelatedSource(h.ctx,h.client,{clientId,kind,row:{id:kind==='claim'?claimId:id,claimId}},h.proof,h.options),e=>e.status===403);assert.deepEqual(h.calls.map(c=>c[0]),['caps'])}});
test('Every awaited source boundary fences replaced snapshot/member/role/view/proof without opening a stale Claim',async()=>{for(const boundary of['caps','claim','child'])for(const change of['snapshot','member','role','view','proof']){const h=fixture(),gate=homeDeferred();h.client[boundary==='caps'?'readCapabilitiesSnapshot':boundary==='claim'?'read':'readNote']=()=>gate.promise;const task=openStaffClientRelatedSource(h.ctx,h.client,{clientId,kind:'claim_note',row:{id,claimId}},h.proof,h.options);await tick();if(change==='snapshot')h.ctx.staffAuthSession.snapshot={...h.auth};if(change==='member')h.auth.selectedAgency.membershipId=other;if(change==='role')h.auth.selectedAgency.role='accounting';if(change==='view')h.ctx.staffClaimsView='home';if(change==='proof')h.setOwner(false);gate.resolve(boundary==='caps'?{role:'adjuster',capabilities:h.caps}:boundary==='claim'?{id:claimId,clientId}:{id,claimId});assert.equal(await task,false);assert.ok(!h.calls.some(c=>c[0]==='open'))}});

test('Client Directory entry fences Snapshot/role/member/agency/view changes and admits an unchanged bound identity',async()=>{
 const{openStaffClientDirectory}=await import('./staff-auth-gate-view.js');
 const create=()=>{
  const agency={agencyId:clientId,membershipId:id,role:'adjuster'},auth={mode:'workspace-unavailable',selectedAgency:agency},identity=Object.freeze({}),snapshots=new WeakMap();let live=auth;snapshots.set(auth,identity);
  const session={get snapshot(){return live},isCurrentIdentitySnapshot:value=>snapshots.get(value)===identity,sharesCurrentIdentitySnapshot:(left,right)=>snapshots.get(left)===identity&&snapshots.get(right)===identity,inspect:async()=>live};
  const requested=homeDeferred(),gate=homeDeferred(),client={readClients:async()=>({items:[],nextCursor:null}),capabilities:async()=>['clients.read']};let renders=0;
  const owner={current:()=>session.isCurrentIdentitySnapshot(auth)&&session.sharesCurrentIdentitySnapshot(auth,session.snapshot)&&session.snapshot.selectedAgency===agency&&agency.agencyId===clientId&&agency.membershipId===id&&agency.role==='adjuster'};
  const context={staffAuthSession:session,staffClaimsView:'home',staffClaimsClientBindingForSession:async onBound=>{requested.resolve();const binding=await gate.promise;if(onBound(binding)===false)return null;return binding},renderStaffAuthGate:()=>renders++};
  return{agency,auth,session,requested,gate,client,owner,context,get renders(){return renders},snapshot:value=>{live=value}};
 };
 const allowed=create(),allowedOpen=openStaffClientDirectory(allowed.context);await allowed.requested.promise;
 allowed.gate.resolve({client:allowed.client,session:allowed.session,snapshot:allowed.auth,owner:allowed.owner});await allowedOpen;
 assert.ok(allowed.context.staffClientDirectory,'an unchanged current identity mounts');assert.equal(allowed.renders,1);allowed.context.staffClientDirectory.dispose();
 for(const change of['snapshot','role','member','agency','view']){
  const h=create(),opening=openStaffClientDirectory(h.context);await h.requested.promise;
  if(change==='snapshot')h.snapshot({...h.auth});if(change==='role')h.agency.role='accounting';if(change==='member')h.agency.membershipId=other;if(change==='agency')h.agency.agencyId=other;if(change==='view')h.context.staffClaimsView='detail';
  h.gate.resolve({client:h.client,session:h.session,snapshot:h.auth,owner:h.owner});await opening;
  assert.equal(h.context.staffClientDirectory,undefined,change);assert.equal(h.renders,0,change);
 }
});

test('Client Directory binds and starts its first authorized read in the current profile snapshot',async()=>{
 const{openStaffClientDirectory}=await import('./staff-auth-gate-view.js');
 const agency=Object.freeze({agencyId:clientId,membershipId:id,role:'adjuster'}),identity=Object.freeze({}),snapshots=new WeakMap();
 let current={mode:'workspace-unavailable',selectedAgency:agency,agencyProfile:null};snapshots.set(current,identity);
 const session={get snapshot(){return current},isCurrentIdentitySnapshot:value=>snapshots.get(value)===identity,
  sharesCurrentIdentitySnapshot:(left,right)=>snapshots.get(left)===identity&&snapshots.get(right)===identity,
  publishProfile(){current={...current,agencyProfile:{displayName:'Synthetic agency'}};snapshots.set(current,identity)},inspect:async()=>current};
 const bindingStarted=homeDeferred(),releaseSdk=homeDeferred(),staleReads=[],freshReads=[];let renders=0,mounting;
 const clientFor=(boundSnapshot,reads)=>({
  readCapabilitiesSnapshot:async()=>{assert.equal(session.snapshot,boundSnapshot,'capability read uses the exact snapshot bound to this SDK');reads.push('capabilities');return{role:'adjuster',capabilities:['clients.read'],accessPolicy:null}},
  capabilities:async()=>['clients.read'],
  readClients:async()=>{assert.equal(session.snapshot,boundSnapshot,'first Client read uses the exact snapshot bound to this SDK');reads.push('clients');return{items:[],nextCursor:null,customFieldColumns:[]}},
 });
 const auth=current,staleClient=clientFor(auth,staleReads),ctx={staffAuthSession:session,staffClaimsView:'home',renderStaffAuthGate(){renders++;if(ctx.staffClientDirectory)mounting=ctx.staffClientDirectory.mount(doc.body)},staffClaimsClientBindingForSession:async onBound=>{
  const ownerSnapshot=current;bindingStarted.resolve(ownerSnapshot);await releaseSdk.promise;
  const boundSnapshot=current,client=boundSnapshot===auth?staleClient:clientFor(boundSnapshot,freshReads),owner={current:()=>session.isCurrentIdentitySnapshot(ownerSnapshot)&&session.sharesCurrentIdentitySnapshot(ownerSnapshot,session.snapshot)};
  const binding={client,session,snapshot:boundSnapshot,owner};if(onBound(binding)===false)return null;return binding;
 }};
 const doc=sourceDocument('en'),priorDocument=globalThis.document;globalThis.document=doc;
 try{
  const opening=openStaffClientDirectory(ctx);assert.equal(await bindingStarted.promise,auth);
  session.publishProfile();releaseSdk.resolve();await opening;await mounting;
  assert.ok(ctx.staffClientDirectory,ctx.staffClaimsError);assert.equal(ctx.staffClaimsView,'client-directory');assert.equal(renders,1);
  assert.deepEqual(staleReads,[]);assert.deepEqual(freshReads,['capabilities','clients']);
 }finally{ctx.staffClientDirectory?.dispose?.();globalThis.document=priorDocument}
});
