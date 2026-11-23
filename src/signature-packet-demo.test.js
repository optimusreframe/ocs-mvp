import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activateSignatureDemoScope, advanceSignatureDemoStage, appendSignatureDemoIntent, commitSignatureDemoIntent, migrateSignatureDemoState, normalizeSignatureDemoStage, signatureDemoIntentSigner, signatureDemoPacketProjection, signaturePacketCounts, signaturePacketMatchesFilters, signatureStatusCategory, signatureStatusFilterFromLabel, validateSignatureDemoIntent } from './signature-packet-demo.js';

const packets = [
  { status: 'Waiting for signer', provider: 'OCS native' },
  { status: 'Completed', provider: 'DocuSign' },
  { status: 'Sent', provider: 'OCS native' },
  { status: 'Declined', provider: 'DocuSign' },
  { status: 'Pendiente de firma · demo', provider: 'DocuSign · sin conexión' },
  { status: 'Borrador local', provider: 'OCS nativo · demo' },
  { status: 'Needs my action', provider: 'OCS nativo · demo' },
  { status: 'Pending review', provider: 'OCS nativo · demo' },
];

test('signature status tabs map to explicit filter states', () => {
  assert.equal(signatureStatusFilterFromLabel('All envelopes'), 'all');
  assert.equal(signatureStatusFilterFromLabel('Needs my action'), 'needs_action');
  assert.equal(signatureStatusFilterFromLabel('Waiting on signer'), 'waiting');
  assert.equal(signatureStatusFilterFromLabel('Completed'), 'completed');
  assert.equal(signatureStatusFilterFromLabel('Declined / expired'), 'closed');
});

test('signature states count and filter fixture plus local records consistently', () => {
  assert.deepEqual(signaturePacketCounts(packets), { all: 8, needs_action: 3, waiting: 3, completed: 1, closed: 1 });
  assert.equal(signaturePacketMatchesFilters(packets[4], { status: 'waiting', provider: 'DocuSign' }), true);
  assert.equal(signaturePacketMatchesFilters(packets[1], { status: 'completed', provider: 'OCS native' }), false);
  assert.equal(signaturePacketMatchesFilters(packets[0], { status: 'needs_action' }), false);
  assert.equal(signaturePacketMatchesFilters(packets[4], { status: 'waiting' }), true);
  assert.equal(signaturePacketMatchesFilters(packets[5], { status: 'waiting' }), false);
  assert.equal(signatureStatusCategory('Pendiente de firma · demo'), 'waiting');
  assert.equal(signatureStatusCategory('Pending review'), 'needs_action');
});

test('signature demo advances in order and finishes as a clearly non-binding local simulation', () => {
  assert.equal(normalizeSignatureDemoStage(0), 0);
  assert.equal(normalizeSignatureDemoStage(1), 1);
  assert.equal(normalizeSignatureDemoStage(2), 2);
  for (const malformed of [-1, 3, 1.5, '2', null]) assert.equal(normalizeSignatureDemoStage(malformed), 0);

  assert.deepEqual(signatureDemoPacketProjection(0), {
    stage: 0, secondPolicyholderIntentRecorded: false, agencySignerIntentRecorded: false,
    status: 'Esperando intención · demo', nextSigner: 'Luis Gonzalez',
  });
  assert.deepEqual(advanceSignatureDemoStage(0), { stage: 1, changed: true, nextSigner: 'agency' });
  assert.deepEqual(signatureDemoPacketProjection(1), {
    stage: 1, secondPolicyholderIntentRecorded: true, agencySignerIntentRecorded: false,
    status: 'Esperando intención · demo', nextSigner: 'Alex Parker',
  });
  assert.deepEqual(advanceSignatureDemoStage(1), { stage: 2, changed: true, nextSigner: null });
  assert.deepEqual(signatureDemoPacketProjection(2), {
    stage: 2, secondPolicyholderIntentRecorded: true, agencySignerIntentRecorded: true,
    status: 'Intenciones completas · demo no vinculante', nextSigner: null,
  });
  assert.deepEqual(advanceSignatureDemoStage(2), { stage: 2, changed: false, nextSigner: null });
});

test('local signature intent requires explicit consent and the exact synthetic signer name without collecting identity proof', () => {
  assert.deepEqual(signatureDemoIntentSigner(0), { stage: 0, signerKey: 'policyholder_2', signerDisplayName: 'Luis Gonzalez' });
  assert.equal(signatureDemoIntentSigner(2), null);
  assert.equal(validateSignatureDemoIntent({ stage: 0, signerName: 'Luis Gonzalez', consent: false }).valid, false);
  assert.equal(validateSignatureDemoIntent({ stage: 0, signerName: 'Maria Gonzalez', consent: true }).valid, false);
  assert.equal(validateSignatureDemoIntent({ stage: 2, signerName: 'Alex Parker', consent: true }).valid, false);
  assert.deepEqual(validateSignatureDemoIntent({ stage: 1, signerName: '  alex   parker ', consent: true, language: 'en' }), {
    valid: true, stage: 1, signerKey: 'agency', signerDisplayName: 'Alex Parker',
  });
});

test('signature intent recording advances exactly one stage and rejects stale or duplicate submissions', () => {
  const intent = validateSignatureDemoIntent({ stage: 0, signerName: 'Luis Gonzalez', consent: true });
  const recorded = appendSignatureDemoIntent({ currentStage: 0, intent, id: 'sig-intent-1', recordedAt: '2026-11-06T12:00:00.000Z' });
  assert.equal(recorded.stage, 1);
  assert.deepEqual(recorded.intents, [{ id: 'sig-intent-1', stage: 0, signerKey: 'policyholder_2', mode: 'local_demo_intent', consent: true, recordedAt: '2026-11-06T12:00:00.000Z' }]);
  assert.equal(appendSignatureDemoIntent({ currentStage: 0, intent, intents: recorded.intents, id: 'sig-intent-duplicate', recordedAt: '2026-11-06T12:01:00.000Z' }), null);
  assert.equal(appendSignatureDemoIntent({ currentStage: 1, intent, id: 'sig-intent-stale', recordedAt: '2026-11-06T12:02:00.000Z' }), null);
});

test('signature demo migration clears pre-consent progress once and local commit is screen and stage bound', () => {
  const legacy = { signaturePacketDemoStage: 1, signatureDemoIntents: [{ stage: 0 }], signatureDemoIntentOpen: true };
  let persisted = 0;
  assert.equal(migrateSignatureDemoState(legacy, () => persisted++), true);
  assert.deepEqual(legacy, { signaturePacketDemoStage: 0, signatureDemoIntents: [], signatureDemoIntentOpen: false, signatureIntentSchemaVersion: 1 });
  assert.equal(persisted, 1);
  assert.equal(migrateSignatureDemoState(legacy, () => persisted++), false);
  assert.equal(persisted, 1);

  const screen = { isConnected: true, classList: { contains: (value) => value === 'active' } };
  const state = { signaturePacketDemoStage: 0 };
  const intent = validateSignatureDemoIntent({ stage: 0, signerName: 'Luis Gonzalez', consent: true });
  let saved = 0;
  let rendered = 0;
  let logged = 0;
  const committed = commitSignatureDemoIntent({ state, screen, stage: 0, intent, intents: [], id: 'sig-intent-demo', recordedAt: '2026-11-06T12:00:00.000Z', save: () => saved++, render: () => rendered++, toast: () => {}, logActivity: () => logged++ });
  assert.equal(committed, true);
  assert.equal(state.signaturePacketDemoStage, 1);
  assert.equal(saved, 1);
  assert.equal(rendered, 1);
  assert.equal(logged, 1);
  assert.equal(commitSignatureDemoIntent({ state, screen, stage: 0, intent, intents: state.signatureDemoIntents, id: 'sig-intent-stale', recordedAt: '2026-11-06T12:01:00.000Z' }), false);
});

test('signature demo state is isolated and restored by agency, actor, and role', () => {
  const firstScope = 'agency-a|actor-a|adjuster';
  const secondScope = 'agency-b|actor-b|agency_admin';
  const legacyIntent = { id: 'intent-a', stage: 0, signerKey: 'policyholder_2', mode: 'local_demo_intent', consent: true, recordedAt: '2026-11-07T12:00:00.000Z' };
  const state = { signaturePacketDemoStage: 1, signatureDemoIntentOpen: false, signatureDemoIntents: [legacyIntent], signatureReminderAt: '2026-11-07T11:00:00.000Z' };
  let saves = 0;
  const persist = () => { saves += 1; };

  assert.equal(activateSignatureDemoScope(state, firstScope, persist), true);
  assert.equal(state.signatureDemoActiveScope, firstScope);
  assert.equal(state.signaturePacketDemoStage, 1, 'legacy state is assigned to the first resolved scope');
  assert.deepEqual(state.signatureDemoIntents, [legacyIntent]);

  state.signaturePacketDemoStage = 2;
  state.signatureDemoIntents = [legacyIntent, { ...legacyIntent, id: 'intent-a2', stage: 1, signerKey: 'agency' }];
  assert.equal(activateSignatureDemoScope(state, secondScope, persist), true);
  assert.equal(state.signaturePacketDemoStage, 0, 'a different agency and actor starts with an empty packet');
  assert.deepEqual(state.signatureDemoIntents, []);
  state.signaturePacketDemoStage = 1;
  state.signatureDemoIntents = [{ ...legacyIntent, id: 'intent-b' }];

  assert.equal(activateSignatureDemoScope(state, firstScope, persist), true);
  assert.equal(state.signaturePacketDemoStage, 2, 'returning restores the first scope without exposing the second');
  assert.deepEqual(state.signatureDemoIntents.map((intent) => intent.id), ['intent-a', 'intent-a2']);
  assert.ok(saves >= 3, 'scope migration and each switch persist their partitioned state');
});

test('a stale signature intent cannot commit after the active demo scope changes', () => {
  const state = { signatureDemoActiveScope: 'agency-b|actor-b|agency_admin', signaturePacketDemoStage: 0, signatureDemoIntents: [] };
  const screen = { isConnected: true, classList: { contains: (value) => value === 'active' } };
  const intent = validateSignatureDemoIntent({ stage: 0, signerName: 'Luis Gonzalez', consent: true });
  assert.equal(commitSignatureDemoIntent({ state, screen, stage: 0, scopeKey: 'agency-a|actor-a|adjuster', intent, id: 'stale-intent', recordedAt: '2026-11-08T12:00:00.000Z' }), false);
  assert.equal(state.signaturePacketDemoStage, 0);
  assert.deepEqual(state.signatureDemoIntents, []);
});
