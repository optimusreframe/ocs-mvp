import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeScannerOutcome } from './scanner-outcome.js';
import { formatLocalDocumentScanStatus } from './scan-worker.js';

test('scanner outcomes retain only allowlisted reason codes', () => {
  assert.deepEqual(normalizeScannerOutcome({ status: 'rejected', reason: 'malware_detected' }), {
    status: 'rejected', reason: 'malware_detected',
  });
  assert.deepEqual(normalizeScannerOutcome({ status: 'unavailable', reason: 'signature_database_stale' }), {
    status: 'unavailable', reason: 'signature_database_stale',
  });
  assert.deepEqual(normalizeScannerOutcome({ status: 'unavailable', reason: 'signature_database_provenance_unverified' }), {
    status: 'unavailable', reason: 'signature_database_provenance_unverified',
  });
  assert.deepEqual(normalizeScannerOutcome({ status: 'unavailable', reason: 'scanner_execution_failed' }), {
    status: 'unavailable', reason: 'scanner_execution_failed',
  });
});

test('scanner outcomes replace arbitrary or malformed reasons before audit persistence', () => {
  const secret = 'Synthetic policy contents: lender=private; contact=555-0100';
  assert.deepEqual(normalizeScannerOutcome({ status: 'rejected', reason: secret }), {
    status: 'rejected', reason: 'scanner_rejection_unclassified',
  });
  assert.deepEqual(normalizeScannerOutcome({ status: 'unavailable', reason: { detail: secret } }), {
    status: 'unavailable', reason: 'scanner_failure_unclassified',
  });
  assert.deepEqual(normalizeScannerOutcome({ status: 'clean', reason: secret }), {
    status: 'clean', reason: 'scanner_clean',
  });
  assert.deepEqual(normalizeScannerOutcome({ status: 'clean; DROP TABLE audit_events', reason: secret }), {
    status: 'unavailable', reason: 'scanner_invalid_result',
  });
});

test('local scanner CLI formatter allowlists status and bounds retry output', () => {
  const hostile=formatLocalDocumentScanStatus({status:'clean\nprivate-tenant/document.pdf',retryAfterSeconds:'15; token=secret'});
  assert.equal(hostile,'document scan unknown');
  assert.doesNotMatch(hostile,/private|\.pdf|token|secret/);
  assert.equal(formatLocalDocumentScanStatus({status:'unavailable',retryAfterSeconds:3600}),'document scan unavailable; retry in 3600s');
  assert.equal(formatLocalDocumentScanStatus({status:'unavailable',retryAfterSeconds:3601}),'document scan unavailable');
});
test('local pipeline status names only fixed processing stages and bounded status/retry metadata',()=>{assert.equal(formatLocalDocumentScanStatus({eventType:'template_source.profile',status:'accepted'}),'template source profile accepted');assert.equal(formatLocalDocumentScanStatus({eventType:'template_source.scan',status:'unavailable',retryAfterSeconds:15}),'template source scan unavailable; retry in 15s');assert.equal(formatLocalDocumentScanStatus({eventType:'toString',status:'accepted'}),'document scan accepted');assert.equal(formatLocalDocumentScanStatus({eventType:'private/path\nsecret',status:'accepted'}),'document scan accepted')});
