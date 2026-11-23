import { assertParsedProductionRuntimeConfig } from './production-runtime-config.js';
import { PRODUCTION_RUNTIME_COMPOSITION_SELECTOR } from './production-runtime-environment.js';
import { settlesWithin } from './runtime-lease-supervisor.js';

const COMPOSITION_ID = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const selections = new WeakSet();
const registries = new WeakMap();
export const PRODUCTION_RUNTIME_COMPOSITION_STARTUP_TIMEOUT_MS = 30_000;
export const PRODUCTION_RUNTIME_CLEANUP_TIMEOUT_MS = 5_000;

function invalid() {
  throw new Error('Production runtime composition is invalid or unavailable.');
}

/** Read only a safe selector; provider configuration remains the responsibility of the selected static factory. */
export function parseProductionCompositionSelection(env = process.env) {
  const compositionId = env?.[PRODUCTION_RUNTIME_COMPOSITION_SELECTOR];
  if (!env || typeof env !== 'object' || Array.isArray(env)
    || env.OCS_RUNTIME !== 'production' || typeof compositionId !== 'string'
    || !COMPOSITION_ID.test(compositionId)) invalid();
  const selection = Object.freeze({ runtime: 'production', compositionId });
  selections.add(selection);
  return selection;
}

/** Factories must be statically imported in code. Environment values can never select a module or file path. */
export function createProductionRuntimeRegistry(factories = {}) {
  if (!factories || typeof factories !== 'object' || Array.isArray(factories)
    || (Object.getPrototypeOf(factories) !== Object.prototype && Object.getPrototypeOf(factories) !== null)) invalid();
  const entries = Object.entries(factories);
  if (entries.some(([id, factory]) => !COMPOSITION_ID.test(id) || typeof factory !== 'function')) invalid();
  const registry = Object.freeze({ kind: 'ocs-production-static-runtime-registry' });
  registries.set(registry, new Map(entries));
  return registry;
}

/** Validate availability without invoking a factory or touching infrastructure. */
export function assertProductionCompositionRegistered({ selection, registry } = {}) {
  const factories = registry && registries.get(registry);
  if (!selections.has(selection) || !factories?.has(selection.compositionId)) invalid();
  return selection;
}

function assertPreparedAgencyApiRuntime(prepared, config) {
  const lease = prepared?.runtimeLease;
  const provider = prepared?.runtimeLeaseProvider;
  if (!prepared || typeof prepared !== 'object'
    || !prepared.app || typeof prepared.app.listen !== 'function'
    || typeof prepared.close !== 'function'
    || prepared.config !== config
    || prepared.config?.runtime !== 'production'
    || prepared.config.agencyId !== config.agencyId
    || prepared.config.runtimeId !== config.runtimeId
    || prepared.config.deploymentGeneration !== config.deploymentGeneration
    || typeof prepared.advanceRuntimeLease !== 'function'
    || !lease || typeof lease !== 'object' || Array.isArray(lease)
    || !UUID.test(lease.leaseId ?? '') || !UUID.test(lease.deploymentId ?? '')
    || lease.workerKind !== 'agency-api' || lease.agencyId !== config.agencyId
    || lease.workerRuntimeId !== config.runtimeId
    || lease.deploymentGeneration !== config.deploymentGeneration
    || !Number.isSafeInteger(lease.generation) || lease.generation < 1
    || lease.leaseDurationMs !== config.apiRuntimeLeasePolicy?.ttlMs
    || typeof provider?.assertCurrent !== 'function' || typeof provider?.renew !== 'function'
    || prepared.runtimeLeaseHeartbeatIntervalMs !== config.apiRuntimeLeasePolicy?.heartbeatMs
    || !Number.isSafeInteger(prepared.runtimeLeaseInitialRemainingMs)
    || prepared.runtimeLeaseInitialRemainingMs < 1
    || prepared.runtimeLeaseInitialRemainingMs > lease.leaseDurationMs) invalid();
}

/** Resolve a reviewed static composition and reject incomplete server runtimes. */
export async function resolveProductionRuntime({ selection, config, registry,
  startupTimeoutMs = PRODUCTION_RUNTIME_COMPOSITION_STARTUP_TIMEOUT_MS,
  cleanupTimeoutMs = PRODUCTION_RUNTIME_CLEANUP_TIMEOUT_MS,
  timers = globalThis,
  onStartupTimeout = () => {
    process.stderr.write('OCS production API runtime composition exceeded its startup safety deadline; terminating the process.\n');
    process.exit(1);
  },
} = {}) {
  assertProductionCompositionRegistered({ selection, registry });
  assertParsedProductionRuntimeConfig(config);
  if (selection.runtime !== config.runtime || !Number.isSafeInteger(startupTimeoutMs) || startupTimeoutMs < 1
    || startupTimeoutMs > 300_000 || !Number.isSafeInteger(cleanupTimeoutMs) || cleanupTimeoutMs < 1
    || cleanupTimeoutMs > 300_000 || typeof timers?.setTimeout !== 'function'
    || typeof timers?.clearTimeout !== 'function' || typeof onStartupTimeout !== 'function') invalid();
  const factory = registries.get(registry).get(selection.compositionId);
  let prepared;
  try {
    let preparedCandidate;
    const factoryPromise = Promise.resolve().then(() => factory(Object.freeze({ runtime: 'production', compositionId: selection.compositionId, config })))
      .then((value) => { preparedCandidate = value; });
    const startupResult = await settlesWithin(factoryPromise, startupTimeoutMs, timers);
    if (!startupResult.settled) {
      factoryPromise.then(async () => {
        if (typeof preparedCandidate?.close !== 'function') return;
        const closeResult = await settlesWithin(Promise.resolve().then(() => preparedCandidate.close()), cleanupTimeoutMs, timers);
        if (!closeResult.settled) { try { onStartupTimeout('late-composition-close'); } catch {} }
      }).catch(() => {});
      try { onStartupTimeout('composition-startup'); } catch {}
      invalid();
    }
    if (startupResult.error) invalid();
    prepared = preparedCandidate;
    assertPreparedAgencyApiRuntime(prepared, config);
    return prepared;
  } catch {
    if (prepared && typeof prepared.close === 'function') {
      const closeResult = await settlesWithin(Promise.resolve().then(() => prepared.close()), cleanupTimeoutMs, timers);
      if (!closeResult.settled) { try { onStartupTimeout('composition-cleanup'); } catch {} }
    }
    invalid();
  }
}

