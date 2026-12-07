import test from 'node:test';
import assert from 'node:assert/strict';
import { claimUpdateFixture } from './claim-update-write-fixture.js';
import { admin } from './staff-shared-view-api-fixture.js';
import { createStaffClaimsWorkspace } from '../../src/staff-claims-workspace.js';
import { bindStaffClaimCommandClient, staffClaimCommandSession } from '../../src/staff-claim-command-session.js';
import { setup, walk } from '../../src/staff-claim-edit-test-fixture.js';

async function editor(f, { role = 'agency_admin', hold = false } = {}) {
  const data = new Map();
  const storageView = () => ({
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  });
  let storage = storageView();
  const h = setup();
  const actor = f.h.actors[role === 'adjuster' ? 'adjuster-a' : 'admin-a'];
  h.ctx.staffAuthSession.snapshot = {
    mode: 'workspace-unavailable',
    selectedAgency: { agencyId: f.h.agency, membershipId: actor.membershipId, role },
  };
  h.ctx.claimCommandOptions = { getStorage: () => storage };
  h.ctx.staffClaimsDetail = { ...h.ctx.staffClaimsDetail, ...(await f.current()).body };

  const origin = `http://127.0.0.1:${f.h.app.server.address().port}`;
  const wire = [];
  let lose = !hold;
  let release;
  let held;
  const gate = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { held = resolve; });
  const raw = createStaffClaimsWorkspace({
    agencyId: f.h.agency,
    fetchImpl: async (path, options = {}) => {
      const writer = options.method === 'PATCH' && path === `/v1/claims/${f.claimId}`;
      if (writer && hold) {
        held();
        await gate;
      }
      const event = { method: options.method ?? 'GET', path, writer, status: null };
      wire.push(event);
      const response = await fetch(origin + path, options);
      event.status = response.status;
      if (writer && lose) {
        lose = false;
        assert.equal(response.status, 200, await response.clone().text());
        await response.arrayBuffer();
        throw Error('Synthetic ACK lost');
      }
      return response;
    },
  });

  let client = bindStaffClaimCommandClient(h.ctx, raw);
  h.ctx.staffClaimsClientForSession = async () => client;
  const form = walk(h.render()).find(node => node.tag === 'form');
  h.fields(f.body, form);
  return {
    h,
    form,
    data,
    wire,
    raw,
    ready,
    release,
    get storage() { return storage; },
    send: () => h.save(form),
    get client() { return client; },
    get entry() { return staffClaimCommandSession(h.ctx); },
    async reopen(claimId = f.claimId) {
      const detail = await raw.read(claimId, f.clientId);
      h.ctx.staffClaimsDetail = detail;
      client = bindStaffClaimCommandClient(h.ctx, raw);
      return detail;
    },
    reload() {
      h.ctx.clearStaffClaimsWorkspace();
      // A page reload resets in-memory leases but retains sessionStorage bytes.
      storage = storageView();
      h.ctx.staffAuthSession.snapshot = { ...h.ctx.staffAuthSession.snapshot };
      client = bindStaffClaimCommandClient(h.ctx, raw);
    },
  };
}

function retainedMarker(editor) {
  assert.equal(editor.data.size, 1, 'the original opaque recovery marker remains in storage');
  const [[slot, raw]] = [...editor.data.entries()];
  return { slot, marker: JSON.parse(raw), raw };
}

async function verifyCorrectClaimRecoversOnlyAfterReopen(f, e) {
  const retained = retainedMarker(e);
  assert.ok(retained.slot.endsWith(`:${f.claimId}`), 'marker remains in its original Claim-specific slot');
  assert.equal(retained.marker.claimId, f.claimId);

  e.reload();
  const beforeUnscopedCheck = [...e.wire];
  assert.equal(await e.entry.updateFlow.resolve(e.client, e.client.claimUpdates()), false);
  assert.deepEqual(e.wire, beforeUnscopedCheck, 'an unselected workspace cannot look up or adopt the Claim marker');
  assert.deepEqual([...e.data.entries()], [[retained.slot, retained.raw]]);

  const other = await e.reopen(f.otherClaimId);
  assert.equal(other.id, f.otherClaimId);
  const beforeOtherClaimCheck = [...e.wire];
  assert.equal(await e.entry.updateFlow.resolve(e.client, e.client.claimUpdates()), false);
  assert.deepEqual(e.wire, beforeOtherClaimCheck, 'a different Claim cannot resolve the original marker');
  assert.deepEqual([...e.data.entries()], [[retained.slot, retained.raw]], 'the marker was not adopted into the other Claim scope');

  const reopened = await e.reopen(f.claimId);
  assert.equal(reopened.id, f.claimId);
  assert.equal(e.entry.claimId, f.claimId);
  assert.equal(await e.entry.updateFlow.resolve(e.client, e.client.claimUpdates()), true);
  assert.equal(e.entry.updateFlow.pending(), false);
  assert.equal(e.data.size, 0, 'the marker is retired only after the authorized Claim is re-opened and verified');
}

for (const scenario of ['metadata', 'noop', 'closed']) {
  test(`Actual metadata editor HTTP ${scenario} recovers lost ACK only after reopening the authorized Claim`, async t => {
    const f = await claimUpdateFixture(t, scenario === 'noop' ? 'noop' : 'metadata');
    let role = 'agency_admin';
    if (scenario === 'closed') {
      role = 'adjuster';
      f.h.setActor(f.h.actors['adjuster-a']);
      await admin.query(
        "UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read','claims.write'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",
        [f.h.agency],
      );
      await admin.query("UPDATE claims SET stage='closed',status='closed' WHERE id=$1", [f.claimId]);
    }

    const e = await editor(f, { role });
    await e.send();
    assert.equal(e.wire.filter(event => event.writer).length, 1);
    assert.ok(e.h.ctx.staffClaimEditAttempt);
    assert.ok(e.entry.updateFlow.pending());
    assert.doesNotMatch(JSON.stringify([...e.data]), /lossType|lossDate|region|fields/);
    await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1', [f.h.agency]);
    const before = await f.facts();

    await verifyCorrectClaimRecoversOnlyAfterReopen(f, e);
    assert.equal(e.wire.filter(event => event.writer).length, 1, 'recovery is read-only and does not repeat the PATCH');
    assert.ok(e.wire.some(event => event.method === 'GET' && event.path === `/v1/claims/${f.claimId}/summary` && event.status === 200));
    assert.ok(e.wire.some(event => event.method === 'GET' && event.path.startsWith(`/v1/claims/${f.claimId}/update-write-intent?`) && event.status === 200));
    assert.deepEqual(await f.facts(), before, 'resolving the committed receipt produces no second write or audit');
  });
}

test('Actual metadata editor scope loss keeps the original Claim marker and receives GET 404 without another writer', async t => {
  const f = await claimUpdateFixture(t);
  const adjuster = f.h.actors['adjuster-a'];
  await admin.query(
    "UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read','claims.write'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",
    [f.h.agency],
  );
  await admin.query('UPDATE clients SET created_by=$2 WHERE id=$1', [f.clientId, f.h.actors['admin-a'].id]);
  await admin.query('UPDATE claims SET created_by=$2,assignee_membership_id=$3 WHERE id=$1', [f.claimId, f.h.actors['admin-a'].id, adjuster.membershipId]);
  f.h.setActor(adjuster);

  const e = await editor(f, { role: 'adjuster' });
  await e.send();
  assert.equal(e.wire.filter(event => event.writer).length, 1);
  const retained = retainedMarker(e);
  await admin.query('UPDATE claims SET assignee_membership_id=$2 WHERE id=$1', [f.claimId, f.h.actors['assistant-a'].membershipId]);
  e.reload();

  await assert.rejects(() => e.reopen(f.claimId), error => error.status === 404);
  assert.equal(e.wire.at(-1).method, 'GET');
  assert.equal(e.wire.at(-1).path, `/v1/claims/${f.claimId}/summary`);
  assert.equal(e.wire.at(-1).status, 404);

  const updateSdk = e.raw.claimUpdates();
  await assert.rejects(
    () => updateSdk.readIntent(f.claimId, { clientId: f.clientId, version: 1 }, retained.marker.key),
    error => error.status === 404,
  );
  const deniedIntent = e.wire.at(-1);
  assert.equal(deniedIntent.method, 'GET');
  assert.equal(deniedIntent.status, 404);
  assert.ok(deniedIntent.path.startsWith(`/v1/claims/${f.claimId}/update-write-intent?`));
  assert.deepEqual([...e.data.entries()], [[retained.slot, retained.raw]], 'the opaque marker stays in its original Claim scope');
  assert.equal(e.wire.filter(event => event.writer).length, 1, 'permission loss causes no second write');
  assert.equal((await f.facts()).intents[0].state, 'committed');
});

test('Actual metadata editor fences a held original PATCH; a reloaded instance can cancel before its late response', async t => {
  const f = await claimUpdateFixture(t);
  const e = await editor(f, { hold: true });
  const original = e.send();
  await e.ready;
  assert.ok(e.entry.updateFlow.pending());
  const retained = retainedMarker(e);

  const priorStorage = e.storage;
  e.reload();
  assert.notEqual(e.storage, priorStorage, 'the reload has a new volatile lease registry facade');
  const beforeUnscopedCheck = [...e.wire];
  assert.equal(await e.entry.updateFlow.resolve(e.client, e.client.claimUpdates()), false);
  assert.deepEqual(e.wire, beforeUnscopedCheck, 'reload without an open Claim cannot resolve the original key');
  assert.deepEqual([...e.data.entries()], [[retained.slot, retained.raw]]);

  await e.reopen(f.otherClaimId);
  const beforeOtherClaimCheck = [...e.wire];
  assert.equal(await e.entry.updateFlow.resolve(e.client, e.client.claimUpdates()), false);
  assert.deepEqual(e.wire, beforeOtherClaimCheck, 'a different Claim cannot adopt the pending key');
  assert.deepEqual([...e.data.entries()], [[retained.slot, retained.raw]]);

  await e.reopen(f.claimId);
  assert.equal(e.entry.claimId, f.claimId);
  assert.equal(e.entry.updateFlow.pending(), true, JSON.stringify(e.entry.updateFlow.journal.read()));
  const currentDetail = e.h.ctx.staffClaimsDetail;
  assert.equal(currentDetail.version, 1, 'the held PATCH has not reached the server');
  assert.equal(await e.entry.updateFlow.resolve(e.client, e.client.claimUpdates()), false);
  assert.equal(e.entry.updateFlow.state.outcome, 'unknown');
  assert.equal(e.wire.filter(event => event.method === 'GET' && event.path.startsWith(`/v1/claims/${f.claimId}/update-write-intent?`)).at(-1).status, 200);
  assert.equal(await e.entry.updateFlow.resolve(e.client, e.client.claimUpdates(), true), true);

  e.release();
  await original;
  assert.equal(e.wire.find(event => event.writer).status, 409);
  assert.equal(e.h.ctx.staffClaimsDetail, currentDetail, 'the late rejected response does not replace the reopened detail');
  assert.equal(currentDetail.version, 1);
  assert.equal((await f.current()).body.version, 1);
  assert.equal((await f.facts()).intents[0].state, 'cancelled');
  assert.equal(e.data.size, 0);
  assert.equal(e.wire.filter(event => event.writer).length, 1, 'the late PATCH is the only writer and cannot pass the cancellation fence');
});
