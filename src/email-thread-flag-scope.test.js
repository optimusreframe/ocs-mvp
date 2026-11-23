import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { emailThreadFlagsForAgency, toggleEmailThreadFlagForAgency } from './email-thread-flag-scope.js';

const demoSource = readFileSync(fileURLToPath(new URL('./full-demo.js', import.meta.url)), 'utf8');

test('email thread flags are projected only from the active agency bucket', () => {
  const scoped = toggleEmailThreadFlagForAgency({}, 'agency-a', 'read', 'thread-1');
  assert.equal(emailThreadFlagsForAgency({ scopedFlags: scoped, agencyId: 'agency-a' }).emailRead['thread-1'], true);
  assert.equal(emailThreadFlagsForAgency({ scopedFlags: scoped, agencyId: 'agency-b' }).emailRead['thread-1'], undefined);
});

test('legacy email flags are visible only in the local demo agency', () => {
  const legacyState = { emailRead: { 'thread-1': true }, emailStarred: {}, emailArchived: {} };
  assert.equal(emailThreadFlagsForAgency({ legacyState, agencyId: 'demo-agency', demoAgencyId: 'demo-agency' }).emailRead['thread-1'], true);
  assert.equal(emailThreadFlagsForAgency({ legacyState, agencyId: 'tenant-a', demoAgencyId: 'demo-agency' }).emailRead['thread-1'], undefined);
});

test('email flag toggle preserves other agency buckets and does not mutate its input', () => {
  const before = { 'agency-a': { emailRead: { old: true }, emailStarred: {}, emailArchived: {} } };
  const after = toggleEmailThreadFlagForAgency(before, 'agency-b', 'archived', 'thread-2');
  assert.equal(after['agency-b'].emailArchived['thread-2'], true);
  assert.deepEqual(after['agency-a'], before['agency-a']);
  assert.equal(before['agency-b'], undefined);
});

test('email flag category toggles work for read, starred and archived state', () => {
  let scoped = {};
  for (const category of ['read', 'starred', 'archived']) scoped = toggleEmailThreadFlagForAgency(scoped, 'agency-a', category, category);
  const projection = emailThreadFlagsForAgency({ scopedFlags: scoped, agencyId: 'agency-a' });
  assert.equal(projection.emailRead.read, true);
  assert.equal(projection.emailStarred.starred, true);
  assert.equal(projection.emailArchived.archived, true);
});

test('email view, archive navigation and local flag actions use agency scoped state', () => {
  assert.match(demoSource, /emailThreadFlagsForAgency\(\{scopedFlags:state\.emailThreadFlagsByAgency,legacyState:state,agencyId:activeCommunicationMatchAgencyId\(\),demoAgencyId:DEMO_AGENCY_ID\}\)/);
  assert.match(demoSource, /toggleEmailThreadFlagForAgency\(state\.emailThreadFlagsByAgency,activeCommunicationMatchAgencyId\(\),flag,threadId\)/);
  assert.match(demoSource, /logCommunicationActivity\('email-thread-flag-updated'/);
});

test('demo reset clears email flags because they belong to the main local state', () => {
  assert.match(demoSource, /emailThreadFlagsByAgency: \{\}/);
  assert.match(demoSource, /const DEMO_STORAGE_KEYS = \[STORE_KEY,/);
  assert.match(demoSource, /clearDemoStateStorage\(storage, DEMO_STORAGE_KEYS\)/);
});
