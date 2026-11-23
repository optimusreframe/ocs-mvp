#!/usr/bin/env node

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { formatSafeOperationalFailure } from '../server/safe-operational-error.js';

// Numeric literals avoid DNS rebinding or hosts-file redirection in this local-only probe.
const allowedLoopbackHosts = new Set(['127.0.0.1', '[::1]']);
const summaryRequiredKeys = Object.freeze([
  'generatedAt', 'source', 'claims', 'tasks', 'emailClassifications',
  'integrationInbox', 'priorities', 'activity',
]);

export function normalizeLoopbackApiOrigin(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new TypeError('OCS_LOCAL_API_TARGET must be a valid loopback URL.');
  }

  if (url.protocol !== 'http:' || !allowedLoopbackHosts.has(url.hostname)
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new TypeError('OCS_LOCAL_API_TARGET must be a plain HTTP loopback origin without credentials, path, query, or fragment.');
  }
  return url.origin;
}

async function readJson(response) {
  try {
    const body = await response.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

async function getJson(fetchImpl, url, headers, timeoutMs) {
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { response, body: await readJson(response) };
  } catch {
    return null;
  }
}

function validSummaryShape(body) {
  if (!body || summaryRequiredKeys.some((key) => !(key in body))) return false;
  if (body.source !== 'tenant_api' || !body.claims || typeof body.claims !== 'object'
      || !body.tasks || typeof body.tasks !== 'object'
      || !body.emailClassifications || typeof body.emailClassifications !== 'object'
      || !body.integrationInbox || typeof body.integrationInbox !== 'object'
      || typeof body.integrationInbox.visible !== 'boolean'
      || !body.priorities || typeof body.priorities !== 'object'
      || !body.activity || typeof body.activity !== 'object') return false;
  const inbox = body.integrationInbox;
  return inbox.visible
    ? Number.isInteger(inbox.pendingClassificationCount) && inbox.pendingClassificationCount >= 0
    : inbox.pendingClassificationCount === null;
}

export async function checkLocalApiContract({
  target = process.env.OCS_LOCAL_API_TARGET ?? 'http://127.0.0.1:4180',
  fetchImpl = globalThis.fetch,
  timeoutMs = 1500,
} = {}) {
  const origin = normalizeLoopbackApiOrigin(target);
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');

  const healthResult = await getJson(fetchImpl, `${origin}/healthz`, { accept: 'application/json' }, timeoutMs);
  if (!healthResult) return { origin, status: 'unreachable', checked: 'health' };
  if (healthResult.response.status !== 200) {
    return { origin, status: 'health_http_error', httpStatus: healthResult.response.status };
  }
  const health = healthResult.body;
  if (health?.status !== 'ok' || health.runtime !== 'local-development' || health.externalServices !== false) {
    return { origin, status: 'not_confirmed_local_development', httpStatus: 200 };
  }

  const summaryResult = await getJson(fetchImpl, `${origin}/v1/dashboard/summary`, {
    accept: 'application/json',
    'x-ocs-demo-actor': 'admin-a',
  }, timeoutMs);
  if (!summaryResult) return { origin, status: 'unreachable', checked: 'summary' };
  if (summaryResult.response.status !== 200) {
    return { origin, status: 'summary_http_error', httpStatus: summaryResult.response.status };
  }

  const body = summaryResult.body;
  const missingKeys = summaryRequiredKeys.filter((key) => !body || !(key in body));
  const valid = validSummaryShape(body);
  if (!valid) {
    return {
      origin,
      status: 'contract_mismatch',
      httpStatus: 200,
      missingKeys,
      malformed: !body || missingKeys.length === 0,
    };
  }

  return { origin, status: 'current', httpStatus: 200, checkedKeys: summaryRequiredKeys };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = await checkLocalApiContract();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (result.status !== 'current') process.exitCode = 1;
  } catch (error) {
    process.stderr.write(formatSafeOperationalFailure('Local API contract preflight', error));
    process.exitCode = 2;
  }
}
