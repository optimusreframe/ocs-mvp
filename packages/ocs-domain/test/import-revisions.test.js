import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyImportRevision, createSyntheticImportPageReview, DomainError, resolveSyntheticImportPageReview } from '../src/index.js';

const field=(key,baselineValue,sourceValue,ocsValue,owner='human',conflictPolicy='manual_review')=>({key,baselineValue,sourceValue,ocsValue,owner,conflictPolicy});

test('revision comparison classifies source-only, OCS-only, converged, and divergent values without applying them',()=>{
  const result=classifyImportRevision({previousSourceVersion:'rev-1',sourceVersion:'rev-2',fields:[
    field('claim_number','OCS-1','OCS-2','OCS-1','source','source_wins'),
    field('loss_type','water','water','wind','ocs','ocs_wins'),
    field('loss_date','2026-01-01','2026-01-02','2026-01-02'),
    field('region','FL','GA','TX','source','source_wins'),
    field('client_name','Demo Name','Demo Name','Local Name','source','source_wins'),
  ]});
  assert.equal(result.versionState,'new_revision');
  assert.equal(result.sourceVersionChanged,true);
  assert.equal(result.automaticApply,false);
  assert.deepEqual(result.fields.map(({key,state,recommendation,requiresReview})=>({key,state,recommendation,requiresReview})),[
    {key:'claim_number',state:'source_only_change',recommendation:'review_source_candidate',requiresReview:true},
    {key:'loss_type',state:'ocs_only_change',recommendation:'preserve_ocs_value',requiresReview:false},
    {key:'loss_date',state:'converged_change',recommendation:'no_change',requiresReview:false},
    {key:'region',state:'divergent_conflict',recommendation:'review_source_candidate',requiresReview:true},
    {key:'client_name',state:'ocs_only_change',recommendation:'manual_review',requiresReview:true},
  ]);
  assert.deepEqual(result.counts,{unchanged:0,sourceOnly:1,ocsOnly:2,converged:1,conflicts:1,review:3});
  assert.equal(JSON.stringify(result).includes('Demo Name'),false,'field contents are not returned for logs or reports');
});

test('missing source revisions and same-revision field drift fail into review',()=>{
  const unknown=classifyImportRevision({fields:[field('claim_number','A','B','A')]});
  assert.equal(unknown.versionState,'source_revision_missing');
  assert.equal(unknown.fields[0].state,'needs_review');
  assert.equal(unknown.automaticApply,false);
  const same=classifyImportRevision({previousSourceVersion:'rev-1',sourceVersion:'rev-1',fields:[field('claim_number','A','B','A')]});
  assert.equal(same.versionState,'same_revision');
  assert.equal(same.fields[0].state,'revision_mismatch');
  assert.equal(same.fields[0].requiresReview,true);
});

test('revision comparison validates scalar values, policies, version tokens, and duplicate fields',()=>{
  assert.throws(()=>classifyImportRevision({previousSourceVersion:'bad revision',sourceVersion:'rev-2'}),DomainError);
  assert.throws(()=>classifyImportRevision({fields:[field('claim_number',{},'A','A')]}),DomainError);
  assert.throws(()=>classifyImportRevision({fields:[field('claim_number','A','A','A','unknown','manual_review')]}),DomainError);
  assert.throws(()=>classifyImportRevision({fields:[field('claim_number','A','A','A'),field('claim_number','A','B','A')]}),DomainError);
});

test('synthetic page classification returns only field states and blocks advancement for human review',()=>{
  const checkpoint={agencyId:'agency-demo-1',source:'ClaimWizard',cursor:'fixture-cw-001',status:'ready',version:4,pageCount:0};
  const review=createSyntheticImportPageReview({agencyId:checkpoint.agencyId,source:checkpoint.source,checkpoint,expectedCheckpointVersion:4,now:'2026-11-02T12:00:00.000Z'});
  assert.equal(review.status,'pending_review');assert.equal(review.pendingFieldCount,2);assert.equal(review.resolvedFieldCount,0);assert.equal(review.externalServices,false);
  assert.deepEqual(review.counts,{unchanged:1,sourceOnly:1,ocsOnly:1,converged:0,conflicts:1,review:2});
  assert.deepEqual(review.fields.filter(item=>item.requiresReview).map(({key,state,recommendation})=>({key,state,recommendation})),[
    {key:'loss_type',state:'source_only_change',recommendation:'review_source_candidate'},
    {key:'assignment_status',state:'divergent_conflict',recommendation:'manual_review'},
  ]);
  assert.equal(JSON.stringify(review).includes('baselineValue'),false);assert.equal(JSON.stringify(review).includes('sourceValue'),false);assert.equal(JSON.stringify(review).includes('ocsValue'),false);
  assert.equal(review.pageKey,'fixture-page-4-1');
  const restartedReview=createSyntheticImportPageReview({agencyId:checkpoint.agencyId,source:checkpoint.source,checkpoint:{...checkpoint,cursor:'fixture-cw-restarted-002',version:9,pageCount:0},expectedCheckpointVersion:9});
  assert.equal(restartedReview.pageKey,'fixture-page-9-1','reset page counts still produce a new page key after restart');
  assert.throws(()=>createSyntheticImportPageReview({agencyId:checkpoint.agencyId,source:checkpoint.source,checkpoint:{...checkpoint,version:5},expectedCheckpointVersion:4}),DomainError);
});

test('page review decisions are actor-confirmed, versioned, immutable, and required before cursor advancement',()=>{
  const checkpoint={agencyId:'agency-demo-1',source:'Airtable',cursor:'fixture-at-001',status:'ready',version:2,pageCount:0};
  let review=createSyntheticImportPageReview({agencyId:checkpoint.agencyId,source:checkpoint.source,checkpoint,expectedCheckpointVersion:2,now:'2026-11-02T12:00:00.000Z'});
  assert.throws(()=>resolveSyntheticImportPageReview({review,agencyId:'agency-demo-2',source:checkpoint.source,expectedVersion:1,fieldKey:'loss_type',decision:'accept_source'}),error=>error.code==='import_page_review_scope_mismatch');
  const first=resolveSyntheticImportPageReview({review,agencyId:checkpoint.agencyId,source:checkpoint.source,expectedVersion:1,fieldKey:'loss_type',decision:'accept_source',now:'2026-11-02T12:01:00.000Z'});review=first.review;
  assert.equal(review.status,'pending_review');assert.equal(review.pendingFieldCount,1);assert.equal(review.version,2);
  assert.throws(()=>resolveSyntheticImportPageReview({review,agencyId:checkpoint.agencyId,source:checkpoint.source,expectedVersion:1,fieldKey:'assignment_status',decision:'keep_ocs'}),error=>error.code==='import_page_review_version_conflict');
  const second=resolveSyntheticImportPageReview({review,agencyId:checkpoint.agencyId,source:checkpoint.source,expectedVersion:2,fieldKey:'assignment_status',decision:'keep_ocs',now:'2026-11-02T12:02:00.000Z'});review=second.review;
  assert.equal(review.status,'ready_to_advance');assert.equal(review.pendingFieldCount,0);assert.equal(review.resolvedFieldCount,2);assert.equal(review.version,3);
  assert.equal(resolveSyntheticImportPageReview({review,agencyId:checkpoint.agencyId,source:checkpoint.source,expectedVersion:3,fieldKey:'assignment_status',decision:'keep_ocs'}).replayed,true);
  assert.throws(()=>resolveSyntheticImportPageReview({review,agencyId:checkpoint.agencyId,source:checkpoint.source,expectedVersion:3,fieldKey:'assignment_status',decision:'accept_source'}),error=>error.code==='import_page_review_decision_conflict');
});
