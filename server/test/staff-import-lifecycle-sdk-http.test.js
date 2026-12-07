import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createStaffClaimsWorkspace } from '../../src/staff-claims-workspace.js';
import { createStaffImportLifecycleController } from '../../src/staff-import-lifecycle-controller.js';
import { importReadFixture } from './staff-import-center-api-fixture.js';
import { admin } from './staff-shared-view-api-fixture.js';

async function setup(t, options = {}) {
  const f = await importReadFixture(t, { recordCount: 0, draftCount: 1, ...options });
  // The principal context transport checks the final response URL against the Staff origin.
  const location = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL(f.origin) });
  t.after(() => {
    if (location) Object.defineProperty(globalThis, 'location', location);
    else delete globalThis.location;
  });

  function session(actor) {
    const entries = new Map();
    const storage = {
      getItem: key => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, value),
      removeItem: key => entries.delete(key),
    };
    const posts = [];
    const hooks = {};
    const agencyId = f.h.agency;
    const context = { mode: 'workspace-unavailable', selectedAgency: { agencyId, membershipId: actor.membershipId, role: actor.role } };
    const client = createStaffClaimsWorkspace({ agencyId, async fetchImpl(path, options) {
      const target = new URL(path, f.origin);
      assert.equal(target.origin, f.origin);
      const deliver = () => {
        // Each synthetic session uses its own principal for every sequential request.
        f.h.setActor(actor);
        return fetch(target, options);
      };
      if (options.method === 'POST') {
        posts.push({ path, options });
        if (hooks.post) return hooks.post(deliver);
      }
      return deliver();
    } });
    function controller() {
      const c = createStaffImportLifecycleController({ client, getContext: () => context, getStorage: () => storage });
      t.after(() => c.dispose());
      return c;
    }
    return { controller, posts, hooks };
  }
  return { ...f, session };
}

async function act(session, c, batch, kind, status, fields = {}) {
  const previous = session.posts.length;
  assert.equal(await c.inspect(batch), true);
  assert.ok(c.state.actions.includes(kind));
  assert.equal(await c.prepare(kind, fields), true);
  const { key } = c.state.prepared.command;
  assert.equal(session.posts.length, previous);
  assert.equal(await c.confirm(), true, c.state.error);
  assert.equal(session.posts.length, previous + 1);
  const { path, options } = session.posts.at(-1);
  const decision = kind === 'approve' || kind === 'reject';
  assert.equal(path, '/v1/import-center/batches/' + batch.id + '/' + (decision ? 'decision' : kind));
  assert.equal(options.headers['idempotency-key'], key);
  assert.equal(options.headers['if-match'], '"' + batch.version + '"');
  assert.deepEqual(JSON.parse(options.body), decision ? { decision: kind } : fields);
  const result = c.state.proof.current;
  assert.equal(c.state.proof.acknowledged, true);
  assert.equal(result.status, status);
  assert.equal(result.version, batch.version + 1);
  assert.equal(await c.finish(), true);
  assert.equal(c.state.marker, null);
  return result;
}

async function businessCounts(agency) {
  const { rows } = await admin.query(`
    SELECT (SELECT count(*)::int FROM claims WHERE agency_id=$1) claims,
           (SELECT count(*)::int FROM clients WHERE agency_id=$1) clients,
           (SELECT count(*)::int FROM import_source_records WHERE agency_id=$1) lineage
  `, [agency]);
  return rows[0];
}

test('Staff requester submits, independent reviewer applies, and requester reverses the imported claim', async t => {
  const f = await setup(t);
  const author = f.session(f.requester), reviewer = f.session(f.reviewer);
  const writer = author.controller(), decider = reviewer.controller();
  const draft = f.drafts[0].batch;
  assert.notEqual(f.requester.id, f.reviewer.id);
  assert.equal(await decider.inspect(draft), true);
  assert.deepEqual(decider.state.actions, []);
  const pending = await act(author, writer, draft, 'submit', 'pending');
  assert.equal(await writer.inspect(pending), true);
  assert.deepEqual(writer.state.actions, ['cancel']);
  const applied = await act(reviewer, decider, pending, 'approve', 'applied');
  assert.equal(applied.decidedBy, f.reviewer.id);
  assert.deepEqual(applied.items, []);
  assert.deepEqual(await businessCounts(f.h.agency), { claims: 1, clients: 1, lineage: 1 });
  assert.equal(await decider.inspect(applied), true);
  assert.deepEqual(decider.state.actions, []);
  const reason = 'Reverse the synthetic claim after local review.';
  await act(author, writer, applied, 'reverse', 'reversed', { reason });
  assert.deepEqual(await businessCounts(f.h.agency), { claims: 0, clients: 0, lineage: 1 });
  const batch = (await admin.query('SELECT status,version,created_by,decided_by,reversed_by,reversal_reason FROM import_batches WHERE agency_id=$1 AND id=$2', [f.h.agency, draft.id])).rows[0];
  assert.deepEqual(batch, { status: 'reversed', version: 4, created_by: f.requester.id, decided_by: f.reviewer.id, reversed_by: f.requester.id, reversal_reason: reason });
});

test('Requester cancels draft or pending batches and an independent reviewer rejects a pending batch', async t => {
  const f = await setup(t, { draftCount: 3 });
  const author = f.session(f.requester), reviewer = f.session(f.reviewer);
  const writer = author.controller(), decider = reviewer.controller();
  const [first, second, third] = f.drafts.map(row => row.batch);
  const cancelledDraft = await act(author, writer, first, 'cancel', 'cancelled');
  const pendingCancel = await act(author, writer, second, 'submit', 'pending');
  const cancelledPending = await act(author, writer, pendingCancel, 'cancel', 'cancelled');
  const pendingReject = await act(author, writer, third, 'submit', 'pending');
  const rejected = await act(reviewer, decider, pendingReject, 'reject', 'rejected');
  assert.equal(rejected.decidedBy, f.reviewer.id);
  for (const batch of [cancelledDraft, cancelledPending, rejected]) {
    assert.deepEqual(batch.items, []);
    assert.equal(await writer.inspect(batch), true);
    assert.deepEqual(writer.state.actions, []);
  }
  assert.deepEqual(await businessCounts(f.h.agency), { claims: 0, clients: 0, lineage: 0 });
});

test('A new claim dependency after reversal review blocks confirmation before the POST', async t => {
  const f = await setup(t, { recordCount: 1, draftCount: 0 });
  const session = f.session(f.requester), c = session.controller(), batch = f.applied.batch;
  assert.equal(await c.inspect(batch), true);
  assert.equal(await c.prepare('reverse', { reason: 'Review synthetic claim dependency.' }), true);
  assert.equal(c.state.prepared.eligibility.canReverse, true);
  const task = await admin.query(`
    INSERT INTO tasks(id,agency_id,claim_id,title,assignee_membership_id,priority,status,created_by)
    SELECT $1,agency_id,claim_id,'Synthetic dependent task',$2,'normal','open',$3
    FROM import_source_records WHERE agency_id=$4 AND batch_id=$5
  `, [randomUUID(), f.requester.membershipId, f.requester.id, f.h.agency, batch.id]);
  assert.equal(task.rowCount, 1);
  assert.equal(await c.confirm(), false);
  assert.equal(session.posts.length, 0);
  assert.equal(c.state.marker, null);
  assert.deepEqual(await businessCounts(f.h.agency), { claims: 1, clients: 1, lineage: 1 });
  const current = await f.get('batches/' + batch.id);
  assert.equal(current.body.status, 'applied');
  assert.equal(current.body.version, batch.version);
});

test('Losing administration between review and confirmation hides the draft and prevents submission', async t => {
  const f = await setup(t);
  const session = f.session(f.requester), c = session.controller(), batch = f.drafts[0].batch;
  assert.equal(await c.inspect(batch), true);
  assert.equal(await c.prepare('submit'), true);
  await admin.query("UPDATE memberships SET role='assistant',version=version+1 WHERE id=$1", [f.requester.membershipId]);
  f.requester.role = 'assistant';
  assert.equal(await c.confirm(), false);
  assert.equal(c.state.error, 'denied');
  assert.equal(c.state.batch, null);
  assert.equal(c.state.prepared, null);
  assert.equal(c.state.marker, null);
  assert.equal(session.posts.length, 0);
  const current = await f.get('batches/' + batch.id, f.reviewer);
  assert.equal(current.body.status, 'draft');
  assert.equal(current.body.version, batch.version);
});

test('Reload recovers a held submission by reading current state, and a later delivery cannot undo cancellation', async t => {
  const f = await setup(t);
  const session = f.session(f.requester), first = session.controller(), draft = f.drafts[0].batch;
  let release;
  session.hooks.post = deliver => {
    release = deliver;
    return new Response(null, { status: 503 });
  };
  assert.equal(await first.inspect(draft), true);
  assert.equal(await first.prepare('submit'), true);
  assert.equal(await first.confirm(), false);
  const marker = first.state.marker;
  assert.ok(marker);
  assert.equal(typeof release, 'function');
  first.dispose();

  const reload = session.controller();
  assert.equal(await reload.refresh(), true);
  assert.equal(reload.state.proof.current.version, draft.version);
  assert.equal(reload.state.proof.advanced, false);
  assert.equal(reload.state.canRetry, false);
  assert.equal(await reload.reviewRetry(), false);
  assert.equal(await reload.confirmRetry(), false);
  assert.equal(await reload.finish(), false);
  assert.deepEqual(reload.state.marker, marker);
  assert.equal(session.posts.length, 1);

  const other = f.session(f.requester);
  await act(other, other.controller(), draft, 'cancel', 'cancelled');
  const delayed = await release();
  assert.equal(delayed.status, 412);
  await delayed.arrayBuffer();
  assert.equal(await reload.refresh(), true);
  assert.equal(reload.state.proof.current.status, 'cancelled');
  assert.equal(reload.state.proof.current.version, draft.version + 1);
  assert.equal(reload.state.proof.advanced, true);
  assert.equal(reload.state.proof.acknowledged, false);
  assert.equal(await reload.finish(), true);
  assert.equal(reload.state.marker, null);
  assert.equal(session.posts.length, 1);
  const events = (await admin.query("SELECT event_type FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type IN ('import_batch.submitted','import_batch.cancelled')", [f.h.agency, draft.id])).rows;
  assert.deepEqual(events, [{ event_type: 'import_batch.cancelled' }]);
  assert.deepEqual(await businessCounts(f.h.agency), { claims: 0, clients: 0, lineage: 0 });
});

test('a request bound to a different Staff membership retires before a read or a batch action', async t => {
  const { h, requester, reviewer, drafts, origin } = await setup(t);
  const batch = drafts[0].batch;
  const url = origin + '/v1/import-center/batches/' + batch.id;
  h.setActor(requester);
  const headers = { 'x-ocs-expected-membership-id': reviewer.membershipId };
  const read = await fetch(url, { headers });
  assert.equal(read.status, 401);
  assert.equal(Object.hasOwn(await read.json(), 'items'), false);
  const write = await fetch(url + '/cancel', {
    method: 'POST',
    headers: { ...headers, 'idempotency-key': randomUUID(), 'if-match': '"1"', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(write.status, 401);
  const current = await fetch(url, { headers: { 'x-ocs-expected-membership-id': requester.membershipId } });
  assert.equal(current.status, 200);
  const result = await current.json();
  assert.equal(result.status, 'draft');
  assert.equal(result.version, 1);
});
