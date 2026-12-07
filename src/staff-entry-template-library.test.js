import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStaffEntryTemplateLibrary } from './staff-entry-template-library.js';

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('a membership replacement while the lazy template SDK loads cannot mount or verify the old library', async () => {
  const loading = deferred();
  const original = {
    mode: 'workspace-unavailable',
    selectedAgency: {
      agencyId: '11111111-1111-4111-8111-111111111111',
      membershipId: '71111111-1111-4111-8111-111111111111',
      role: 'agency_admin',
    },
  };
  const session = { snapshot: original };
  let active = true;
  let mounted = 0;
  let verified = 0;
  const task = mountStaffEntryTemplateLibrary({
    target: { append() { mounted += 1; } },
    client: {
      documentTemplates: () => loading.promise,
      async readCapabilitiesSnapshot() { verified += 1; return { role: 'agency_admin', capabilities: ['documents.templates.manage'] }; },
    },
    session,
    current: () => active,
  });

  session.snapshot = { ...original, selectedAgency: { ...original.selectedAgency } };
  active = false;
  loading.resolve({});

  assert.equal(await task, null);
  assert.equal(mounted, 0);
  assert.equal(verified, 0);
});
