import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createSyntheticPolicyPdf, SYNTHETIC_POLICY_SAMPLE, validatePolicyUploadResponse, validateSyntheticPolicyUploadResponse } from './policy-intake-demo.js';

test('policy intake demo generates a fixed-size fictional PDF fixture', () => {
  assert.deepEqual(SYNTHETIC_POLICY_SAMPLE, {
    fileName: 'ocs-policy-sample-demo.pdf',
    mediaType: 'application/pdf',
    byteSize: 1024,
  });
  const bytes = createSyntheticPolicyPdf();
  assert.equal(bytes.byteLength, SYNTHETIC_POLICY_SAMPLE.byteSize);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 8)), '%PDF-1.4');
  assert.match(new TextDecoder().decode(bytes), /OCS DEMO ONLY - NOT A REAL POLICY/);
  assert.match(new TextDecoder().decode(bytes), /No real client, policy, or mortgage data/);
  assert.deepEqual(bytes, createSyntheticPolicyPdf());
});

test('policy upload response must match the expected client, association, file, and quarantine state', () => {
  const valid = {
    id: 'd1111111-1111-4111-8111-111111111111',
    clientId: 'c1111111-1111-4111-8111-111111111111',
    policyId: 'p1111111-1111-4111-8111-111111111111',
    documentType: 'policy_source',
    fileName: SYNTHETIC_POLICY_SAMPLE.fileName,
    mediaType: SYNTHETIC_POLICY_SAMPLE.mediaType,
    byteSize: SYNTHETIC_POLICY_SAMPLE.byteSize,
    classification: 'internal',
    scanStatus: 'pending',
    status: 'quarantined',
    visibility: 'internal',
  };
  assert.deepEqual(validateSyntheticPolicyUploadResponse(valid, { clientId: valid.clientId, policyId: valid.policyId }), {
    id: valid.id,
    status: 'quarantined',
    scanStatus: 'pending',
  });
  for (const [key, value] of [['clientId', 'another-client'], ['policyId', null], ['fileName', 'other.pdf'], ['byteSize', 12], ['status', 'available_internal'], ['visibility', 'customer']]) {
    assert.throws(() => validateSyntheticPolicyUploadResponse({ ...valid, [key]: value }, { clientId: valid.clientId, policyId: valid.policyId }));
  }
});

test('policy intake uploads selected files or an explicit synthetic sample through the local quarantine route', () => {
  const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8')+'\n'+readFileSync(new URL('./customer-workspace-view.js', import.meta.url), 'utf8');
  assert.match(source, /policy-documents\/upload/);
  assert.match(source, /type='file';fileInput\.name='policyFile';fileInput\.accept='application\/pdf,image\/jpeg,image\/png,\.pdf,\.jpg,\.jpeg,\.png';fileInput\.required=true/);
  assert.match(source, /body:bytes/);
  assert.match(source, /const bytes=await file\.arrayBuffer\(\);if\(!isCurrent\(\)\)return;if\(!\(bytes instanceof ArrayBuffer\)\|\|bytes\.byteLength!==byteSize\)throw new Error\([\s\S]*?const contentFingerprint=await policyUploadContentFingerprint\(bytes\)/,'checks declared size and hashes the exact bytes read before selecting the retry key');
  assert.match(source, /const bytes=await file\.arrayBuffer\(\);if\(!isCurrent\(\)\)return;if\(!\(bytes instanceof ArrayBuffer\)\|\|bytes\.byteLength!==byteSize\)throw new Error\([\s\S]*?const contentFingerprint=await policyUploadContentFingerprint\(bytes\);if\(!isCurrent\(\)\)return;\s*const attemptScope=policyUploadAttemptScope\([\s\S]*?const response=await localApiFetch/);
  assert.match(source, /validatePolicyUploadResponse\(result,\{clientId,policyId,fileName,mediaType,byteSize\}\)/);
  assert.match(source, /data-policy-upload-synthetic/);
  assert.match(source, /x-ocs-file-name/);
  assert.match(source, /localCanReceivePolicySource/);
  assert.match(source, /10\*1024\*1024/);
  assert.match(source, /if\(!response\.ok\)\{const error=new Error\(response\.status===404\?[^;]+;error\.status=response\.status;throw error\}/, 'HTTP failures preserve their status so stale-response handling can invalidate the affected views');
  assert.match(source, /agencyId:staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID,actorId:localApiDemoActorId\(\),role:state\.roleDemo,clientId,documentId,actor/);
});

test('uploaded policy response must exactly match the selected file and remain quarantined internally', () => {
  const selected = { clientId: 'c1111111-1111-4111-8111-111111111111', policyId: null, fileName: 'synthetic-selected.pdf', mediaType: 'application/pdf', byteSize: 2048 };
  const response = { id: 'd1111111-1111-4111-8111-111111111111', ...selected, documentType: 'policy_source', classification: 'internal', scanStatus: 'pending', status: 'quarantined', visibility: 'internal' };
  assert.deepEqual(validatePolicyUploadResponse(response, selected), { id: response.id, status: 'quarantined', scanStatus: 'pending' });
  for (const [key, value] of [['clientId', 'another-client'], ['fileName', 'other.pdf'], ['mediaType', 'image/jpeg'], ['byteSize', 2049], ['scanStatus', 'clean'], ['status', 'available_internal'], ['visibility', 'customer']]) {
    assert.throws(() => validatePolicyUploadResponse({ ...response, [key]: value }, selected));
  }
});
