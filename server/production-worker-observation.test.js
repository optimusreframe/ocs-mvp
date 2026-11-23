import test from 'node:test';
import assert from 'node:assert/strict';
import { formatProductionWorkerObservation } from './production-worker-observation.js';

test('production worker observation emits structured allowlisted fields only', () => {
  const line = formatProductionWorkerObservation('portal-delivery', {
    status: 'delivered', processed: 123456, durationMs: 210,
    claimId: 'private-claim', email: 'private@example.test', error: 'secret', eventType: 'attacker.event',
  });
  assert.deepEqual(JSON.parse(line), {
    component: 'ocs.worker', event: 'worker.portal_delivery', status: 'delivered', durationMs: 210,
  });
  assert.doesNotMatch(line, /processed|123456/);
});

test('invalid values are reduced to safe defaults and invalid worker names fail closed', () => {
  assert.deepEqual(JSON.parse(formatProductionWorkerObservation('automation-schedule', {
    status: 'claim 123', processed: 987654, durationMs: 86_400_001, agencyId: 'secret',
  })), {
    component: 'ocs.worker', event: 'worker.automation_schedule', status: 'unknown',
  });
  assert.throws(() => formatProductionWorkerObservation('../provider-sync', { status: 'failed' }), /invalid/);
});

test('a changed provider snapshot is logged as a bounded status without tenant or source data', () => {
  const line = formatProductionWorkerObservation('provider-sync', {
    status: 'source_changed', processed: 19, source: 'Google Sheets', agencyId: 'private-agency',
    cursor: 'private-cursor', message: 'private sheet content',
  });
  assert.deepEqual(JSON.parse(line), {
    component: 'ocs.worker', event: 'worker.provider_sync', status: 'source_changed',
  });
  assert.doesNotMatch(line, /private|Google Sheets|cursor|processed/);
});
test('scanner profile acceptance is a safe status and never leaks source metadata',()=>{assert.deepEqual(JSON.parse(formatProductionWorkerObservation('document-scanner',{status:'accepted',eventType:'template_source.profile',assetId:'private-source',storageKey:'private/path',sourceSha256:'private-hash'})),{component:'ocs.worker',event:'worker.document_scanner',status:'accepted'})});
