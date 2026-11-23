import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaffAgencyBrandingClient } from './staff-agency-branding-client.js';
import { bindStaffClaimCommandClient } from './staff-claim-command-session.js';
const agency = () => ({ agencyId: 'd2319000-0000-4000-8000-000000000001', membershipId: 'd2319000-0000-4000-8000-000000000002', role: 'agency_admin' });
function setup() {
  let auth = { mode: 'workspace-unavailable', selectedAgency: agency() }; let reads = 0, writes = 0; const options = {};
  const storage = new Map(), memory = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) }, context = { claimCommandOptions: { getStorage: () => memory }, staffAuthSession: { get snapshot() { return auth; } } };
  const original = { readCapabilitiesSnapshot: async () => { reads++; return { role: 'agency_admin', capabilities: ['agency.access.manage'] }; }, readAgencyProfile: async () => { reads++; return { version: 1 }; }, updateAgencyProfile: async (...args) => { writes++; return args; } };
  const getClient = async () => options.resolver ? options.resolver() : bindStaffClaimCommandClient(context, original);
  const client = createStaffAgencyBrandingClient({ getClient, getContext: () => auth });
  return { client, options, get auth() { return auth; }, replace: value => { auth = value; }, reads: () => reads, writes: () => writes, original, context };
}
test('Branding refresh resolves current guarded client while an old bound client remains fenced', async () => {
  const f = setup(), old = bindStaffClaimCommandClient(f.context, f.original);
  await f.client.readCapabilitiesSnapshot(); f.replace({ ...f.auth, agencyProfile: { settingsVersion: 2 } });
  assert.throws(() => old.readAgencyProfile(), { code: 'CLAIM_COMMAND_PENDING' });
  await f.client.readAgencyProfile(); assert.deepEqual(await f.client.updateAgencyProfile(2, { brandColor: '#335577' }, 'synthetic-explicit-key'), [2, { brandColor: '#335577' }, 'synthetic-explicit-key']); assert.equal(f.reads(), 2); assert.equal(f.writes(), 1);
});
for (const change of ['membership', 'role', 'session']) test('Branding current client refuses changed ' + change + ' before resolving or dispatching', async () => {
  const f = setup(), selected = { ...f.auth.selectedAgency, ...(change === 'membership' ? { membershipId: 'changed' } : change === 'role' ? { role: 'adjuster' } : {}) };
  f.replace({ ...f.auth, selectedAgency: selected }); await assert.rejects(f.client.updateAgencyProfile(1, {}, 'synthetic-key'), { status: 403 }); assert.equal(f.writes(), 0);
});
test('Branding current client checks ownership after awaiting the guarded resolver', async () => {
  const f = setup(); let release; f.options.resolver = () => new Promise(r => { release = r; }); const pending = f.client.updateAgencyProfile(1, {}, 'synthetic-key');
  f.replace({ mode: 'login-required', selectedAgency: null }); release(f.original); await assert.rejects(pending, { status: 403 }); assert.equal(f.writes(), 0);
});
test('Branding current client propagates existing command barrier without retry or unwrapped fallback', async () => {
  const f = setup(); let calls = 0; f.options.resolver = async () => ({ updateAgencyProfile() { calls++; throw Object.assign(Error('Synthetic pending command'), { code: 'CLAIM_COMMAND_PENDING' }); } });
  await assert.rejects(f.client.updateAgencyProfile(1, {}, 'synthetic-key'), { code: 'CLAIM_COMMAND_PENDING' }); assert.equal(calls, 1); assert.equal(f.writes(), 0);
});
