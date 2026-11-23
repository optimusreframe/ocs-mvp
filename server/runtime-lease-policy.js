import { PRODUCTION_LEASED_PROCESS_KINDS } from './production-process-catalog.js';

const workerKinds = Object.freeze([
  ...PRODUCTION_LEASED_PROCESS_KINDS,
]);

export const PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS = Object.freeze(Object.fromEntries(
  workerKinds.map((workerKind) => {
    const prefix = workerKind.toUpperCase().replaceAll('-', '_');
    return [workerKind, Object.freeze({
      ttlMs: `OCS_${prefix}_RUNTIME_LEASE_TTL_MS`,
      heartbeatMs: `OCS_${prefix}_RUNTIME_LEASE_HEARTBEAT_MS`,
    })];
  }),
));

function invalid() {
  throw new Error('Production runtime lease policy is missing or invalid.');
}

function positiveInteger(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,8}$/.test(value)) invalid();
  const number = Number(value);
  if (!Number.isSafeInteger(number)) invalid();
  return number;
}

/** Requires per-worker deployment policy; heartbeat must leave two thirds of the lease for recovery. */
export function parseProductionRuntimeLeasePolicy({ env = process.env, workerKind } = {}) {
  const selectors = PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS[workerKind];
  if (!selectors || !env || typeof env !== 'object' || Array.isArray(env)) invalid();
  const ttlMs = positiveInteger(env[selectors.ttlMs]);
  const heartbeatMs = positiveInteger(env[selectors.heartbeatMs]);
  if (ttlMs < 300 || ttlMs > 300_000 || heartbeatMs < 100 || heartbeatMs > Math.floor(ttlMs / 3)) invalid();
  return Object.freeze({ workerKind, ttlMs, heartbeatMs });
}
