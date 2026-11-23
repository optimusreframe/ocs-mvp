import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceImportSyncCheckpoint, createImportSyncCheckpoint, createSyntheticImportPageReview, DomainError, expireImportSyncCheckpoint, recordImportSyncPageFailure, resolveSyntheticImportPageReview, restartImportSyncCheckpoint, setImportSyncCheckpointPaused } from '../src/index.js';

const scope={agencyId:'agency-demo-1',source:'ClaimWizard'};
const now='2026-11-02T12:00:00.000Z';
const makeCheckpoint=(overrides={})=>createImportSyncCheckpoint({...scope,cursor:'fixture-page-1',cursorExpiresAt:'2026-11-02T18:00:00.000Z',now,...overrides});
const rejected=(run,code)=>assert.throws(run,(error)=>error instanceof DomainError&&error.code===code);
function readyPageReview(checkpoint,expectedVersion){
  let review=createSyntheticImportPageReview({agencyId:scope.agencyId,source:scope.source,checkpoint,expectedCheckpointVersion:expectedVersion,now:'2026-11-02T12:00:00.000Z'});
  for(const [fieldKey,decision] of [['loss_type','accept_source'],['assignment_status','keep_ocs']])review=resolveSyntheticImportPageReview({review,agencyId:scope.agencyId,source:scope.source,expectedVersion:review.version,fieldKey,decision,now:'2026-11-02T12:00:00.000Z'}).review;
  return review;
}

test('checkpoint advances one page, binds to tenant/source, and replays idempotently',()=>{
  const checkpoint=makeCheckpoint();
  const args={checkpoint,...scope,expectedVersion:1,consumedCursor:'fixture-page-1',pageKey:'page-001',nextCursor:'fixture-page-2',nextCursorExpiresAt:'2026-11-02T18:00:00.000Z',pageReview:readyPageReview(checkpoint,1),now:'2026-11-02T12:01:00.000Z'};
  const advanced=advanceImportSyncCheckpoint(args);
  assert.equal(advanced.replayed,false);
  assert.deepEqual(advanced.checkpoint,{...checkpoint,cursor:'fixture-page-2',version:2,pageCount:1,lastPageKey:'page-001',lastConsumedCursor:'fixture-page-1',updatedAt:'2026-11-02T12:01:00.000Z'});
  assert.equal(advanced.checkpoint.externalServices,false);
  const replay=advanceImportSyncCheckpoint({...args,checkpoint:advanced.checkpoint,expectedVersion:2});
  assert.equal(replay.replayed,true);
  assert.equal(replay.checkpoint,advanced.checkpoint);
  rejected(()=>advanceImportSyncCheckpoint({...args,agencyId:'agency-demo-2'}),'import_checkpoint_scope_mismatch');
  rejected(()=>advanceImportSyncCheckpoint({...args,source:'Airtable'}),'import_checkpoint_scope_mismatch');
  rejected(()=>advanceImportSyncCheckpoint({...args,pageReview:{...args.pageReview,status:'pending_review'}}),'import_checkpoint_review_required');
});

test('checkpoint rejects stale cursors/versions and expired or overlong expiry windows',()=>{
  const checkpoint=makeCheckpoint();
  const args={checkpoint,...scope,expectedVersion:1,consumedCursor:'fixture-old',pageKey:'page-001',nextCursor:'fixture-page-2',nextCursorExpiresAt:'2026-11-02T18:00:00.000Z',now:'2026-11-02T12:01:00.000Z'};
  rejected(()=>advanceImportSyncCheckpoint(args),'import_checkpoint_cursor_conflict');
  rejected(()=>advanceImportSyncCheckpoint({...args,consumedCursor:'fixture-page-1',expectedVersion:2}),'import_checkpoint_version_conflict');
  rejected(()=>advanceImportSyncCheckpoint({...args,consumedCursor:'fixture-page-1',now:'2026-11-02T18:00:00.000Z'}),'import_checkpoint_expired');
  rejected(()=>makeCheckpoint({cursorExpiresAt:'2026-11-04T12:00:00.000Z'}),'invalid_import_checkpoint_expiry');
});

test('bounded page failures apply exponential backoff then pause after three attempts',()=>{
  const initial=makeCheckpoint();
  const first=recordImportSyncPageFailure({checkpoint:initial,...scope,expectedVersion:1,pageKey:'page-001',now:'2026-11-02T12:01:00.000Z'});
  assert.equal(first.checkpoint.consecutiveFailures,1);
  assert.equal(first.checkpoint.nextRetryAt,'2026-11-02T12:02:00.000Z');
  rejected(()=>recordImportSyncPageFailure({checkpoint:first.checkpoint,...scope,expectedVersion:2,pageKey:'different-page-key',now:'2026-11-02T12:01:30.000Z'}),'import_checkpoint_retry_key_conflict');
  const duplicate=recordImportSyncPageFailure({checkpoint:first.checkpoint,...scope,expectedVersion:2,pageKey:'page-001',now:'2026-11-02T12:01:30.000Z'});
  assert.equal(duplicate.replayed,true);
  rejected(()=>advanceImportSyncCheckpoint({checkpoint:first.checkpoint,...scope,expectedVersion:2,consumedCursor:'fixture-page-1',pageKey:'page-001',nextCursor:'fixture-page-2',nextCursorExpiresAt:'2026-11-02T18:00:00.000Z',now:'2026-11-02T12:01:30.000Z'}),'import_checkpoint_backoff');
  const second=recordImportSyncPageFailure({checkpoint:first.checkpoint,...scope,expectedVersion:2,pageKey:'page-001',now:'2026-11-02T12:02:00.000Z'});
  assert.equal(second.checkpoint.nextRetryAt,'2026-11-02T12:04:00.000Z');
  const third=recordImportSyncPageFailure({checkpoint:second.checkpoint,...scope,expectedVersion:3,pageKey:'page-001',now:'2026-11-02T12:04:00.000Z'});
  assert.equal(third.exhausted,true);
  assert.equal(third.checkpoint.status,'paused');
  rejected(()=>setImportSyncCheckpointPaused({checkpoint:third.checkpoint,...scope,expectedVersion:4,paused:false,now:'2026-11-02T12:05:00.000Z'}),'import_checkpoint_retries_exhausted');
  rejected(()=>recordImportSyncPageFailure({checkpoint:third.checkpoint,...scope,expectedVersion:4,pageKey:'page-001',now:'2026-11-02T12:05:00.000Z'}),'import_checkpoint_not_ready');
});

test('checkpoint expiration is an explicit versioned state transition and cannot be resumed',()=>{
  const initial=makeCheckpoint();
  rejected(()=>expireImportSyncCheckpoint({checkpoint:initial,...scope,expectedVersion:1,now:'2026-11-02T17:59:59.000Z'}),'import_checkpoint_not_expired');
  const expired=expireImportSyncCheckpoint({checkpoint:initial,...scope,expectedVersion:1,now:'2026-11-02T18:00:00.000Z'});
  assert.equal(expired.checkpoint.status,'expired');
  assert.equal(expired.checkpoint.version,2);
  assert.equal(expireImportSyncCheckpoint({checkpoint:expired.checkpoint,...scope,expectedVersion:2,now:'2026-11-02T18:01:00.000Z'}).replayed,true);
  rejected(()=>setImportSyncCheckpointPaused({checkpoint:expired.checkpoint,...scope,expectedVersion:2,paused:false,now:'2026-11-02T18:01:00.000Z'}),'import_checkpoint_invalid_transition');
});

test('pause/resume uses optimistic versions and cannot resume an expired cursor',()=>{
  const initial=makeCheckpoint();
  const paused=setImportSyncCheckpointPaused({checkpoint:initial,...scope,expectedVersion:1,paused:true,now:'2026-11-02T12:01:00.000Z'});
  assert.equal(paused.status,'paused');
  const resumed=setImportSyncCheckpointPaused({checkpoint:paused,...scope,expectedVersion:2,paused:false,now:'2026-11-02T12:02:00.000Z'});
  assert.equal(resumed.status,'ready');
  rejected(()=>setImportSyncCheckpointPaused({checkpoint:resumed,...scope,expectedVersion:1,paused:true,now:'2026-11-02T12:02:00.000Z'}),'import_checkpoint_version_conflict');
  rejected(()=>setImportSyncCheckpointPaused({checkpoint:paused,...scope,expectedVersion:2,paused:false,now:'2026-11-02T18:00:00.000Z'}),'import_checkpoint_expired');
});

test('restart is limited to expired or retry-exhausted state and clears prior page lineage',()=>{
  const initial=makeCheckpoint();
  rejected(()=>restartImportSyncCheckpoint({checkpoint:initial,...scope,expectedVersion:1,cursor:'cursor-restarted',cursorExpiresAt:'2026-11-02T18:00:00.000Z',now}), 'import_checkpoint_restart_not_allowed');
  const expired=expireImportSyncCheckpoint({checkpoint:initial,...scope,expectedVersion:1,now:'2026-11-02T18:00:00.000Z'}).checkpoint;
  const restarted=restartImportSyncCheckpoint({checkpoint:expired,...scope,expectedVersion:2,cursor:'cursor-restarted',cursorExpiresAt:'2026-11-03T00:00:00.000Z',now:'2026-11-02T18:01:00.000Z'});
  assert.equal(restarted.status,'ready');assert.equal(restarted.version,3);assert.equal(restarted.pageCount,0);assert.equal(restarted.lastPageKey,null);assert.equal(restarted.lastConsumedCursor,null);assert.equal(restarted.consecutiveFailures,0);
});
