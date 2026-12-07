import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryDirectory} from './staff-entry-client-directory.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {sharedText,waitShared,flushShared} from './staff-shared-view-dom-fixture.js';
import {agencyId,membershipId,claimId,reviewerId as id,batchId,deferred} from './staff-import-center-test-fixture.js';

async function setup(t,lang='en'){
  const doc=sourceDocument(lang),make=doc.createElement.bind(doc);
  doc.createElement=tag=>{const n=make(tag);n.ownerDocument=doc;return n;};
  const root=doc.createElement('div');root.ownerDocument=doc;doc.body.append(root);
  const auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}};
  const state={caps:['clients.read','claims.read'],scope:1,contact:'hidden',queries:[],capsReads:0,sessions:0};
  const parent={id,displayName:'Synthetic customer',status:'active',version:1,email:'SECRET_EMAIL',phone:'SECRET_PHONE'};
  const row={id:claimId,clientId:id,claimNumber:'EXACT_CLAIM',stage:'intake',status:'open'};
  const page=items=>({items,nextCursor:null});
  const api={
    readCapabilitiesSnapshot:async()=>{state.capsReads++;return {role:'adjuster',capabilities:[...state.caps],accessPolicyVersion:state.scope,
      accessPolicy:{clientContactVisibility:state.contact,mortgageVisibility:'hidden'}};},
    readClients:async args=>{state.queries.push(args);return args.cursor? page([parent]):{items:[{...parent,id:agencyId}],nextCursor:'next'};},
    readClient:async key=>({...parent,id:key}),readProperties:async key=>page([{id:batchId,clientId:key,status:'active',city:'City',
      region:'FL',postalCode:'12345',addressLine1:'Synthetic property',mortgage:'SECRET_MORTGAGE'}]),
    readPolicies:async key=>{await state.hold?.promise;return page([{id:batchId,clientId:key,status:'active',carrierName:'Synthetic carrier',
      effectiveDate:'2026-01-01',policyNumber:'SECRET_POLICY'}]);},
    list:async({clientId})=>page([{...row,clientId}]),read:async(claim,client)=>{assert.equal(claim,claimId);assert.equal(client,id);
      await state.holdClaim?.promise;return {...row,...state.override,clientName:parent.displayName,lossDate:'2026-01-01',region:'FL',version:1};}};
  const records=new Map(),store={get length(){return records.size;},key:i=>[...records.keys()][i]??null,getItem:k=>records.get(k)??null,setItem:(k,v)=>records.set(k,v),removeItem:k=>records.delete(k)};
  const host=mountStaffEntryDirectory({workspace:root,storage:()=>store,current:()=>true,getContext:()=>auth,clientFor:()=>api,
    t:(es,en)=>lang==='en'?en:es,onSessionExpired:()=>state.sessions++});t.after(()=>host.dispose());
  const all=()=>root.querySelectorAll('*'),by=(key,value)=>all().find(n=>Object.hasOwn(n.dataset,key)&&(value===undefined||n.dataset[key]===value));
  const wait=(key,value)=>waitShared(()=>by(key,value)),click=(key,value)=>{const n=by(key,value);assert.ok(n,key);n.events.click();};
  async function enter(){
    const input=by('staffDirectorySearch');input.value='Synthetic';all().find(n=>n.tagName==='form').events.submit({preventDefault(){}});
    await wait('staffDirectoryNext');click('staffDirectoryNext');await wait('staffDirectoryClient',id);
    click('staffDirectoryClient',id);await wait('staffDirectoryProfile',id);
  }
  await wait('staffDirectoryNext');return {doc,state,api,records,all,by,click,wait,enter,text:()=>sharedText(root)};
}
test('client directory preserves search, cursor and keyboard return through scoped property, policy and exact claim reads',async t=>{
  for(const lang of ['en','es']){
    const h=await setup(t,lang);await h.enter();assert.match(h.text(),/Synthetic property/);
    h.click('staffDirectoryTab','policies');await h.wait('staffDirectoryProfile');assert.match(h.text(),/Synthetic carrier/);
    assert.doesNotMatch(h.text(),/SECRET_/);
    h.click('staffDirectoryTab','claims');await h.wait('staffDirectoryClaim',claimId);h.click('staffDirectoryClaim',claimId);
    await h.wait('staffClaimSummary',claimId);assert.equal(h.doc.activeElement,h.by('staffClaimSummary'));
    h.click('staffDirectoryBackClient');await h.wait('staffDirectoryClaim');assert.equal(h.doc.activeElement,h.by('staffDirectoryClaim'));
    h.click('staffDirectoryBackList');await h.wait('staffDirectoryClient',id);assert.equal(h.doc.activeElement,h.by('staffDirectoryClient',id));
    assert.equal(h.by('staffDirectorySearch').value,'Synthetic');assert.equal(h.state.queries.at(-1).cursor,'next');
  }
});
test('retiring a pending policy read prevents its late result from restoring customer data',async t=>{
  const h=await setup(t);await h.enter();h.state.hold=deferred();h.click('staffDirectoryTab','policies');await flushShared();
  assert.equal(h.by('staffDirectoryProfile'),undefined);h.click('staffDirectoryBackList');await h.wait('staffDirectoryClient',id);
  h.state.hold.resolve();await flushShared();assert.equal(h.by('staffDirectoryProfile'),undefined);assert.doesNotMatch(h.text(),/Synthetic carrier|SECRET_/);
});
test('revoking only claim access during a held summary leaves the reverified client and properties with a newly scoped directory cursor',async t=>{
  const h=await setup(t);await h.enter();h.click('staffDirectoryTab','claims');await h.wait('staffDirectoryClaim');
  h.state.holdClaim=deferred();h.click('staffDirectoryClaim');await flushShared();h.state.caps=['clients.read'];h.state.scope++;
  h.state.holdClaim.resolve();await h.wait('staffDirectoryProfile',id);
  assert.equal(h.by('staffClaimSummary'),undefined);assert.equal(h.by('staffDirectoryTab','claims'),undefined);
  assert.equal(h.by('staffDirectoryTab','properties').attrs['aria-pressed'],'true');assert.match(h.text(),/Synthetic property/);
  assert.doesNotMatch(h.text(),/EXACT_CLAIM|SECRET_/);
  h.click('staffDirectoryBackList');await h.wait('staffDirectoryNext');assert.equal(h.state.queries.at(-1).cursor,null);
  assert.equal(h.state.queries.at(-1).q,'Synthetic');
});
test('parent and session denial, wrong claim owner, empty and transport errors render without stale detail',async t=>{
  const h=await setup(t);await h.enter();h.click('staffDirectoryTab','claims');await h.wait('staffDirectoryClaim');
  h.state.override={clientId:batchId};h.click('staffDirectoryClaim');await waitShared(()=>h.all().some(n=>n.attrs.role==='alert'));
  assert.equal(h.by('staffClaimSummary'),undefined);assert.equal(h.by('staffDirectoryProfile'),undefined);
  h.click('staffDirectoryBackList');await h.wait('staffDirectoryClient',id);
  h.api.readClient=async()=>{throw Object.assign(Error(),{status:403});};h.click('staffDirectoryClient',id);
  await waitShared(()=>h.all().some(n=>n.attrs.role==='alert'));assert.doesNotMatch(h.text(),/Synthetic customer|SECRET_/);
  h.api.readClients=async()=>{throw Error();};h.click('staffDirectoryBackList');await h.wait('staffDirectoryRetry');
  h.api.readClients=async()=>({items:[],nextCursor:null});h.click('staffDirectoryRetry');await waitShared(()=>h.text().includes('No clients'));
  h.api.readClients=async()=>{throw Object.assign(Error(),{status:401});};h.all().find(n=>n.tagName==='form').events.submit({preventDefault(){}});
  await waitShared(()=>h.state.sessions===1);
});

async function mortgageSetup(t,lang='en'){
  const h=await setup(t,lang),model={visible:true,write:true,calls:[],pages:[],clientPages:[],propertyPages:[]};
  const property={id:batchId,clientId:id,addressLine1:'Verified address',version:1};
  const record={id:claimId,propertyId:batchId,status:'archived',loanStatus:'active',escrowStatus:'unknown',lastVerifiedOn:null,lenderName:'Synthetic lender',version:3};
  h.api.readCapabilitiesSnapshot=async()=>({role:'adjuster',capabilities:['clients.read',...(model.write?['clients.write']:[])],
    accessPolicyVersion:1,accessPolicy:{mortgageVisibility:model.visible?'visible':'hidden'}});
  h.api.clientAssets=()=>({read:async()=>({...property,...model.parent})});
  async function page({status,cursor}){
    model.pages.push({status,cursor}); await model.hold?.promise;
    if(status==='active')return {items:[],nextCursor:null};
    return cursor?{items:[{...record}],nextCursor:null}:{items:[{...record,id:agencyId,lenderName:'First lender'}],nextCursor:'next'};
  }
  h.api.readClientMortgages=(_id,options)=>{model.clientPages.push({...options});return page(options);};
  h.api.readMortgages=(_id,options)=>{
    model.propertyPages.push({...options});
    if(model.propertyFirstPageTarget&&options.status==='archived'&&!options.cursor){
      model.pages.push({status:options.status,cursor:options.cursor});return Promise.resolve({items:[{...record}],nextCursor:'next'});
    }
    return page(options);
  };
  h.api.clientMortgages=()=>({read:async()=>({...record}),write:async(...args)=>{
    model.calls.push(args);if(model.reject)throw Object.assign(Error(),{status:412});
    Object.assign(record,args[5],{version:record.version+1});
    if(model.lost)throw Error();return {...record};
  },intent:async(...args)=>{model.intent=args;return {state:'committed',recordId:record.id};}});
  await h.enter();
  const archived=async(byProperty=false)=>{
    if(byProperty)h.click('staffDirectoryPropertyMortgages',batchId);else h.click('staffDirectoryTab','mortgages');
    await h.wait('staffDirectoryRelationStatus');const sel=h.by('staffDirectoryRelationStatus');sel.value='archived';sel.events.change();
    await h.wait('staffDirectoryRelatedNext');h.click('staffDirectoryRelatedNext');await h.wait('staffDirectoryMortgage',claimId);
  };
  const review=async(change=true)=>{
    h.click('staffDirectoryMortgage',claimId);await h.wait('staffMortgageEdit');h.click('staffMortgageEdit');await h.wait('staffMortgageReview');
    if(change){
      h.all().find(n=>n.name==='loanStatus').value='paid_off';
      h.all().find(n=>n.name==='escrowStatus').value='escrowed';h.all().find(n=>n.name==='lastVerifiedOn').value='2026-01-05';
    }
    h.all().find(n=>n.tagName==='form').events.submit({preventDefault(){}});await h.wait('staffMortgageConfirm');
    return h.by('staffMortgageConfirm');
  };
  return {...h,model,record,archived,review};
}
test('property maintenance and mortgage navigation return focus to their specific property controls',async t=>{
  const h=await mortgageSetup(t);
  h.click('staffDirectoryProperty',batchId);await h.wait('staffAssetEdit');
  h.click('staffAssetEdit');await h.wait('staffAssetReview');
  h.click('staffAssetBack');await h.wait('staffDirectoryProperty',batchId);
  assert.equal(h.doc.activeElement,h.by('staffDirectoryProperty',batchId));

  h.click('staffDirectoryPropertyMortgages',batchId);await h.wait('staffMortgageBackProperties');
  h.click('staffMortgageBackProperties');await h.wait('staffDirectoryPropertyMortgages',batchId);
  assert.equal(h.doc.activeElement,h.by('staffDirectoryPropertyMortgages',batchId));
});
test('an archived mortgage on page two keeps its property, lender and status and returns focus after one reviewed correction',async t=>{
  for(const property of [false,true]){
    const h=await mortgageSetup(t,property?'es':'en');await h.archived(property);
    assert.ok(h.by('staffDirectoryMortgage',claimId).attrs['aria-label'].includes('Verified address · '+claimId));
    if(property)assert.ok(h.all().some(n=>n.tagName==='h4'&&n.textContent==='Verified address'));
    const reviewed=await h.review();
    assert.equal(reviewed.textContent,property?'Confirmar corrección':'Confirm correction');assert.equal(reviewed.disabled,false);
    assert.equal(h.all().some(n=>n.tagName==='dt'&&n.textContent===(property?'Estado':'Status')),false);
    assert.equal(h.doc.activeElement,h.by('staffMortgageConfirm'));const confirm=h.by('staffMortgageConfirm');
    assert.equal(h.all().find(n=>n.id===confirm.attrs['aria-describedby']).textContent,'Verified address · '+batchId+' · '+claimId);
    confirm.events.click();confirm.events.click();
    await h.wait('staffDirectoryMortgage',claimId);assert.equal(h.doc.activeElement,h.by('staffDirectoryMortgage',claimId));
    assert.equal(h.model.calls.length,1);assert.deepEqual(h.model.calls[0].slice(0,5),[id,batchId,'update',claimId,3]);
    assert.deepEqual(h.model.calls[0][5],{lenderName:'Synthetic lender',status:'archived',loanStatus:'paid_off',escrowStatus:'escrowed',lastVerifiedOn:'2026-01-05'});
    assert.deepEqual(h.model.pages.at(-1),{status:'archived',cursor:'next'});assert.equal(h.records.size,0);
  }
});
test('mortgage attribute review keeps the archived status for unchanged and changed edits',async t=>{
  for(const [change,lang,expectedDisabled] of [[false,'es',true],[true,'en',false]]){
    const h=await mortgageSetup(t,lang);await h.archived();const confirm=await h.review(change);
    assert.equal(confirm.textContent,lang==='es'?'Confirmar corrección':'Confirm correction');
    assert.equal(confirm.disabled,expectedDisabled);
    assert.equal(h.all().some(n=>n.tagName==='dt'&&n.textContent===(lang==='es'?'Estado':'Status')),false);
    assert.doesNotMatch(h.text(),/Archivado\s*→|Archived\s*→/);
    if(!expectedDisabled)assert.equal(h.doc.activeElement,confirm);
  }
});
test('a mortgage 412 or lost write capability retires review and leaves the authorized mortgage visible',async t=>{
  for(const loss of ['version','write']){
    const h=await mortgageSetup(t);await h.archived();await h.review();
    if(loss==='version')h.model.reject=true;else h.model.write=false;
    h.click('staffMortgageConfirm');await h.wait('staffDirectoryProfile',id);
    assert.equal(h.model.calls.length,loss==='version'?1:0);assert.equal(h.records.size,0);
    assert.equal(h.by('staffMortgageConfirm'),undefined);assert.ok(h.by('staffDirectoryTab','mortgages'));
  }
});
test('a lost mortgage response retains an opaque journal and GET recovers its exact original target and key',async t=>{
  const h=await mortgageSetup(t);await h.archived();await h.review();h.model.lost=true;h.click('staffMortgageConfirm');
  await h.wait('staffMortgageRecover');const raw=[...h.records.values()][0];assert.doesNotMatch(raw,/Synthetic lender|paid_off|2026-01-05/);
  h.click('staffMortgageRecover');await h.wait('staffDirectoryMortgage',claimId);assert.equal(h.records.size,0);
  assert.equal(h.model.calls.length,1);assert.deepEqual(h.model.intent.slice(0,7),[id,batchId,'update',claimId,3,h.model.calls[0][6],'read']);
});
test('hidden mortgage scope or a foreign property prevents adoption of a delayed lender page',async t=>{
  for(const loss of ['hidden','foreign']){
    const h=await mortgageSetup(t);await h.archived();h.model.hold=deferred();h.click('staffDirectoryRelatedPrevious');await flushShared();
    if(loss==='hidden')h.model.visible=false;else h.model.parent={clientId:agencyId};h.model.hold.resolve();
    await waitShared(()=>h.by('staffDirectoryProfile')||h.all().some(n=>n.attrs.role==='alert'));
    assert.doesNotMatch(h.text(),/First lender|Synthetic lender/);assert.equal(h.by('staffMortgageEdit'),undefined);
    if(loss==='hidden')assert.equal(h.by('staffDirectoryTab','mortgages'),undefined);
  }
});

test('checking an original receipt from the client profile opens the verified mortgage when it is off the current page',async t=>{
  const h=await mortgageSetup(t);await h.archived();await h.review();h.model.lost=true;h.click('staffMortgageConfirm');
  await h.wait('staffMortgageRecover');h.click('staffDirectoryBackList');await h.wait('staffDirectoryClient',id);
  h.click('staffDirectoryClient',id);await h.wait('staffMortgageRecover');h.model.propertyFirstPageTarget=true;h.click('staffMortgageRecover');
  await h.wait('staffMortgageDetail',claimId);assert.match(h.text(),/Mortgage correction confirmed/);
  assert.match(h.text(),/Version 4/);assert.match(h.text(),/Paid off/);
  assert.equal(h.doc.activeElement.textContent,'Synthetic lender');assert.equal(h.model.calls.length,1);
  assert.ok(h.model.clientPages.some(options=>options.status==='archived'&&options.cursor===null));
  assert.equal(h.model.propertyPages.some(options=>options.status==='archived'&&options.cursor===null),false);
  h.click('staffMortgageBack');await h.wait('staffDirectoryMortgage',agencyId);
  assert.equal(h.by('staffDirectoryRelationStatus').value,'archived');assert.equal(h.model.pages.at(-1).cursor,null);
});

test('recovering a mortgage from its selected property tab preserves the archived page and return focus',async t=>{
  const h=await mortgageSetup(t);await h.archived(true);await h.review();h.model.lost=true;h.click('staffMortgageConfirm');
  await h.wait('staffMortgageRecover');
  assert.equal(h.by('staffDirectoryRelationStatus').value,'archived');
  assert.deepEqual(h.model.pages.at(-1),{status:'archived',cursor:'next'});
  h.click('staffMortgageRecover');await h.wait('staffDirectoryMortgage',claimId);
  assert.equal(h.by('staffDirectoryRelationStatus').value,'archived');
  assert.deepEqual(h.model.pages.at(-1),{status:'archived',cursor:'next'});
  assert.equal(h.doc.activeElement,h.by('staffDirectoryMortgage',claimId));
  h.click('staffMortgageBackProperties');await h.wait('staffDirectoryPropertyMortgages',batchId);
  assert.equal(h.doc.activeElement,h.by('staffDirectoryPropertyMortgages',batchId));
});

function seedHistoricalCreation(h){
  const marker={v:1,entity:'mortgage',kind:'create',clientId:id,propertyId:batchId,targetId:null,expectedVersion:null,key:claimId,
    digest:'a'.repeat(64),role:'adjuster',createdAt:Date.now()};
  h.records.set('ocs.staff-client-asset.v1:'+agencyId+':'+membershipId+':'+id,JSON.stringify(marker));
  return marker;
}
test('authorized historical mortgage creation recovers only its original GET and opens the committed record',async t=>{
  const h=await mortgageSetup(t);const m=seedHistoricalCreation(h);
  h.click('staffDirectoryTab','properties');await h.wait('staffMortgageRecover');assert.match(h.text(),/creation.*awaiting confirmation/);
  h.click('staffMortgageRecover');await h.wait('staffMortgageDetail',claimId);
  assert.deepEqual(h.model.intent.slice(0,7),[id,batchId,'create',null,null,m.key,'read']);assert.match(h.text(),/Mortgage creation confirmed/);
  assert.equal(h.model.calls.length,0);assert.equal(h.records.size,0);
});
test('historical unknown requires confirmation to fence while legacy preserves the exact original marker',async t=>{
  for(const outcome of ['unknown','legacy']){
    const h=await mortgageSetup(t);const m=seedHistoricalCreation(h),intents=[];
    h.api.clientMortgages=()=>({intent:async(...args)=>{intents.push(args);return {state:args[6]==='fence'?'cancelled':outcome,recordId:null};}});
    h.click('staffDirectoryTab','properties');await h.wait('staffMortgageRecover');h.click('staffMortgageRecover');await h.wait('staffMortgageBack');
    assert.equal(h.records.size,1);assert.equal(intents.length,1);assert.equal(h.by('staffMortgageEdit'),undefined);
    if(outcome==='legacy'){assert.match(h.text(),/original Client360 tab/);assert.equal(h.by('staffMortgageFence'),undefined);continue;}
    h.click('staffMortgageFence');assert.equal(intents.length,1);assert.equal(h.doc.activeElement,h.by('staffMortgageConfirmFence'));
    h.click('staffMortgageConfirmFence');await h.wait('staffDirectoryProfile',id);
    assert.deepEqual(intents.map(args=>args.slice(0,7)),[[id,batchId,'create',null,null,m.key,'read'],[id,batchId,'create',null,null,m.key,'fence']]);
    assert.equal(h.records.size,0);
  }
});
test('hidden mortgage visibility conceals historical pending creation and unrelated client has independent asset actions',async t=>{
  const h=await mortgageSetup(t);seedHistoricalCreation(h);h.model.visible=false;
  h.click('staffDirectoryTab','properties');await h.wait('staffDirectoryProfile',id);
  assert.equal(h.by('staffMortgageRecover'),undefined);assert.doesNotMatch(h.text(),/mortgage|lender/i);
  h.click('staffDirectoryBackList');await h.wait('staffDirectoryClient',agencyId);h.click('staffDirectoryClient',agencyId);await h.wait('staffDirectoryProfile',agencyId);
  assert.ok(h.by('staffDirectoryNewProperty'));assert.equal(h.by('staffMortgageRecover'),undefined);
  assert.equal(h.model.intent,undefined);assert.equal(h.records.size,1);
});

async function carrierSetup(t){
  const h=await setup(t),candidates=[agencyId,membershipId].map((key,i)=>({id:key,version:i+1,status:'active',displayName:'Synthetic & Carrier',referenceCode:'REF-'+i}));
  const state={write:true,reads:[],writes:[],intents:[],policy:{id:claimId,clientId:id,propertyId:batchId,status:'active',version:2,
    carrierName:'Legacy carrier',effectiveDate:'2025-01-01',expirationDate:null},binding:null};
  h.api.readCapabilitiesSnapshot=async()=>({role:'adjuster',capabilities:['clients.read',...(state.write?['clients.write']:[])],accessPolicy:{}});
  h.api.readPolicies=async(clientId,cursor,{status})=>({items:status===state.policy.status?[{...state.policy,clientId}]:[],nextCursor:null});
  h.api.clientAssets=()=>({
    read:async(_client,kind)=>{if(state.denied)throw Object.assign(Error(),{status:404});return kind==='policy'?{...state.policy}:{id:batchId,clientId:id,version:1,addressLine1:'Verified property'};},
    carrierLink:async()=>{const p=state.policy,c=state.binding,link={policyId:p.id,policyVersion:p.version,clientId:id,carrierId:c?.id??null,carrierName:p.carrierName,carrierVersion:c?.version??null,currentCarrierStatus:c?.status??null,currentCarrierVersion:c?.version??null};await state.hold?.promise;return link;},
    write:async(...args)=>{state.writes.push(args);if(state.failure)throw Object.assign(Error(),{status:state.failure});
      state.binding={...candidates.find(c=>c.id===args[5].carrierId)};state.policy.carrierName=state.binding.displayName;state.policy.version++;
      if(state.lost)throw Error();return {...state.policy};},
    intent:async(...args)=>{state.intents.push(args);return {state:'committed',recordId:claimId};}
  });
  h.api.carriers=()=>({list:async({cursor})=>{state.reads.push(cursor);return{items:[{...candidates[cursor?1:0]}],nextCursor:cursor?null:'catalog-2'};},
    read:async key=>({...candidates.find(c=>c.id===key)})});
  await h.enter();h.click('staffDirectoryTab','policies');await h.wait('staffDirectoryPolicy',claimId);
  const detail=async()=>{h.click('staffDirectoryPolicy',claimId);await h.wait('staffPolicyCarrierDetail',claimId);};
  const choose=async(index=1)=>{
    await detail();h.click('staffPolicyCarrierEdit');await h.wait('staffPolicyCarrierOption',agencyId);
    if(index){h.click('staffPolicyCarrierNext');await h.wait('staffPolicyCarrierOption',membershipId);}
    h.click('staffPolicyCarrierOption',candidates[index].id);
    if(index){h.click('staffPolicyCarrierPrevious');await h.wait('staffPolicyCarrierOption',agencyId);}
    h.click('staffPolicyCarrierReview');await h.wait('staffPolicyCarrierConfirm');
  };
  return {...h,candidates,model:state,choose,detail};
}
test('policy association distinguishes paginated homonyms, retains selection and confirms only the reviewed three-field PATCH',async t=>{
  const h=await carrierSetup(t);await h.choose();const confirm=h.by('staffPolicyCarrierConfirm');
  assert.equal(h.doc.activeElement,confirm);const descriptions=confirm.attrs['aria-describedby'].split(' ').map(ref=>h.all().find(n=>n.id===ref).textContent);
  assert.ok(descriptions[0].includes(claimId)&&descriptions[1].includes(membershipId)&&descriptions[1].includes('REF-1'));
  confirm.events.click();confirm.events.click();await h.wait('staffDirectoryPolicy');assert.equal(h.doc.activeElement,h.by('staffDirectoryPolicy'));
  assert.equal(h.records.size,0);assert.deepEqual(h.model.writes[0].slice(0,6),[id,'policy','update',claimId,2,{carrierId:membershipId,carrierVersion:2,carrierName:'Synthetic & Carrier'}]);
  await h.choose(0);h.click('staffPolicyCarrierConfirm');await h.wait('staffDirectoryPolicy');
  assert.equal(h.model.writes.length,2);assert.equal(h.model.writes[1][5].carrierId,agencyId);
});
test('stale carrier, archived candidate, and definitive Policy 412 each require a fresh review and leave no spurious marker',async t=>{
  for(const race of ['changed','archived','412']){
    const h=await carrierSetup(t);await h.choose();
    if(race==='changed')h.candidates[1].version++;
    else if(race==='archived')h.candidates[1].status='archived';else h.model.failure=412;
    h.click('staffPolicyCarrierConfirm');await h.wait('staffDirectoryPolicy');assert.equal(h.model.writes.length,race==='412'?1:0);
    assert.equal(h.records.size,0);assert.match(h.text(),/Reopen the policy/);
  }
});
test('uncertain Policy update is recovered with its original key and version only after write access is restored',async t=>{
  const h=await carrierSetup(t);await h.choose();h.model.lost=true;h.click('staffPolicyCarrierConfirm');await h.wait('staffDirectoryPolicy');
  const [original]=h.model.writes;assert.equal(h.records.size,1);
  h.model.write=false;await h.detail();assert.ok(h.text().includes(membershipId));assert.equal(h.by('staffPolicyCarrierEdit'),undefined);assert.equal(h.by('staffPolicyCarrierRecover'),undefined);
  assert.equal(h.model.policy.expirationDate,null);
  h.model.policy.expirationDate='2028-08-31';h.model.policy.version++;h.model.write=true;h.click('staffPolicyCarrierBack');await h.wait('staffPolicyCarrierRecover');h.click('staffPolicyCarrierRecover');
  await h.wait('staffPolicyCarrierDetail');assert.match(h.text(),/Policy update confirmed · Version 3/);assert.match(h.text(),/Version 4/);
  assert.match(sharedText(h.by('staffPolicyCarrierDetail',claimId)),/2025-01-01 – 2028-08-31/);
  assert.deepEqual(h.model.intents[0],[id,'policy','update',claimId,2,original[6],'read']);assert.equal(h.model.writes.length,1);assert.equal(h.records.size,0);
});
test('a retained carrier binding cannot restore the detail when the client is reassigned with unchanged capabilities',async t=>{
  const h=await carrierSetup(t);h.model.hold=deferred();h.click('staffDirectoryPolicy');await flushShared();
  h.model.denied=true;h.model.hold.resolve();await h.wait('staffDirectoryProfile');
  assert.equal(h.by('staffPolicyCarrierDetail'),undefined);assert.equal(h.by('staffPolicyCarrierEdit'),undefined);assert.equal(h.model.reads.length,0);
});

test('an archived policy shows the archived catalog snapshot without touching the catalog editor',async t=>{
  const h=await carrierSetup(t);h.model.policy.status='archived';h.model.binding={...h.candidates[0],status:'archived'};
  const filter=h.by('staffDirectoryRelationStatus');filter.value='archived';filter.events.change();await h.wait('staffDirectoryPolicy',claimId);
  await h.detail();assert.match(h.text(),/Current catalog · Archived/);assert.equal(h.by('staffPolicyCarrierEdit'),undefined);
  assert.deepEqual(h.model.reads,[]);assert.equal(h.model.writes.length,0);
  h.click('staffPolicyCarrierBack');await h.wait('staffDirectoryPolicy');assert.equal(h.by('staffDirectoryRelationStatus').value,'archived');
  assert.equal(h.doc.activeElement,h.by('staffDirectoryPolicy',claimId));
});
test('a detached choice or pending detail from A cannot reopen A after navigating to another client',async t=>{
  const h=await carrierSetup(t);h.model.hold=deferred();h.click('staffDirectoryPolicy');await flushShared();
  h.click('staffDirectoryBackList');await h.wait('staffDirectoryPrevious');h.click('staffDirectoryPrevious');
  await h.wait('staffDirectoryClient',agencyId);h.click('staffDirectoryClient',agencyId);await h.wait('staffDirectoryProfile',agencyId);
  h.model.hold.resolve();await flushShared();assert.ok(h.by('staffDirectoryProfile',agencyId));
  assert.equal(h.by('staffPolicyCarrierDetail'),undefined);assert.equal(h.model.writes.length,0);assert.equal(h.model.reads.length,0);
});

test('a historical Policy date update marker recovers under its original command without attributing a carrier change',async t=>{
  for(const state of ['committed','legacy','unknown']){
    const h=await carrierSetup(t),m={v:1,entity:'policy',kind:'update',clientId:id,targetId:claimId,expectedVersion:1,key:membershipId,
      digest:'e'.repeat(64),role:'adjuster',createdAt:Date.now()};
    const original=JSON.stringify(m),key='ocs.staff-client-asset.v1:'+agencyId+':'+membershipId+':'+id;
    h.records.set(key,original);
    h.model.policy.version=5;h.model.policy.effectiveDate='2025-03-15';
    const api=h.api.clientAssets;h.api.clientAssets=()=>({...api(),intent:async(...args)=>{h.model.intents.push(args);return {state,recordId:state==='committed'?claimId:null};}});
    h.click('staffDirectoryTab','policies');await h.wait('staffPolicyCarrierRecover');
    h.click('staffPolicyCarrierRecover');await h.wait('staffPolicyCarrierDetail',claimId);
    assert.deepEqual(h.model.intents,[[id,'policy','update',claimId,1,m.key,'read']]);assert.equal(h.model.writes.length,0);
    if(state==='committed'){
      assert.match(h.text(),/Policy update confirmed · Version 2/);assert.match(h.text(),/Version 5/);
      assert.match(h.text(),/2025-03-15/);assert.doesNotMatch(h.text(),/Policy carrier updated/);assert.equal(h.records.size,0);
    }else{assert.equal(h.records.get(key),original);assert.equal(Boolean(h.by('staffPolicyCarrierFence')),state==='unknown');}
  }
});

test('direct client task uses only task write and client read for reviewed edits, completion and explicit reasoned reopening',async t=>{
  const h=await setup(t);h.state.caps=['clients.read','tasks.read','tasks.write','tasks.reopen'];
  const item={id:claimId,clientId:id,claimId:null,title:'Direct task',assigneeMembershipId:membershipId,status:'open',priority:'normal',dueAt:null,version:2,checklistRequired:false};
  const writes=[];h.api.readTask=async()=>({...item});
  h.api.readTasks=async(parent,options)=>{assert.deepEqual(parent,{clientId:id});return{items:options.status&&options.status!==item.status?[]:[{...item}],nextCursor:null};};
  h.api.readTaskAssignees=async parent=>{assert.deepEqual(parent,{claimId:null,clientId:id});return {items:[{membershipId:agencyId,role:'adjuster',displayLabel:'Synthetic assignee'}],nextCursor:null};};
  h.api.updateTask=async(parent,key,version,fields)=>{assert.deepEqual(parent,{claimId:null,clientId:id});assert.equal(key,claimId);assert.equal(version,item.version);writes.push(fields);Object.assign(item,fields);item.version++;return {...item};};
  h.api.reopenTask=async(parent,key,version,reason)=>{assert.deepEqual(parent,{claimId:null,clientId:id});assert.equal(key,claimId);assert.equal(version,item.version);writes.push(reason);item.status='open';item.version++;return {...item};};
  h.api.readTaskWriteIntent=async(key,input)=>({taskId:key,...input,state:'committed',recordId:key});
  await h.enter();h.click('staffDirectoryTab','tasks');await h.wait('staffDirectoryNewTask');h.click('staffDirectoryTask',claimId);
  await h.wait('staffTaskEdit');h.click('staffTaskEdit');await h.wait('staffTaskEditReview');
  const title=h.all().find(n=>n.name==='title');title.value='Reviewed title';h.all().find(n=>n.name==='assigneeMembershipId').value=agencyId;
  h.click('staffTaskEditReview');await h.wait('staffTaskChangeConfirm');h.click('staffTaskChangeConfirm');await h.wait('staffTaskTransition','done');
  h.click('staffTaskTransition','done');await h.wait('staffTaskChangeConfirm');h.click('staffTaskChangeConfirm');await h.wait('staffTaskReopen');
  h.click('staffTaskReopen');assert.equal(h.by('staffTaskChangeConfirm'),undefined);
  h.all().find(n=>n.name==='reason').value='Review again';h.click('staffTaskReopen');await h.wait('staffTaskChangeConfirm');h.click('staffTaskChangeConfirm');await h.wait('staffTaskEdit');
  assert.deepEqual(writes,[{title:'Reviewed title',assigneeMembershipId:agencyId},{status:'done'},'Review again']);
  h.click('staffDirectoryBackContext');await h.wait('staffDirectoryTask',claimId);assert.equal(h.doc.activeElement,h.by('staffDirectoryTask'));
});
test('direct policy metadata and claim notes obey independent source access and return to the same client row',async t=>{
  const h=await setup(t);let visible=true;
  h.api.readCapabilitiesSnapshot=async()=>({role:'adjuster',capabilities:[...h.state.caps],accessPolicy:{mortgageVisibility:visible?'visible':'hidden',documentAccess:'all',noteAccess:'all'}});
  h.state.caps=['clients.read','documents.read','notes.read'];const doc={id:batchId,clientId:id,claimId:null,documentType:'policy_source',status:'metadata_only',classification:'restricted',fileName:'Direct policy.pdf',version:2};
  h.api.readDocuments=async()=>({items:visible?[doc]:[],nextCursor:null});h.api.readPolicyDocument=async(c,d)=>{assert.equal(c,id);assert.equal(d,batchId);return doc;};
  const note={id:agencyId,claimId,title:'Approved note',body:'Synthetic note body',classification:'internal',status:'active',createdAt:'2026-01-01',updatedAt:'2026-01-01',version:2};
  h.api.readClientNotes=async()=>({items:[note],nextCursor:null});h.api.readNote=async(c,n)=>{assert.equal(c,claimId);assert.equal(n,agencyId);return note;};
  await h.enter();h.click('staffDirectoryTab','documents');await h.wait('staffDirectorySource');h.click('staffDirectorySource');await h.wait('staffDirectorySourceDetail',batchId);
  h.click('staffDirectoryBackContext');await h.wait('staffDirectorySource');assert.equal(h.doc.activeElement,h.by('staffDirectorySource'));
  h.click('staffDirectoryTab','notes');await h.wait('staffDirectoryProfile');assert.match(h.text(),/Approved note/);assert.equal(h.by('staffDirectorySource'),undefined);
  h.state.caps.push('claims.read');h.click('staffDirectoryTab','notes');await h.wait('staffDirectorySource');h.click('staffDirectorySource');await h.wait('staffDirectorySourceDetail',agencyId);
  assert.match(h.text(),/Synthetic note body/);visible=false;h.click('staffDirectoryBackContext');await h.wait('staffDirectoryProfile');h.click('staffDirectoryTab','documents');await h.wait('staffDirectoryProfile');assert.doesNotMatch(h.text(),/Direct policy.pdf/);
});

test('client task creation uses a reviewed assignee and recovers the same committed intent in read-only mode',async t=>{
  const h=await setup(t);h.state.caps=['clients.read','tasks.read','tasks.write'];
  let created=null,nonce=null;const lookups=[];
  h.api.readTasks=async()=>({items:created?[{...created}]:[],nextCursor:null});
  h.api.readTask=async key=>{assert.equal(key,created.id);return {...created};};
  h.api.clientAssets=()=>({});
  h.api.clientTasks=()=>({
    assignees:async parent=>{assert.equal(parent,id);return{items:[{membershipId,role:'adjuster',displayLabel:'Chosen member'}],nextCursor:null};},
    write:async(parent,body,key)=>{assert.equal(parent,id);assert.equal(nonce,null);nonce=key;
      created={id:claimId,claimId:null,clientId:id,...body,status:'open',version:1};throw Error('Synthetic lost response');},
    intent:async(parent,key,mode)=>{assert.equal(parent,id);assert.equal(key,nonce);assert.equal(mode,'read');lookups.push(key);return{state:'committed',recordId:claimId};},
    read:async()=>({...created})
  });
  await h.enter();h.click('staffDirectoryTab','tasks');await h.wait('staffDirectoryNewTask');h.click('staffDirectoryNewTask');
  await h.wait('clientRelationFocus','asset:field:title');
  h.by('clientRelationFocus','asset:field:title').value='New client task';
  h.by('clientRelationFocus','asset:field:assigneeMembershipId').value=membershipId;
  h.all().find(n=>n.tagName==='form').events.submit({preventDefault(){}});await h.wait('clientRelationFocus','asset:confirm');
  assert.match(h.text(),/Chosen member/);h.click('clientRelationFocus','asset:confirm');await waitShared(()=>h.records.size>0);await flushShared();
  assert.doesNotMatch([...h.records.values()].join(' '),/New client task|Chosen member/);
  h.state.caps=['clients.read','tasks.read'];h.click('staffDirectoryBackList');await h.wait('staffDirectoryClient',agencyId);
  h.click('staffDirectoryNext');await h.wait('staffDirectoryClient',id);h.click('staffDirectoryClient',id);await h.wait('staffDirectoryTaskRecover');
  assert.equal(h.by('staffDirectoryNewTask'),undefined);h.click('staffDirectoryTaskRecover');await h.wait('staffHomeTaskDetail',claimId);
  assert.deepEqual(lookups,[nonce]);assert.equal(h.records.size,0);assert.equal(h.by('staffTaskEdit'),undefined);
});
test('client activity opens only the exact claim source and keeps independent resources after a subresource denial',async t=>{
  const h=await setup(t);h.state.caps=['clients.read','claims.read','activity.read','notes.read'];
  const event={id:batchId,claimId,objectType:'claim_note',objectId:agencyId,eventType:'claim_note.created',result:'success',occurredAt:'2026-01-02'};
  const note={id:agencyId,claimId,title:'Activity note',body:'Sensitive note body',classification:'internal',status:'active',createdAt:'2026-01-02',updatedAt:'2026-01-02',version:1};
  const calls=[];let hold=null;h.api.readClientActivity=async(clientId)=>{assert.equal(clientId,id);return {items:[event],nextCursor:null};};
  h.api.readNote=async(c,n)=>{calls.push([c,n]);await hold?.promise;return note;};
  await h.enter();h.click('staffDirectoryTab','activity');await h.wait('staffDirectorySource',batchId);
  h.click('staffDirectorySource',batchId);await h.wait('staffDirectorySourceDetail',agencyId);assert.deepEqual(calls,[[claimId,agencyId],[claimId,agencyId]]);
  h.click('staffDirectoryBackContext');await h.wait('staffDirectorySource',batchId);assert.equal(h.doc.activeElement,h.by('staffDirectorySource',batchId));
  hold=deferred();h.click('staffDirectorySource',batchId);await flushShared();h.state.caps=h.state.caps.filter(k=>k!=='notes.read');hold.resolve();
  await h.wait('staffDirectoryProfile',id);assert.match(h.text(),/claim_note.created/);assert.doesNotMatch(h.text(),/Sensitive note body/);
  assert.equal(h.by('staffDirectorySource'),undefined);assert.ok(h.by('staffDirectoryTab','activity'));
});

test('classification changed during a held source response hides the prior document even when agency permissions remain unchanged',async t=>{
  const h=await setup(t);h.state.caps=['clients.read','documents.read'];const hold=deferred(),start=deferred();let calls=0,revoked=false;
  h.api.readCapabilitiesSnapshot=async()=>({role:'adjuster',capabilities:h.state.caps,accessPolicy:{mortgageVisibility:'visible',documentAccess:'standard_only'}});
  const r={id:batchId,clientId:id,claimId:null,documentType:'policy_source',fileName:'Original private.pdf',classification:'internal',status:'metadata_only',version:1};
  h.api.readDocuments=async()=>({items:revoked?[]:[r],nextCursor:null});h.api.readPolicyDocument=async()=>{
    if(++calls===1){start.resolve();await hold.promise;return r;}throw Object.assign(Error(),{status:404});
  };
  await h.enter();h.click('staffDirectoryTab','documents');await h.wait('staffDirectorySource');h.click('staffDirectorySource');await start.promise;
  revoked=true;hold.resolve();await h.wait('staffDirectoryProfile',id);assert.equal(calls,2);
  assert.equal(h.by('staffDirectorySourceDetail'),undefined);assert.doesNotMatch(h.text(),/Original private/);
});

for(const kind of ['documents','notes','activity','tasks'])test('a held '+kind+' page cannot reveal a withdrawn row when client and capability versions are stable',async t=>{
  const h=await setup(t);h.state.caps=['clients.read','tasks.read','documents.read','activity.read','claims.read','notes.read'];
  const hold=deferred(),start=deferred(),calls=[];const stale={id:batchId,clientId:id,claimId:kind==='tasks'?null:claimId,status:'active',classification:'internal',
    title:'Withdrawn title',fileName:'Withdrawn file',eventType:'Withdrawn event'};
  const method={documents:'readDocuments',notes:'readClientNotes',activity:'readClientActivity',tasks:'readTasks'}[kind];
  h.api[method]=async (...args)=>{calls.push(args);if(calls.length===1){start.resolve();await hold.promise;return {items:[stale],nextCursor:'old-cursor'};}return {items:[],nextCursor:null};};
  await h.enter();h.click('staffDirectoryTab',kind);await start.promise;assert.doesNotMatch(h.text(),/Withdrawn/);
  hold.resolve();await h.wait('staffDirectoryProfile');assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
  assert.doesNotMatch(h.text(),/Withdrawn/);assert.match(h.text(),/No records/);assert.equal(h.by('staffDirectoryRelatedNext'),undefined);
});
test('an empty second verification of the last context page returns to its first page under the same filter',async t=>{
  const h=await setup(t);h.state.caps=['clients.read','notes.read'];const calls=[];
  const row={id:batchId,claimId,title:'Visible archived note',classification:'internal',status:'archived'};let lastPageReads=0;
  h.api.readClientNotes=async(_id,o)=>{calls.push({...o});if(o.status==='active')return {items:[],nextCursor:null};
    if(!o.cursor)return {items:[row],nextCursor:lastPageReads?null:'cursor'};
    return {items:++lastPageReads===1?[{...row,id:agencyId,title:'Withdrawn on last page'}]:[],nextCursor:null};};
  await h.enter();h.click('staffDirectoryTab','notes');await h.wait('staffDirectoryRelationStatus');
  const filter=h.by('staffDirectoryRelationStatus');filter.value='archived';filter.events.change();await h.wait('staffDirectoryRelatedNext');
  h.click('staffDirectoryRelatedNext');await waitShared(()=>h.text().includes('Showing the first page'));
  assert.equal(h.by('staffDirectoryRelationStatus').value,'archived');assert.doesNotMatch(h.text(),/Withdrawn on last page/);
  assert.equal(h.by('staffDirectoryRelatedPrevious'),undefined);assert.deepEqual(calls.slice(-4).map(c=>c.cursor),['cursor','cursor',null,null]);
});

async function maintenanceSetup(t,lang='en'){
  const h=await setup(t,lang);
  const p={id:batchId,clientId:id,addressLine1:'Original address',city:'Orlando',region:'FL',postalCode:'32801',status:'active',version:1};
  const policy={id:claimId,clientId:id,propertyId:batchId,carrierName:'Archived carrier snapshot',effectiveDate:'2026-02-10',expirationDate:'2026-05-10',status:'active',version:2};
  const m={p,policy,caps:['clients.read','clients.write','activity.read'],writes:[],intents:[],histories:[],policyReads:[]};
  h.api.readCapabilitiesSnapshot=async()=>({role:'adjuster',capabilities:[...m.caps],accessPolicy:{}});
  h.api.readProperties=async(parent,cursor,{status})=>({items:p.status===status?[{...p,clientId:parent}]:[],nextCursor:null});
  h.api.readPolicies=async(parent,cursor,opts)=>{m.policyReads.push(opts);return {items:policy.status===opts.status?[{...policy,clientId:parent}]:[],nextCursor:null};};
  h.api.clientAssets=()=>({
    carrierLink:async()=>({clientId:id,policyId:claimId,policyVersion:policy.version,carrierId:agencyId,carrierVersion:2,carrierName:policy.carrierName,currentCarrierVersion:5,currentCarrierStatus:'archived'}),
    read:async(parent,entity,key)=>{const source=entity==='property'?p:policy;const current={...source};assert.equal(parent,id);assert.equal(key,source.id);if(m.hold){const delay=m.hold;m.hold=null;m.started.resolve();await delay.promise;}if(m.foreign)return {...current,clientId:agencyId};return current;},
    write:async(parent,entity,kind,key,v,delta,nonce)=>{const source=entity==='property'?p:policy;assert.equal(parent,id);assert.equal(v,source.version);assert.equal(key,source.id);m.writes.push({delta,nonce});if(m.reject)throw Object.assign(Error(),{status:m.reject});Object.assign(source,delta);source.version++;
      if(m.lost)throw Error();return {...source};},
    intent:async(...args)=>{m.intents.push(args);return {state:'committed',recordId:args[3]};},
    history:async(parent,entity,key,opts)=>{m.histories.push(opts);return {clientId:parent,assetId:key,entity,items:[{eventType:entity+'.updated',result:'success',occurredAt:'2026-01-02T03:04:05.123456Z',changedFields:entity==='policy'?['effectiveDate']:['postalCode']}],nextCursor:opts.cursor?null:'page2'};}
  });
  await h.enter();
  const open=async entity=>{
    if(entity==='property')h.click('staffDirectoryProperty',batchId);
    else{h.click('staffDirectoryTab','policies');await h.wait('staffDirectoryPolicy',claimId);h.click('staffDirectoryPolicy',claimId);await h.wait('staffPolicyMaintenance');h.click('staffPolicyMaintenance');}
    await h.wait('staffAssetDetail');
  };
  const edit=async()=>{h.click('staffAssetEdit');await h.wait('staffAssetReview');};
  const field=name=>h.all().find(n=>n.name===name);
  const review=()=>h.all().find(n=>n.tagName==='form').events.submit({preventDefault(){}});
  return {...h,m,open,edit,field,review};
}

test('the Policy editor keeps invalid intervals in the form, focuses the changed boundary, and sends a deliberate null expiration',async t=>{
  for(const lang of ['es','en']){
    const h=await maintenanceSetup(t,lang);await h.open('policy');await h.edit();
    h.field('effectiveDate').value='2026-06-01';h.review();
    assert.equal(h.doc.activeElement,h.field('effectiveDate'));assert.equal(h.field('effectiveDate').value,'2026-06-01');
    assert.equal(h.by('staffAssetConfirm'),undefined);assert.match(h.text(),lang==='es'?/vencimiento debe ser igual o posterior/:/Expiration must be on or after/);
    h.field('effectiveDate').value='2026-02-10';h.field('expirationDate').value='2025-02-10';h.review();
    assert.equal(h.doc.activeElement,h.field('expirationDate'));assert.equal(h.m.writes.length,0);
    h.field('expirationDate').value='';h.review();await h.wait('staffAssetConfirm');assert.equal(h.doc.activeElement,h.by('staffAssetConfirm'));
    h.click('staffAssetConfirm');await h.wait('staffAssetEdit');
    assert.deepEqual(h.m.writes.map(w=>w.delta),[{expirationDate:null}]);assert.equal(h.m.policy.version,3);
    assert.match(h.text(),/Archived carrier snapshot/);assert.ok(h.text().includes(agencyId));
    h.click('staffAssetHistory');await h.wait('staffAssetHistoryNext');assert.match(h.text(),/2026-01-02T03:04:05.123456Z/);
    h.click('staffAssetHistoryNext');await h.wait('staffAssetHistoryPrevious');assert.equal(h.m.histories.at(-1).cursor,'page2');
  }
});
test('Property ZIP and status changes use separate explicit reviews, preserve dependencies on 409, and reopen the same record after archive',async t=>{
  const h=await maintenanceSetup(t);await h.open('property');await h.edit();h.field('postalCode').value='32802';h.review();await h.wait('staffAssetConfirm');
  assert.match(h.text(),/Portal checks ZIP/);h.click('staffAssetConfirm');await h.wait('staffAssetStatus');
  h.click('staffAssetStatus');await h.wait('staffAssetConfirm');h.m.reject=409;h.click('staffAssetConfirm');await h.wait('staffDirectoryProperty',batchId);
  assert.equal(h.records.size,0);assert.equal(h.m.p.status,'active');assert.equal(h.m.p.version,2);assert.equal(h.doc.activeElement,h.by('staffDirectoryProperty',batchId));
  h.m.reject=0;await h.open('property');h.click('staffAssetStatus');await h.wait('staffAssetConfirm');h.click('staffAssetConfirm');await h.wait('staffAssetStatus');
  assert.equal(h.m.p.status,'archived');assert.equal(h.by('staffAssetDetail').dataset.staffAssetDetail,batchId);
  h.click('staffAssetStatus');await h.wait('staffAssetConfirm');h.click('staffAssetConfirm');await h.wait('staffAssetStatus');assert.equal(h.m.p.status,'active');
  h.click('staffAssetPolicies');await h.wait('staffAssetPolicy',claimId);assert.equal(h.m.policyReads.at(-1).propertyId,batchId);
  assert.deepEqual(h.m.writes.map(w=>w.delta),[{postalCode:'32802'},{status:'archived'},{status:'archived'},{status:'active'}]);
});
test('Property receipt remains opaque on lost write authority and shows the later material version after the original GET',async t=>{
  const h=await maintenanceSetup(t);await h.open('property');await h.edit();h.field('city').value='Reviewed city';h.review();await h.wait('staffAssetConfirm');
  h.m.lost=true;h.click('staffAssetConfirm');await h.wait('staffAssetRecover');
  const original=h.m.writes[0];assert.equal(h.records.size,1);assert.doesNotMatch([...h.records.values()][0],/Reviewed city/);
  h.m.caps=['clients.read'];await h.open('property');assert.equal(h.by('staffAssetEdit'),undefined);assert.equal(h.by('staffAssetRecover'),undefined);
  h.m.p.city='Later city';h.m.p.version++;h.m.caps.push('clients.write');h.click('staffAssetBack');await h.wait('staffAssetRecover');
  h.click('staffAssetRecover');await h.wait('staffAssetDetail',batchId);assert.match(h.text(),/Update confirmed · Version 2/);assert.match(h.text(),/Version 3/);assert.match(h.text(),/Later city/);
  assert.deepEqual(h.m.intents,[[id,'property','update',batchId,1,original.nonce,'read']]);assert.equal(h.m.writes.length,1);assert.equal(h.records.size,0);
});
test('a stale Property review does not overwrite the winning change and an already-open foreign Property response is redacted',async t=>{
  const h=await maintenanceSetup(t);await h.open('property');await h.edit();h.field('city').value='Proposed';h.review();await h.wait('staffAssetConfirm');
  h.m.p.city='Winner';h.m.p.version++;h.click('staffAssetConfirm');await h.wait('staffDirectoryProperty');assert.equal(h.m.writes.length,0);
  assert.match(h.text(),/record changed/);const delay=deferred();h.m.hold=delay;h.m.started=deferred();h.click('staffDirectoryProperty');await h.m.started.promise;
  h.m.foreign=true;delay.resolve();await h.wait('staffDirectoryProfile');assert.equal(h.by('staffAssetDetail'),undefined);
});

test('retiring only asset write authority during confirmation restores the exact read-only property without sending',async t=>{
  const h=await maintenanceSetup(t);await h.open('property');await h.edit();h.field('postalCode').value='32822';h.review();await h.wait('staffAssetConfirm');
  assert.ok(h.by('staffAssetConfirm').attrs['aria-describedby'].includes('asset-portal-impact-'));
  h.m.caps=['clients.read'];h.click('staffAssetConfirm');await h.wait('staffAssetDetail',batchId);
  assert.equal(h.by('staffAssetEdit'),undefined);assert.equal(h.by('staffAssetHistory'),undefined);assert.equal(h.m.writes.length,0);assert.equal(h.records.size,0);
  assert.match(h.text(),/32801/);assert.doesNotMatch(h.text(),/32822/);
});
test('a held property history response from A cannot populate B after navigation',async t=>{
  const h=await maintenanceSetup(t);await h.open('property');const hold=deferred(),start=deferred();const assets=h.api.clientAssets;
  h.api.clientAssets=()=>({...assets(),history:async()=>{start.resolve();await hold.promise;return {clientId:id,entity:'property',assetId:batchId,
    items:[{eventType:'property.updated',result:'success',occurredAt:'PRIVATE_DATE_A',changedFields:['postalCode']}],nextCursor:null};}});
  h.click('staffAssetHistory');await start.promise;h.click('staffDirectoryBackList');await h.wait('staffDirectoryPrevious');h.click('staffDirectoryPrevious');
  await h.wait('staffDirectoryClient',agencyId);h.click('staffDirectoryClient',agencyId);await h.wait('staffDirectoryProfile',agencyId);
  const focus=h.doc.activeElement;hold.resolve();await flushShared();assert.equal(h.by('staffAssetDetail'),undefined);
  assert.ok(h.by('staffDirectoryProfile',agencyId));assert.doesNotMatch(h.text(),/PRIVATE_DATE_A/);assert.equal(h.doc.activeElement,focus);
});
