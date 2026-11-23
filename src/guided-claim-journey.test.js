import assert from 'node:assert/strict';
import test from 'node:test';
import { createGuidedClaimJourneyStep } from './guided-claim-journey.js';

const sampleClaim = { ocsId: 'OCS-DEMO-01482', customer: 'Sofia Rivera' };
const fixedDate = new Date('2026-11-10T12:00:00.000Z');

test('guided claim journey returns the complete synthetic claim intake seed in Spanish and English', () => {
  const es = createGuidedClaimJourneyStep({ id: 'claim', language: 'es', date: fixedDate });
  const en = createGuidedClaimJourneyStep({ id: 'claim', language: 'en-US', date: fixedDate });
  assert.equal(es.route, 'claims');
  assert.equal(es.form, 'new-claim');
  assert.deepEqual(es.seed, {
    customer: 'Sofia Rivera · demo', email: 'sofia.rivera@example.invalid', lossType: 'Agua', date: '2026-11-10',
    state: 'Florida', address: 'Propiedad de demostración · Orlando', carrier: 'Carrier de prueba', assignee: 'Alex Parker', nextAction: 'Revisar evidencia demo',
  });
  assert.equal(en.seed.lossType, 'Water');
  assert.match(en.description, /^Step 1 /);
  assert.equal(en.seed.email.endsWith('.invalid'), true);
});

test('guided task, document, and communication steps link only to the supplied synthetic claim', () => {
  const task = createGuidedClaimJourneyStep({ id: 'task', claim: sampleClaim, language: 'en' });
  const document = createGuidedClaimJourneyStep({ id: 'document', claim: sampleClaim });
  const communication = createGuidedClaimJourneyStep({ id: 'communication', claim: sampleClaim, language: 'en' });
  assert.equal(task.route, 'tasks');
  assert.equal(task.seed.relatedClaim, sampleClaim.ocsId);
  assert.equal(document.route, 'documents');
  assert.equal(document.seed.relatedClaim, sampleClaim.ocsId);
  assert.equal(communication.route, 'email');
  assert.equal(communication.seed.relatedClaim, sampleClaim.ocsId);
  assert.equal(communication.seed.status, 'Local draft');
  assert.match(communication.seed.content, /will not be sent/);
  assert.match(communication.description, /Nothing is sent/);
});

test('approval step opens review without prefilled action, and unknown steps fail closed', () => {
  assert.deepEqual(createGuidedClaimJourneyStep({ id: 'approval' }), {
    id: 'approval', route: 'approvals', form: '', description: 'Paso 5 del recorrido guiado · datos ficticios guardados solo en este navegador. Nada se envía.',
  });
  assert.equal(createGuidedClaimJourneyStep({ id: 'external-send' }), null);
  assert.equal(createGuidedClaimJourneyStep({ id: 'task', claim: null }).seed.relatedClaim, '');
});
