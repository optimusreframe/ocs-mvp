import assert from 'node:assert/strict';
import test from 'node:test';
import { claimExportArtifactAvailability } from './claim-export-job-state.js';

test('export job history distinguishes a completed job from an unavailable artifact',()=>{
  assert.equal(claimExportArtifactAvailability({status:'ready',exportId:'artifact-id'}),'available');
  assert.equal(claimExportArtifactAvailability({status:'ready',exportId:null}),'unavailable');
  assert.equal(claimExportArtifactAvailability({status:'queued',exportId:null}),'not_ready');
});
