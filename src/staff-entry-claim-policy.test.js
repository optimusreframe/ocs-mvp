import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryClaimPolicy} from './staff-entry-claim-policy.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {waitShared,sharedText} from './staff-shared-view-dom-fixture.js';
import {agencyId,membershipId,claimId,batchId,reviewerId as clientId} from './staff-import-center-test-fixture.js';
import {createStaffClaimsWorkspace} from './staff-claims-workspace.js';
import {prepareClaimUpdate,claimUpdateDigest} from './claim-update-journal.js';

const propertyId='52311111-1111-4111-8111-111111111111',nextId='72411111-1111-4111-8111-111111111111';
const policy=id=>({id,clientId,propertyId,carrierName:'Carrier '+id.slice(0,4),effectiveDate:'2026-01-01',expirationDate:null,status:'active',version:2});
function fixture(t,original=null){
  const doc=sourceDocument('en'),target=doc.createElement('div');target.ownerDocument=doc;doc.body.append(target);
  const identity={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}},map=new Map();
  const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const s={version:4,id:original,customers:true,write:true,read:true,history:true,eligible:true,queries:[],writes:[],gets:[],fences:[],summary:0};
  const parent=()=>({id:claimId,clientId,propertyId,policyId:s.id,version:s.version});
  const api={readCapabilitiesSnapshot:async()=>({role:'adjuster',accessPolicyVersion:1,accessPolicy:{},capabilities:[
    ...(s.read?['claims.read']:[]),...(s.customers?['clients.read']:[]),...(s.write?['claims.write']:[]),...(s.history?['activity.read']:[])]}),
    readClaimPolicyLink:async()=>parent(),clientAssets:()=>({read:async(c,entity,id)=>{assert.equal(c,clientId);
      if(entity==='property'){assert.equal(id,propertyId);return {id,clientId,addressLine1:'Synthetic property',city:'Town',region:'FL',version:1};}
      const row=policy(id);if(!s.eligible&&id===nextId)row.status='archived';return row;}}),
    readPolicies:async(c,cursor,filters)=>{assert.equal(c,clientId);s.queries.push({cursor,filters});
      return {items:(cursor?[nextId]:[batchId]).map(policy),nextCursor:cursor?null:'after'};},
    readRelationshipHistory:async()=>({claimId,items:[{relationType:'claim_policy',changedAt:'2026-12-01',previousPolicyId:null,nextPolicyId:nextId}],nextCursor:null}),
    update:async(id,v,fields,key)=>{assert.equal(id,claimId);s.writes.push({v,fields,key});
      if(s.stale)throw Object.assign(Error(),{status:412});if(!s.unseen){s.version++;s.id=fields.policyId;}
      if(s.drop||s.unseen)throw Error('Unknown receipt');const row=parent();if(s.omitted)delete row.policyId;if(s.readbackMismatch)s.id=batchId;return row;},
    claimUpdates:()=>({readIntent:async(id,{version},key)=>{s.gets.push(key);return {claimId:id,clientId,version,state:s.unseen?'unknown':'committed',recordId:s.unseen?null:id};},
      cancelIntent:async(id,{version},key)=>{s.fences.push(key);return {claimId:id,clientId,version,state:'cancelled',recordId:null};},current:async()=>parent()})};
  let panel;const mount=()=>{panel?.dispose();panel=mountStaffEntryClaimPolicy({target,client:api,claimId,clientId,role:'adjuster',getContext:()=>identity,
    getStorage:()=>storage,current:()=>true,t:(_es,en)=>en,readSummary:async()=>parent(),onSummary:()=>s.summary++,onSessionExpired:()=>assert.fail(),onReadAccessLost:()=>s.read=false});};
  const by=k=>target.querySelectorAll('*').find(n=>Object.hasOwn(n.dataset,'staffClaimPolicy'+k)),wait=k=>waitShared(()=>by(k));
  const click=k=>{assert.ok(by(k),k);by(k).events.click();};
  async function review(){await wait('Next');click('Next');await wait('Choice');assert.equal(by('Choice').dataset.staffClaimPolicyChoice,nextId);
    click('Choice');await wait('Confirm');}mount();t.after(()=>panel.dispose());return {s,map,doc,by,wait,click,review,mount,text:()=>sharedText(target)};
}
test('link and replace review the current and selected policy on the exact second property page',async t=>{
 for(const original of [null,batchId]){const h=fixture(t,original);await h.review();assert.equal(h.doc.activeElement,h.by('Confirm'));
   assert.match(h.text(),/Selected policy/);assert.match(h.text(),original?/Carrier/:/No linked policy/);
   const b=h.by('Confirm');b.events.click();b.events.click();await h.wait('Saved');assert.equal(h.s.writes.length,1);
   assert.deepEqual(h.s.writes[0].fields,{policyId:nextId});assert.equal(h.s.writes[0].v,4);assert.equal(h.s.version,5);
   assert.equal(h.by('Current').dataset.staffClaimPolicyCurrent,nextId);assert.equal(h.map.size,0);
   assert.ok(h.s.queries.every(q=>q.filters.propertyId===propertyId&&q.filters.status==='active'&&q.filters.limit===25));
   h.click('History');await h.wait('Back');assert.match(h.text(),/2026-12-01/);}
});
test('authority, candidate state, and version changes invalidate policy review before dispatch',async t=>{
 for(const issue of ['customers','write','eligible','version','stale']){
   const h=fixture(t,batchId);await h.review();if(issue==='version')h.s.version++;else if(issue==='stale')h.s.stale=true;else h.s[issue]=false;
   h.click('Confirm');await h.wait('Refresh');assert.ok(!h.by('Confirm'));assert.equal(h.s.writes.length,issue==='stale'?1:0);assert.equal(h.map.size,0);
   if(issue==='customers'){assert.doesNotMatch(h.text(),/Carrier|Synthetic property/);assert.ok(h.s.summary>0);}
   if(issue==='write'){assert.ok(h.by('Current'));assert.ok(!h.by('Choice'));}}
});
test('a lost receipt recovers the original claim change and accurately labels a newer policy as current',async t=>{
 const h=fixture(t);await h.review();h.s.drop=true;h.click('Confirm');await h.wait('Recover');
 assert.doesNotMatch([...h.map.values()].join(),new RegExp(nextId+'|Carrier'));h.s.id=batchId;h.s.version++;h.mount();await h.wait('Recover');
 h.click('Recover');await h.wait('Saved');assert.match(h.text(),/later version/);assert.equal(h.by('Current').dataset.staffClaimPolicyCurrent,batchId);
 assert.deepEqual(h.s.gets,[h.s.writes[0].key]);assert.equal(h.map.size,0);assert.equal(h.s.writes.length,1);
});
test('unknown requires a checked fence and a lost client permission conceals policy while checking an existing receipt',async t=>{
 const h=fixture(t);await h.review();h.s.unseen=true;h.click('Confirm');await h.wait('Recover');h.s.customers=false;h.mount();await h.wait('Recover');
 h.click('Recover');await h.wait('PrepareFence');h.click('PrepareFence');await h.wait('ConfirmFence');assert.equal(h.s.fences.length,0);
 h.click('ConfirmFence');await h.wait('Saved');assert.match(h.text(),/Attempt blocked/);assert.doesNotMatch(h.text(),/Carrier|Synthetic property/);
 assert.deepEqual(h.s.fences,[h.s.writes[0].key]);assert.equal(h.map.size,0);
});
test('policy-only SDK sends minimal fields, parents and filters, retains metadata digest shape, and rejects absent or mixed policy reviews',async()=>{
 const requests=[],link={id:claimId,clientId,propertyId,policyId:nextId,version:5};let dto=link;
 const api=createStaffClaimsWorkspace({agencyId,fetchImpl:async(path,options)=>{requests.push({path,options});return {ok:true,status:200,json:async()=>dto};}});
 assert.deepEqual(await api.readClaimPolicyLink(claimId,clientId),link);
 assert.deepEqual(await api.update(claimId,4,{policyId:nextId},membershipId),link);
 assert.deepEqual(JSON.parse(requests.at(-1).options.body),{policyId:nextId});assert.equal(requests.at(-1).options.headers['if-match'],'"4"');
 for(const fields of [{},{policyId:undefined},{policyId:nextId,lossType:'water'}]){await assert.rejects(api.update(claimId,4,fields,membershipId));
   assert.throws(()=>prepareClaimUpdate({claimId,clientId,version:4,fields}));}
 dto={items:[policy(nextId)],nextCursor:null};await api.readPolicies(clientId,'next',{propertyId,status:'active',limit:25});
 const q=new URL(requests.at(-1).path,'https://example.invalid').searchParams;assert.deepEqual(Object.fromEntries(q),{clientId,limit:'25',cursor:'next',status:'active',propertyId});
 dto.items[0].propertyId=batchId;await assert.rejects(api.readPolicies(clientId,null,{propertyId,status:'active'}));
 dto={...link,privateField:'Extra'};await assert.rejects(api.readClaimPolicyLink(claimId,clientId));
 const cmd=prepareClaimUpdate({claimId,clientId,version:4,fields:{lossType:'water',lossDate:'2026-02-01',region:'FL'}});
 const bytes=new TextEncoder().encode(JSON.stringify({domain:'ocs.claim-update.v1',claimId,clientId,version:4,fields:cmd.fields}));
 assert.equal(await claimUpdateDigest(cmd),Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex'));
});
test('explicit unlink reviews the current linked policy and sends only a present null for the reviewed version',async t=>{
  const h=fixture(t,batchId);await h.wait('Unlink');h.click('Unlink');await h.wait('Confirm');
  assert.match(h.text(),/Current policy · Carrier/);assert.match(h.text(),/Selected policy · No linked policy/);
  assert.equal(h.doc.activeElement,h.by('Confirm'));assert.deepEqual(h.s.writes,[]);
  h.click('Back');await h.wait('Unlink');assert.deepEqual(h.s.writes,[]);
  h.click('Unlink');await h.wait('Confirm');const confirm=h.by('Confirm');confirm.events.click();confirm.events.click();
  await h.wait('Saved');assert.deepEqual(h.s.writes.map(({v,fields})=>[v,fields]),[[4,{policyId:null}]]);
  assert.equal(h.s.id,null);assert.equal(h.s.version,5);assert.equal(h.by('Current').dataset.staffClaimPolicyCurrent,'');assert.ok(!h.by('Unlink'));
  assert.match(h.text(),/No linked policy/);assert.equal(h.map.size,0);
});
test('an omitted policy field cannot acknowledge unlink, and a same-version non-null readback cannot display success',async t=>{
  for(const mode of ['omitted','readbackMismatch']){
    const h=fixture(t,batchId);h.s[mode]=true;await h.wait('Unlink');h.click('Unlink');await h.wait('Confirm');h.click('Confirm');
    if(mode==='omitted'){await h.wait('Recover');assert.equal(h.map.size,1);}
    else {await h.wait('Refresh');assert.equal(h.map.size,0);}
    assert.ok(!h.by('Saved'));assert.deepEqual(h.s.writes.map(w=>w.fields),[{policyId:null}]);
  }
});
test('unlink revalidates the original link and client permission; a lost receipt can display a later reassociation',async t=>{
  for(const mode of ['concurrent','customers','lost']){
    const h=fixture(t,batchId);await h.wait('Unlink');h.click('Unlink');await h.wait('Confirm');
    if(mode==='concurrent'){h.s.id=nextId;h.s.version++;}else if(mode==='customers')h.s.customers=false;else h.s.drop=true;
    h.click('Confirm');
    if(mode==='lost'){
      await h.wait('Recover');assert.doesNotMatch([...h.map.values()].join(),new RegExp(batchId+'|Carrier'));h.s.id=nextId;h.s.version++;
      h.mount();await h.wait('Recover');h.click('Recover');await h.wait('Saved');assert.match(h.text(),/later version/);
      assert.equal(h.by('Current').dataset.staffClaimPolicyCurrent,nextId);assert.deepEqual(h.s.gets,[h.s.writes[0].key]);assert.equal(h.s.writes.length,1);
    }else{await h.wait('Refresh');assert.equal(h.s.writes.length,0);assert.ok(!h.by('Confirm'));if(mode==='customers')assert.doesNotMatch(h.text(),/Carrier/);}
  }
});
test('SDK and frozen update distinguish explicit null from a missing field and preserve the old UUID digest',async()=>{
  const cmd=fields=>prepareClaimUpdate({claimId,clientId,version:4,fields}),old=cmd({policyId:nextId}),clear=cmd({policyId:null});
  const legacy=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.claim-update.v1',claimId,clientId,version:4,fields:{policyId:nextId}})))).toString('hex');
  assert.equal(await claimUpdateDigest(old),legacy);assert.notEqual(await claimUpdateDigest(clear),legacy);assert.ok(Object.isFrozen(clear.fields));
  let dto={id:claimId,clientId,propertyId,policyId:null,version:5};const writes=[];
  const api=createStaffClaimsWorkspace({agencyId,fetchImpl:async(_path,options)=>{writes.push({body:JSON.parse(options.body),version:options.headers['if-match']});return {ok:true,status:200,json:async()=>dto};}});
  assert.deepEqual(await api.update(claimId,4,clear.fields,membershipId),dto);assert.deepEqual(writes,[{body:{policyId:null},version:'"4"'}]);
  delete dto.policyId;await assert.rejects(api.update(claimId,4,clear.fields,membershipId));assert.throws(()=>cmd({}));
});
