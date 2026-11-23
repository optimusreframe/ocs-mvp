import { assertLocalApiPath } from './local-api-path.js';
import { createPortalAuthEpoch } from './portal-auth-epoch.js';
import { createPortalAuthRequestTracker } from './portal-auth-request-tracker.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const clean = (value, min, max) => typeof value === 'string' && value.length >= min && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const production = value => value.synthetic === false && value.externalServices === false;
const channelName = value => value === 'email' || value === 'sms';
const instant = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
const error = (code, status) => Object.assign(new Error(`Portal: ${code}.`), { code, ...(status === undefined ? {} : { status }) });
function requireProtocol(valid) { if (!valid) throw error('invalid-response'); }

function loginCredentials(value) {
  const keys = value?.method === 'claim_zip' ? ['method', 'claimNumber', 'zipCode']
    : value?.method === 'contact_zip_last_name' ? ['method', 'contact', 'zipCode', 'lastName'] : [];
  if (!keys.length || !exact(value, keys) || !/^\d{5}(?:-\d{4})?$/.test(value.zipCode)
    || typeof value.zipCode !== 'string'
    || (value.method === 'claim_zip' ? !clean(value.claimNumber, 1, 120)
      : !clean(value.contact, 3, 254) || !clean(value.lastName, 1, 100))) throw error('invalid-credentials');
  return Object.fromEntries(keys.map(key => [key, value[key]]));
}

/** Cookie-only production protocol. Mount a separate renderer before enabling a public entry. */
export function createPortalProductionClient({ origin = globalThis.location?.origin, fetchImpl = globalThis.fetch, onChange = () => {} } = {}) {
  let authority;
  try { authority = new URL(origin); } catch { throw error('invalid-origin'); }
  if (authority.protocol !== 'https:' || authority.origin !== origin || typeof fetchImpl !== 'function' || typeof onChange !== 'function') throw error('invalid-origin');
  const epoch = createPortalAuthEpoch();
  const requests = createPortalAuthRequestTracker();
  let state = Object.freeze({ status: 'unconfigured', agencyId: null, channels: Object.freeze([]), expiresAt: null, generation: epoch.snapshot() });
  let credentials = null;
  let busy = false;
  let logoutPromise = null;
  const update = (status, details = {}) => {
    state = Object.freeze({ status, agencyId: state.agencyId, channels: Object.freeze([]), expiresAt: null, ...details, generation: epoch.snapshot() });
    // A renderer failure cannot prevent local redaction or server revocation.
    try { onChange(state); } catch { /* Consumers recover their own rendering failures. */ }
  };
  function available(statuses) {
    if (busy || logoutPromise || !statuses.includes(state.status)) throw error('invalid-state');
  }
  async function request(path, { body, method = 'GET', expectedStatus = 200 } = {}) {
    const url = new URL(assertLocalApiPath(path, origin), origin).href;
    let response;
    try {
      response = await fetchImpl(url, {
        method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch { throw error('network-error'); }
    requireProtocol(response && !response.redirected && (!response.url || response.url === url));
    if (response.status !== expectedStatus) throw error('request-rejected', response.status);
    if (expectedStatus === 204) return null;
    requireProtocol(/^application\/json(?:\s*;|$)/i.test(response.headers?.get('content-type') ?? ''));
    try { return await response.json(); } catch { throw error('invalid-response'); }
  }
  async function exclusive(operation, status) {
    busy = true;
    const token = epoch.begin();
    const pending = requests.run(() => operation(token));
    update(status);
    try { return await pending; }
    finally { busy = false; }
  }
  const sessionValid = (body, expiring = false) => exact(body, ['authenticated', 'synthetic', 'externalServices', ...(expiring ? ['expiresAt'] : [])])
    && body.authenticated === true && production(body) && (!expiring || instant(body.expiresAt));
  async function readSession(token) {
    try {
      const body = await request('/v1/auth/portal/session');
      requireProtocol(sessionValid(body));
      if (epoch.isCurrent(token)) update('authenticated');
    } catch (failure) {
      if (!epoch.isCurrent(token)) return;
      if (failure.status === 401) { update('anonymous'); return; }
      update('unavailable');
      throw failure;
    }
  }
  const client = {
    get snapshot() { return state; },
    initialize() {
      available(['unconfigured', 'unavailable']);
      if (state.agencyId !== null) throw error('invalid-state');
      return exclusive(async token => {
        try {
          const body = await request('/v1/auth/portal/configuration');
          requireProtocol(exact(body, ['agencyId']) && typeof body.agencyId === 'string' && uuid.test(body.agencyId));
          if (!epoch.isCurrent(token)) return;
          update('checking-session', { agencyId: body.agencyId });
          await readSession(token);
        } catch (failure) {
          if (epoch.isCurrent(token)) update('unavailable');
          throw failure;
        }
      }, 'configuring');
    },
    refreshSession() {
      available(['authenticated', 'anonymous', 'unavailable']);
      if (!state.agencyId) throw error('invalid-state');
      credentials = null;
      return exclusive(readSession, 'checking-session');
    },
    chooseChannels(input) {
      available(['anonymous']);
      const pendingCredentials = loginCredentials(input);
      const agencyId = state.agencyId;
      return exclusive(async token => {
        try {
          const body = await request(`/v1/auth/portal/login/${agencyId}`, { method: 'POST', body: pendingCredentials });
          requireProtocol(exact(body, ['channelSelectionRequired', 'synthetic', 'externalServices', 'channels']) && production(body)
            && body.channelSelectionRequired === true && Array.isArray(body.channels) && body.channels.length <= 2
            && body.channels.every(item => exact(item, ['channel', 'maskedDestination']) && channelName(item.channel) && clean(item.maskedDestination, 4, 254))
            && new Set(body.channels.map(item => item.channel)).size === body.channels.length);
          if (!epoch.isCurrent(token)) return;
          credentials = pendingCredentials;
          update('selecting-channel', { channels: Object.freeze(body.channels.map(item => Object.freeze({ ...item }))) });
        } catch (failure) {
          if (epoch.isCurrent(token)) { credentials = null; update(failure.status === 401 ? 'anonymous' : 'revocation-required'); }
          throw failure;
        }
      }, 'checking-credentials');
    },
    sendCode(channel) {
      available(['selecting-channel']);
      if (!state.channels.some(item => item.channel === channel)) throw error('invalid-channel');
      const body = { ...credentials, deliveryChannel: channel };
      const agencyId = state.agencyId;
      credentials = null;
      return exclusive(async token => {
        try {
          const result = await request(`/v1/auth/portal/login/${agencyId}`, { method: 'POST', body });
          requireProtocol(exact(result, ['stepUpRequired', 'synthetic', 'externalServices', 'deliveryChannel', 'deliveryStatus', 'expiresAt'])
            && production(result) && result.stepUpRequired === true && result.deliveryStatus === 'queued' && result.deliveryChannel === channel && instant(result.expiresAt));
          if (epoch.isCurrent(token)) update('challenge', { expiresAt: result.expiresAt });
        } catch (failure) {
          if (epoch.isCurrent(token)) update('revocation-required');
          throw failure;
        }
      }, 'sending-code');
    },
    verify(code) {
      available(['challenge']);
      if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw error('invalid-code');
      const expiresAt = state.expiresAt;
      return exclusive(async token => {
        try {
          const body = await request('/v1/auth/portal/step-up', { method: 'POST', body: { code } });
          requireProtocol(sessionValid(body, true));
          if (epoch.isCurrent(token)) update('authenticated', { expiresAt: body.expiresAt });
        } catch (failure) {
          if (epoch.isCurrent(token)) update(failure.status === 401 ? 'challenge' : 'revocation-required', failure.status === 401 ? { expiresAt } : {});
          throw failure;
        }
      }, 'verifying');
    },
    logout() {
      if (state.status === 'disposed') return Promise.reject(error('invalid-state'));
      if (logoutPromise) return logoutPromise;
      epoch.invalidate();
      credentials = null;
      logoutPromise = Promise.resolve().then(async () => {
        try {
          // Do not abort cookie-producing requests: a late response must precede revocation.
          await requests.drain();
          await request('/v1/auth/portal/logout', { method: 'POST', expectedStatus: 204 });
          if (state.status !== 'disposed') update(state.agencyId ? 'anonymous' : 'unconfigured');
        } catch (failure) {
          if (state.status !== 'disposed') update('logout-failed');
          throw failure;
        } finally { logoutPromise = null; }
      });
      update('signing-out');
      return logoutPromise;
    },
    dispose() {
      epoch.invalidate();
      credentials = null;
      update('disposed', { agencyId: null });
    },
  };
  return Object.freeze(client);
}
