import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDemoDeployment,
  createInitialDemoEnvironmentState,
  isImmediateRollbackDemoDeployment,
  PLATFORM_ENVIRONMENT_DEMO_STORAGE_KEY,
  promoteDemoDeployment,
  readDemoEnvironmentState,
  transitionDemoDeployment,
  updateDemoDeploymentDraft,
  writeDemoEnvironmentState,
} from './platform-environment-lifecycle-demo.js';

const stamp = '2026-11-05T18:00:00.000Z';
const memoryStorage = (initial = {}) => {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
    values,
  };
};

test('initial environment lifecycle examples are synthetic and include dedicated agency states', () => {
  const state = createInitialDemoEnvironmentState();
  assert.ok(state.deployments.length >= 2);
  assert.ok(state.deployments.every(item => item.syntheticOnly && item.hostingMode.endsWith('_dedicated')));
  assert.ok(state.deployments.some(item => item.status === 'active'));
  assert.ok(state.events.every(event => event.syntheticOnly));
  assert.deepEqual(state.events.map(event => event.occurredAt), [...state.events].map(event => event.occurredAt).sort().reverse());
});

test('demo onboarding validates input and creates a local draft with a synthetic event', () => {
  const initial = createInitialDemoEnvironmentState();
  assert.equal(createDemoDeployment(initial, { agencyName: 'x', hostingMode: 'ocs_managed_dedicated', deploymentId: 'new-1', agencyId: 'agency-new', occurredAt: stamp }), null);
  const created = createDemoDeployment(initial, { agencyName: 'Northstar Demo', hostingMode: 'agency_managed_dedicated', releaseId: 'demo-1', deploymentId: 'new-1', agencyId: 'agency-new', occurredAt: stamp });
  assert.equal(created.deployments.at(-1).status, 'draft');
  assert.equal(created.deployments.at(-1).syntheticOnly, true);
  assert.equal(created.events[0].type, 'onboarding_draft_created');
  assert.equal(created.events[0].occurredAt, stamp);
});

test('draft updates use expected generation and preserve a versioned local history', () => {
  const initial = createInitialDemoEnvironmentState();
  const created = createDemoDeployment(initial, { agencyName: 'Northstar Demo', hostingMode: 'ocs_managed_dedicated', deploymentId: 'draft-1', agencyId: 'agency-draft', occurredAt: stamp });
  const draft = created.deployments.at(-1);
  assert.equal(updateDemoDeploymentDraft(created, draft.deploymentId, { agencyName: 'Northstar Demo', releaseId: 'demo-2', hostingMode: 'agency_managed_dedicated', expectedGeneration: 9, occurredAt: stamp }), null);
  const updated = updateDemoDeploymentDraft(created, draft.deploymentId, { agencyName: 'Northstar Demo LLC', releaseId: 'demo-2', hostingMode: 'agency_managed_dedicated', expectedGeneration: draft.generation, occurredAt: stamp });
  assert.equal(updated.deployments.at(-1).generation, 2);
  assert.equal(updated.deployments.at(-1).agencyName, 'Northstar Demo LLC');
  assert.equal(updated.events[0].type, 'draft_updated');
});

test('onboarding lifecycle is ordered and versioned; a second active runtime requires atomic promotion', () => {
  let state = createInitialDemoEnvironmentState();
  state = createDemoDeployment(state, { agencyName: 'New Demo Agency', hostingMode: 'ocs_managed_dedicated', deploymentId: 'new-deploy', agencyId: 'new-agency', occurredAt: stamp });
  for (const nextStatus of ['provisioning', 'provisioned', 'active']) {
    const deployment = state.deployments.find(item => item.deploymentId === 'new-deploy');
    const result = transitionDemoDeployment(state, deployment.deploymentId, nextStatus, { expectedGeneration: deployment.generation, occurredAt: stamp });
    assert.ok(result, `new agency transition to ${nextStatus} should be allowed`);
    state = result;
  }
  const active = state.deployments.find(item => item.deploymentId === 'demo-deployment-coastal-active');
  let candidateState = createDemoDeployment(state, { agencyName: active.agencyName, agencyId: active.agencyId, allowExistingAgency: true, hostingMode: active.hostingMode, releaseId: 'demo-next', deploymentId: 'parallel-candidate', occurredAt: stamp });
  let candidate = candidateState.deployments.find(item => item.deploymentId === 'parallel-candidate');
  candidateState = transitionDemoDeployment(candidateState, candidate.deploymentId, 'provisioning', { expectedGeneration: candidate.generation, occurredAt: stamp });
  candidate = candidateState.deployments.find(item => item.deploymentId === 'parallel-candidate');
  candidateState = transitionDemoDeployment(candidateState, candidate.deploymentId, 'provisioned', { expectedGeneration: candidate.generation, occurredAt: stamp });
  candidate = candidateState.deployments.find(item => item.deploymentId === 'parallel-candidate');
  assert.equal(transitionDemoDeployment(candidateState, candidate.deploymentId, 'active', { expectedGeneration: candidate.generation, occurredAt: stamp }), null, 'a second active deployment requires the atomic promotion command');
  const wrongGeneration = transitionDemoDeployment(candidateState, candidate.deploymentId, 'failed', { expectedGeneration: 1, occurredAt: stamp });
  assert.equal(wrongGeneration, null, 'stale demo actions must fail without mutation');
});

test('replacement promotion atomically activates the candidate and drains the prior deployment', () => {
  const initial = createInitialDemoEnvironmentState();
  const active = initial.deployments.find(item => item.status === 'active');
  let state = createDemoDeployment(initial, { agencyName: active.agencyName, agencyId: active.agencyId, allowExistingAgency: true, hostingMode: active.hostingMode, releaseId: 'demo-upgrade', deploymentId: 'candidate', occurredAt: stamp });
  let candidate = state.deployments.find(item => item.deploymentId === 'candidate');
  state = transitionDemoDeployment(state, candidate.deploymentId, 'provisioning', { expectedGeneration: candidate.generation, occurredAt: stamp });
  candidate = state.deployments.find(item => item.deploymentId === 'candidate');
  state = transitionDemoDeployment(state, candidate.deploymentId, 'provisioned', { expectedGeneration: candidate.generation, occurredAt: stamp });
  candidate = state.deployments.find(item => item.deploymentId === 'candidate');
  const promoted = promoteDemoDeployment(state, candidate.deploymentId, active.deploymentId, { candidateGeneration: candidate.generation, activeGeneration: active.generation, occurredAt: stamp });
  assert.equal(promoted.deployments.find(item => item.deploymentId === candidate.deploymentId).status, 'active');
  assert.equal(promoted.deployments.find(item => item.deploymentId === active.deploymentId).status, 'draining');
  assert.equal(promoted.deployments.filter(item => item.agencyId === active.agencyId && item.status === 'active').length, 1);
  assert.equal(promoted.events[0].type, 'atomic_promotion');
  assert.equal(promoted.events[1].type, 'atomic_promotion');
});

test('local rollback reactivates the prior draining deployment and drains the current one atomically', () => {
  const initial = createInitialDemoEnvironmentState();
  const current = initial.deployments.find(item => item.status === 'active');
  const prior = initial.deployments.find(item => item.status === 'draining');
  const rolledBack = promoteDemoDeployment(initial, prior.deploymentId, current.deploymentId, { candidateGeneration: prior.generation, activeGeneration: current.generation, occurredAt: stamp });
  assert.equal(rolledBack.deployments.find(item => item.deploymentId === prior.deploymentId).status, 'active');
  assert.equal(rolledBack.deployments.find(item => item.deploymentId === current.deploymentId).status, 'draining');
  assert.equal(rolledBack.deployments.find(item => item.deploymentId === prior.deploymentId).previousDeploymentId, current.deploymentId);
});

test('rollback can only target the immediate predecessor of the active deployment', () => {
  const initial = createInitialDemoEnvironmentState();
  const active = initial.deployments.find(item => item.status === 'active');
  const older = initial.deployments.find(item => item.status === 'draining');
  let state = createDemoDeployment(initial, { agencyName: active.agencyName, agencyId: active.agencyId, allowExistingAgency: true, hostingMode: active.hostingMode, releaseId: 'demo-next', deploymentId: 'next-candidate', occurredAt: stamp });
  let candidate = state.deployments.find(item => item.deploymentId === 'next-candidate');
  state = transitionDemoDeployment(state, candidate.deploymentId, 'provisioning', { expectedGeneration: candidate.generation, occurredAt: stamp });
  candidate = state.deployments.find(item => item.deploymentId === candidate.deploymentId);
  state = transitionDemoDeployment(state, candidate.deploymentId, 'provisioned', { expectedGeneration: candidate.generation, occurredAt: stamp });
  candidate = state.deployments.find(item => item.deploymentId === candidate.deploymentId);
  state = promoteDemoDeployment(state, candidate.deploymentId, active.deploymentId, { candidateGeneration: candidate.generation, activeGeneration: active.generation, occurredAt: stamp });
  const current = state.deployments.find(item => item.status === 'active');
  assert.equal(current.previousDeploymentId, active.deploymentId);
  assert.equal(isImmediateRollbackDemoDeployment(state, active.deploymentId, current.deploymentId), true);
  assert.equal(isImmediateRollbackDemoDeployment(state, older.deploymentId, current.deploymentId), false);
  assert.equal(promoteDemoDeployment(state, older.deploymentId, current.deploymentId, { candidateGeneration: older.generation, activeGeneration: current.generation, occurredAt: stamp }), null);
  const rollback = promoteDemoDeployment(state, active.deploymentId, current.deploymentId, { candidateGeneration: state.deployments.find(item => item.deploymentId === active.deploymentId).generation, activeGeneration: current.generation, occurredAt: stamp });
  assert.ok(rollback);
  const rolledBackActive = rollback.deployments.find(item => item.status === 'active');
  assert.equal(rolledBackActive.deploymentId, active.deploymentId);
  assert.equal(rolledBackActive.previousDeploymentId, current.deploymentId);
  const afterRollbackCurrent = rollback.deployments.find(item => item.deploymentId === current.deploymentId);
  assert.equal(promoteDemoDeployment(rollback, older.deploymentId, rolledBackActive.deploymentId, { candidateGeneration: older.generation, activeGeneration: rolledBackActive.generation, occurredAt: stamp }), null);
  assert.equal(afterRollbackCurrent.status, 'draining');
});

test('decommissioned deployments are terminal and never hard-deleted from the event history', () => {
  const initial = createInitialDemoEnvironmentState();
  const draining = initial.deployments.find(item => item.status === 'draining');
  const retired = transitionDemoDeployment(initial, draining.deploymentId, 'decommissioned', { expectedGeneration: draining.generation, occurredAt: stamp });
  assert.equal(retired.deployments.some(item => item.deploymentId === draining.deploymentId), true);
  const terminal = retired.deployments.find(item => item.deploymentId === draining.deploymentId);
  assert.equal(transitionDemoDeployment(retired, terminal.deploymentId, 'active', { expectedGeneration: terminal.generation, occurredAt: stamp }), null);
  assert.ok(retired.events.some(event => event.deploymentId === draining.deploymentId && event.toStatus === 'decommissioned'));
});

test('demo state recovers malformed storage and persists only a validated synthetic snapshot', () => {
  const storage = memoryStorage({ [PLATFORM_ENVIRONMENT_DEMO_STORAGE_KEY]: '{invalid' });
  const recovered = readDemoEnvironmentState(storage);
  assert.equal(recovered.recovered, true);
  assert.ok(recovered.state.deployments.every(item => item.syntheticOnly));
  assert.equal(writeDemoEnvironmentState(recovered.state, storage), true);
  assert.equal(readDemoEnvironmentState(storage).recovered, false);
  assert.equal(writeDemoEnvironmentState({ schemaVersion: 1, deployments: [{ real: true }], events: [] }, storage), false);
});

test('legacy demo snapshots infer only the nearest draining predecessor and reject cross-agency lineage', () => {
  const legacy = createInitialDemoEnvironmentState();
  for (const deployment of legacy.deployments) delete deployment.previousDeploymentId;
  const storage = memoryStorage({ [PLATFORM_ENVIRONMENT_DEMO_STORAGE_KEY]: JSON.stringify(legacy) });
  const restored = readDemoEnvironmentState(storage);
  assert.equal(restored.recovered, false);
  assert.equal(restored.state.deployments.find(item => item.status === 'active').previousDeploymentId, 'demo-deployment-coastal-draining');
  const invalid = createInitialDemoEnvironmentState();
  invalid.deployments[0].previousDeploymentId = 'demo-deployment-palmetto-provisioning';
  assert.equal(writeDemoEnvironmentState(invalid, memoryStorage()), false);
  const duplicateActive = createInitialDemoEnvironmentState();
  duplicateActive.deployments.push({ ...duplicateActive.deployments[0], deploymentId: 'duplicate-active', generation: 6, previousDeploymentId: null });
  assert.equal(writeDemoEnvironmentState(duplicateActive, memoryStorage()), false);
  const crossAgencyEvent = createInitialDemoEnvironmentState();
  crossAgencyEvent.events[0].agencyId = 'demo-agency-coastal';
  assert.equal(writeDemoEnvironmentState(crossAgencyEvent, memoryStorage()), false);
  const unknownEventDeployment = createInitialDemoEnvironmentState();
  unknownEventDeployment.events[0].deploymentId = 'missing-deployment';
  assert.equal(writeDemoEnvironmentState(unknownEventDeployment, memoryStorage()), false);
  const impossibleEvent = createInitialDemoEnvironmentState();
  impossibleEvent.events[0].fromStatus = 'active';
  impossibleEvent.events[0].toStatus = 'provisioning';
  assert.equal(writeDemoEnvironmentState(impossibleEvent, memoryStorage()), false);
  const duplicateEvents = createInitialDemoEnvironmentState();
  duplicateEvents.events[1].id = duplicateEvents.events[0].id;
  assert.equal(writeDemoEnvironmentState(duplicateEvents, memoryStorage()), false);
  const futureGenerationEvent = createInitialDemoEnvironmentState();
  futureGenerationEvent.events[0].generation = 3;
  assert.equal(writeDemoEnvironmentState(futureGenerationEvent, memoryStorage()), false);
});
