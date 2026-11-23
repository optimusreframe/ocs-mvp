import {calendarWriteIdentity} from './calendar-write-intent-sdk.js';

// Correlation only. Neither event fields nor credentials nor permission proofs
// belong in this per-tab journal. A marker never authorizes a request.
const roles = ['agency_admin', 'adjuster', 'assistant', 'accounting'];
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const keys = ['v', 'key', 'digest', 'role', 'createdAt', 'eventId', 'claimId', 'kind', 'version'];
const closed = (value, names) => value && [Object.prototype, null].includes(Object.getPrototypeOf(value)) && Reflect.ownKeys(value).length === names.length && names.every(name => {
  const property = Object.getOwnPropertyDescriptor(value, name);
  return property?.enumerable && Object.hasOwn(property, 'value');
});
const failure = () => Object.assign(Error('Calendar command correlation could not be verified.'), {code: 'CALENDAR_COMMAND_STORAGE'});
export const calendarCommandStorageKey = (agencyId, membershipId) => 'ocs.calendar-command.v1:' + agencyId.toLowerCase() + ':' + membershipId.toLowerCase();
const valid = marker => {
  if (!closed(marker, keys) || marker.v !== 1 || !uuid(marker.key) || typeof marker.digest !== 'string' || !/^[a-f0-9]{64}$/.test(marker.digest) || !roles.includes(marker.role) || !Number.isSafeInteger(marker.createdAt) || marker.createdAt < 1 || marker.createdAt > Date.now() + 300000) return false;
  try {
    const identity = calendarWriteIdentity(marker.eventId, marker.claimId, {kind: marker.kind, version: marker.version});
    return Object.entries(identity).every(([name, value]) => marker[name] === value);
  } catch { return false; }
};

export function createCalendarCommandJournal({getContext, getStorage = () => globalThis.sessionStorage, isCurrent = () => true}) {
  function scope() {
    const auth = getContext(), agency = auth?.selectedAgency, storage = getStorage();
    if (!isCurrent() || auth?.mode !== 'workspace-unavailable' || !agency || !uuid(agency.agencyId) || !uuid(agency.membershipId) || !roles.includes(agency.role) || !storage || !['getItem', 'setItem', 'removeItem'].every(name => typeof storage[name] === 'function')) throw failure();
    const identity = {agencyId: agency.agencyId, membershipId: agency.membershipId, role: agency.role};
    const current = () => isCurrent() && getContext() === auth && auth.mode === 'workspace-unavailable' && auth.selectedAgency === agency && Object.entries(identity).every(([name, value]) => agency[name] === value) && getStorage() === storage;
    if (!current()) throw failure();
    return {storage, storageKey: calendarCommandStorageKey(identity.agencyId, identity.membershipId), identity, current};
  }
  function read() {
    try {
      const s = scope(), raw = s.storage.getItem(s.storageKey);
      let marker = null;
      if (raw !== null) {
        if (typeof raw !== 'string' || raw.length > 1024) throw failure();
        marker = JSON.parse(raw);
        if (!valid(marker)) throw failure();
        marker = Object.freeze(marker);
      }
      if (!s.current()) throw failure();
      return {...s, marker, error: null};
    } catch { return {marker: null, error: 'storage'}; }
  }
  const matches = marker => {
    const s = read();
    return !s.error && valid(marker) && Boolean(s.marker) && keys.every(name => marker[name] === s.marker[name]);
  };
  function creationPending(s) {
    // Enumerate Claim creation leases in this exact actor/agency namespace.
    // Incomplete Storage implementations cannot prove the absence of a lease.
    if (typeof s.storage.key !== 'function' || !Number.isSafeInteger(s.storage.length) || s.storage.length < 0) throw failure();
    const {agencyId, membershipId} = s.identity;
    const globalKey = 'ocs.agency-calendar-create.v1:' + agencyId.toLowerCase() + ':' + membershipId.toLowerCase();
    if (s.storage.getItem(globalKey) !== null) return true;
    const prefix = 'ocs.staff-calendar-intent.v1:' + agencyId.toLowerCase() + ':' + membershipId.toLowerCase() + ':';
    const length = s.storage.length;
    for (let index = 0; index < length; index++) {
      const name = s.storage.key(index);
      if (typeof name !== 'string') throw failure();
      if (name.toLowerCase().startsWith(prefix) && s.storage.getItem(name) !== null) return true;
    }
    if (s.storage.length !== length || !s.current()) throw failure();
    return false;
  }
  return Object.freeze({read, matches,
    retain(input) {
      if (!closed(input, ['eventId', 'claimId', 'kind', 'version', 'key', 'digest'])) throw failure();
      const identity = calendarWriteIdentity(input.eventId, input.claimId, {kind: input.kind, version: input.version});
      const s = read();
      if (s.error) throw failure();
      if (s.marker) {
        if (Object.entries({...identity, key: input.key, digest: input.digest}).every(([name, value]) => s.marker[name] === value)) return s.marker;
        throw failure();
      }
      const marker = Object.freeze({v: 1, ...identity, key: input.key, digest: input.digest, role: s.identity.role, createdAt: Date.now()});
      if (!valid(marker) || creationPending(s) || !s.current()) throw failure();
      s.storage.setItem(s.storageKey, JSON.stringify(marker));
      if (!s.current() || !matches(marker)) throw failure();
      return marker;
    },
    retire(marker) {
      const s = read();
      if (s.error || !matches(marker) || !s.current()) throw failure();
      s.storage.removeItem(s.storageKey);
      if (!s.current() || s.storage.getItem(s.storageKey) !== null || !s.current()) throw failure();
    }
  });
}
