import test from 'node:test';
import assert from 'node:assert/strict';
import { claimImportFields, previewClaimImport } from '../packages/ocs-domain/src/import-preview.js';
import { createStaffClaimsWorkspace } from './staff-claims-workspace.js';
import { createStaffImportCenterSdk } from './staff-import-center-sdk.js';
import { staffMembershipFetch } from './staff-membership-fetch.js';
import { agencyId, membershipId, claimId, batchId, deferred } from './staff-import-center-test-fixture.js';

const proposal=(itemCount=1)=>({id:claimId,source:'ClaimWizard',checkpointVersion:12,snapshotGeneration:3,
  itemCount,status:'pending_review',createdAt:'2026-11-20T12:00:00.000Z',conversion:null});
const fieldId=i=>'a0000000-0000-4000-a000-'+String(i).padStart(12,'0');
function preview(size=1) {
  const rows=Array.from({length:size},(_,i)=>({
    sourceRecordId:'PRIVATE-row-'+(i===3?2:i),sourceVersion:'PRIVATE-revision',claimNumber:'PRIVATE-'+i,
    customerName:'PRIVATE customer',lossDate:i===4?'':'2026-11-20',lossType:'water',propertyAddress:'PRIVATE address',
    propertyCity:'Synthetic City',propertyRegion:'FL',propertyPostalCode:'01234',policyholders:['PRIVATE holder'],
    mortgageLenderName:'PRIVATE lender',mortgageLoanStatus:'active',mortgageEscrowStatus:'unknown',customColumn:'PRIVATE custom value',
  }));
  const domain=previewClaimImport({rows,mapping:Object.fromEntries(claimImportFields.map(k=>[k,k])),
    existingClaims:[{claimNumber:'PRIVATE-1',reference:'PRIVATE match'}],previouslyImportedSourceRecordIds:['PRIVATE-row-5'],
    customFieldDefinitions:[{entityType:'client',fieldKey:'fixture_field',label:'PRIVATE label',fieldType:'text'}],
    customFieldMapping:{client:{fixture_field:'customColumn'}}});
  return {...domain,source:'ClaimWizard',synthetic:true,externalServices:false,mappingVersion:41,
    mappedFieldVersions:[{id:fieldId(0),version:5}]};
}
const inject=(previewProposal,timeoutMs)=>createStaffImportCenterSdk({read:()=>assert.fail('Unexpected GET'),previewProposal,timeoutMs});
const workspace=fetchImpl=>createStaffClaimsWorkspace({agencyId,fetchImpl:staffMembershipFetch(fetchImpl,membershipId)}).importCenter();

test('explicit Staff proposal preview verifies one or 100 rows and discards all candidate data',async()=>{
  for(const size of [1,100]) {
    const wire=preview(size);
    if(size===100) {
      assert.deepEqual(wire.counts,{new_candidate:95,existing_match:1,conflict:2,invalid:1,already_imported:1});
      wire.mappedFieldVersions=Array.from({length:50},(_,i)=>({id:fieldId(i),version:i+1}));
    }
    const calls=[];
    const sdk=workspace(async(path,options)=>{calls.push({path,options}); return Response.json(wire);});
    assert.equal(calls.length,0);
    const item=await sdk.previewClaimWizardProposal({proposal:proposal(size)});
    assert.deepEqual(item,{
      proposalId:claimId,source:'ClaimWizard',checkpointVersion:12,snapshotGeneration:3,mappingVersion:41,itemCount:size,
      counts:wire.counts,importableCount:wire.importableCount,requiresReview:wire.requiresReview,
      rows:wire.rows.map(({rowNumber,status})=>({rowNumber,status})),
    });
    assert.ok([item,item.rows,item.counts,...item.rows].every(Object.isFrozen));
    assert.doesNotMatch(JSON.stringify(item),/PRIVATE|mortgage|policyholder|mappedFieldVersions/);
    assert.equal(calls.length,1);
    const [{path,options}]=calls;
    assert.equal(path,'/v1/import-center/provider-sync-proposals/'+claimId+'/preview');
    assert.equal(options.method,'POST');assert.equal(options.credentials,'same-origin');
    assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');
    assert.deepEqual(options.headers,{accept:'application/json','content-type':'application/json','if-match':'"12"','x-ocs-source-version-comparison':'1',
      'x-ocs-agency-id':agencyId,'x-ocs-expected-membership-id':membershipId});
    assert.deepEqual(JSON.parse(options.body),{checkpointVersion:12});
  }
});

test('invalid, obsolete and already converted proposals issue zero requests',async()=>{
  let calls=0;const sdk=inject(()=>calls++);
  const conversion={batchId,status:'draft',version:1,itemCount:1,updatedAt:proposal().createdAt,decidedAt:null};
  for(const patch of [{id:'PRIVATE'},{source:'Airtable'},{checkpointVersion:0},{snapshotGeneration:0},
    {itemCount:0},{itemCount:101},{itemCount:'1'},{status:'stale'},{conversion},{items:['PRIVATE']}]) {
    await assert.rejects(sdk.previewClaimWizardProposal({proposal:{...proposal(),...patch}}));
  }
  await assert.rejects(sdk.previewClaimWizardProposal({proposal:proposal(),sourceRecordIds:['PRIVATE']}));
  await assert.rejects(sdk.previewClaimWizardProposal({proposal:proposal(),signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.equal(calls,0);
});

test('inconsistent mapping, ordinals, classifications, totals or private wire shapes never yield partial results',async()=>{
  const changes=[
    v=>v.source='Airtable',v=>v.synthetic=false,v=>v.externalServices=true,v=>delete v.mappingVersion,v=>v.mappingVersion=1.1,
    v=>v.mappedFieldVersions[0].id='PRIVATE',v=>v.mappedFieldVersions[0].version=0,
    v=>v.mappedFieldVersions.push({...v.mappedFieldVersions[0],id:v.mappedFieldVersions[0].id.toUpperCase()}),
    v=>v.mappedFieldVersions=Array.from({length:51},(_,i)=>({id:fieldId(i),version:1})),v=>v.rows=[],
    v=>v.rows.push(v.rows[0]),v=>v.rows[0].rowNumber=2,v=>v.rows[0].status='approved',v=>v.rows[0].status='invalid',
    v=>v.counts.invalid='0',v=>v.counts.extra=0,v=>v.importableCount=0,v=>v.requiresReview=1,
    v=>v.rows[0].claim.lossType='private',v=>v.rows[0].property.city='x'.repeat(101),
    v=>v.rows[0].mortgage.escrowStatus='private',v=>v.rows[0].client.customFieldReview[0].status='private',
    v=>v.rows[0].client.customFields.fixture_field={secret:true},v=>v.rows[0].issues=Array(257).fill('PRIVATE'),
    v=>v.rows[0].policyholders=Array(11).fill('PRIVATE'),v=>v.rows[0].secret='PRIVATE',
  ];
  for(const change of changes) {
    const raw=preview();change(raw);
    await assert.rejects(inject(()=>raw).previewClaimWizardProposal({proposal:proposal()}),
      {message:'The ClaimWizard preview could not be verified.'});
  }
});

test('authentication, Mortgage denial, missing proposal, changed mapping and stale version never retry or fall back',async()=>{
  for(const status of [401,403,404,409,412]) {
    const urls=[];const sdk=workspace(async(path)=>{urls.push(path);return Response.json({detail:'PRIVATE'},{status});});
    await assert.rejects(sdk.previewClaimWizardProposal({proposal:proposal()}),error=>
      error.status===status && !error.message.includes('PRIVATE'));
    assert.deepEqual(urls,['/v1/import-center/provider-sync-proposals/'+claimId+'/preview']);
  }
  const sdk=workspace(async()=>new Response('PRIVATE truncated JSON'));
  await assert.rejects(sdk.previewClaimWizardProposal({proposal:proposal()}),{message:'The ClaimWizard preview could not be read.'});
});

test('the request captures the reviewed reference and discards late responses after cancellation or deadline',async()=>{
  for(const mode of ['complete','cancel','timeout']) {
    const started=deferred(),held=deferred(),abort=new AbortController();
    const selected=proposal();
    const sdk=inject((id,version,signal)=>{started.resolve({id,version,signal});return held.promise;},mode==='timeout'?30:15000);
    const pending=sdk.previewClaimWizardProposal({proposal:selected,signal:abort.signal});
    selected.id=batchId;selected.checkpointVersion=91;selected.itemCount=7;
    const active=await started.promise;assert.equal(active.id,claimId);assert.equal(active.version,12);
    if(mode==='complete') {
      held.resolve(preview());const item=await pending;
      assert.equal(item.proposalId,claimId);assert.equal(item.checkpointVersion,12);assert.equal(item.itemCount,1);
    } else {
      if(mode==='cancel')abort.abort();
      await assert.rejects(pending,{name:'AbortError'});assert.ok(active.signal.aborted);
      held.resolve(preview());
    }
  }
});

test('source history projects only the declared relation and batch state',async()=>{
  for(const relation of ['same','changed','unknown']){
    const value=preview(6);
    value.rows[5].versionComparison={relation,batchStatus:'reversed'};
    const sdk=inject(async()=>value);
    const projected=await sdk.previewClaimWizardProposal({proposal:proposal(6)});
    assert.deepEqual(projected.rows[5].versionComparison,{relation,batchStatus:'reversed'});
    assert.doesNotMatch(JSON.stringify(projected.rows),/PRIVATE/);
    value.rows[5].versionComparison.sourceVersion='PRIVATE';
    await assert.rejects(sdk.previewClaimWizardProposal({proposal:proposal(6)}));
  }
});
