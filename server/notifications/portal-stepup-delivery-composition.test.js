import assert from 'node:assert/strict';
import test from 'node:test';
import { createProductionWorkerRegistry } from '../production-worker-runtime.js';
import {
  assertProductionPortalStepUpDeliveryComposition,
  assertProductionPortalStepUpDeliveryContract,
  createProductionPortalStepUpDeliveryComposition,
  createProductionPortalStepUpDeliveryContract,
} from './portal-stepup-delivery-composition.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const otherAgencyId = '21111111-1111-4111-8111-111111111111';
const workerCompositionId = 'portal-delivery-v1';
const databaseResourceId = 'db:synthetic-agency-a';
const workerRegistry = createProductionWorkerRegistry({
  workerKind: 'portal-delivery', factories: { [workerCompositionId]: async () => ({}) },
});
function contractFor(agency = agencyId) {
  return createProductionPortalStepUpDeliveryContract({ agencyId: agency, workerCompositionId, workerRegistry, databaseResourceId });
}
function compositionFor({ ready = true, agency = agencyId, projectionAgency, provider: providerOverride, observedAt = new Date().toISOString() } = {}) {
  const contract = contractFor(agency);
  const calls = [];
  const composition = createProductionPortalStepUpDeliveryComposition({
    contract,
    readinessRepository: { async resolveChannelReadiness(input) {
      calls.push(input);
      return { agencyId: projectionAgency ?? agency, provider: providerOverride ?? input.provider, ready, observedAt };
    } },
  });
  return { contract, composition, calls };
}

test('production Portal composition binds channel queries to tenant, signed database and exact static worker factory', async () => {
  const { contract, composition, calls } = compositionFor();
  assert.doesNotThrow(() => assertProductionPortalStepUpDeliveryContract(contract, { agencyId }));
  assert.doesNotThrow(() => assertProductionPortalStepUpDeliveryComposition(composition, { agencyId }));
  assert.equal(await composition.supportsChannel({ agencyId, channel: 'email' }), true);
  assert.equal(await composition.supportsChannel({ agencyId, channel: 'sms' }), true);
  assert.deepEqual(calls, [
    { agencyId, provider: 'gmail', databaseResourceId },
    { agencyId, provider: 'vonage', databaseResourceId },
  ]);
  assert.equal(await composition.supportsChannel({ agencyId: otherAgencyId, channel: 'email' }), false);
  assert.equal(await composition.supportsChannel({ agencyId, channel: 'fax' }), false);
  assert.throws(() => assertProductionPortalStepUpDeliveryComposition(composition, { agencyId: otherAgencyId }));
});

test('unavailable, cross-tenant, mismatched-provider, stale, or future DB evidence fails closed', async (t) => {
  const scenarios = [
    ['inactive worker or credential projection', { ready: false }],
    ['cross-tenant projection', { projectionAgency: otherAgencyId }],
    ['wrong provider projection', { provider: 'vonage' }],
    ['stale projection', { observedAt: new Date(Date.now() - 60_001).toISOString() }],
    ['future projection', { observedAt: new Date(Date.now() + 5_000).toISOString() }],
  ];
  for (const [name, options] of scenarios) {
    await t.test(name, async () => {
      const { composition } = compositionFor(options);
      assert.equal(await composition.supportsChannel({ agencyId, channel: 'email' }), false);
    });
  }
});

test('readiness adapter failures and stale contract/registry fail closed', async () => {
  const failureContract = contractFor();
  const failure = createProductionPortalStepUpDeliveryComposition({
    contract: failureContract,
    readinessRepository: { async resolveChannelReadiness() { throw new Error('private database detail'); } },
  });
  assert.equal(await failure.supportsChannel({ agencyId, channel: 'email' }), false);
  assert.throws(() => createProductionPortalStepUpDeliveryContract({
    agencyId, workerCompositionId, workerRegistry: createProductionWorkerRegistry({ workerKind: 'portal-delivery', factories: {} }), databaseResourceId,
  }));
  assert.throws(() => assertProductionPortalStepUpDeliveryContract(failureContract, { agencyId: otherAgencyId }));
});
