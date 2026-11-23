import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { fixture, admin } from './staff-shared-view-api-fixture.js';
import { encryptProviderCursor } from '../imports/provider-cursor-envelope.js';

const sources = ['ClaimWizard', 'Airtable', 'Google Sheets'];
const endpoint = (source, cursor) => `/v1/import-center/provider-sync-proposals?source=${encodeURIComponent(source)}&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;

test('Provider review HTTP returns empty uninitialized scopes, preserves authorization and cursor binding, and rejects inconsistent metadata', async t => {
  const own = await fixture(t, { seedViews: false });
  const other = await fixture(t, { seedViews: false });
  const wire = [];
  const origins = new Map();
  for (const env of [own, other]) {
    env.setActor(env.actors['admin-a']);
    origins.set(env, await env.app.listen({ host: '127.0.0.1', port: 0 }));
  }
  const get = async (env, source, cursor) => {
    const response = await fetch(new URL(endpoint(source, cursor), origins.get(env)));
    wire.push({ method: 'GET', status: response.status });
    return { response, body: await response.json() };
  };
  const counts = async () => {
    const out = {};
    for (const table of ['provider_import_source_status', 'provider_import_sync_checkpoints', 'provider_import_review_proposals']) {
      out[table] = (await admin.query(`SELECT count(*)::int n FROM ${table} WHERE agency_id=ANY($1::uuid[])`, [[own.agency, other.agency]])).rows[0].n;
    }
    return out;
  };
  const before = await counts();
  assert.deepEqual(Object.values(before), [0, 0, 0]);
  for (const env of [own, other]) for (const source of sources) {
    const { response, body } = await get(env, source);
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(body, { items: [], nextCursor: null });
  }
  assert.deepEqual(await counts(), before, 'GET must not initialize source metadata');
  for (const who of ['adjuster-a', 'accounting-a']) {
    own.setActor(own.actors[who]);
    assert.equal((await get(own, sources[0])).response.status, 403);
  }
  own.setActor(own.actors['admin-a']);
  assert.equal((await get(own, sources[0], 'bad-cursor')).response.status, 400);

  const source = sources[0];
  const keyRing = { activeKeyId: 'synthetic-review-empty', keys: new Map([['synthetic-review-empty', randomBytes(32)]]) };
  const envelope = encryptProviderCursor('synthetic-private-cursor', { agencyId: own.agency, source, keyRing });
  await admin.query(`INSERT INTO provider_import_sync_checkpoints(agency_id,source,status,cursor_key_id,cursor_envelope,cursor_expires_at,version)
    VALUES($1,$2,'ready',$3,$4,now()+interval '1 hour',1)`, [own.agency, source, keyRing.activeKeyId, envelope]);
  for (let i = 0; i < 2; i++) await admin.query(`INSERT INTO provider_import_review_proposals
    (agency_id,source,page_key,checkpoint_version,worker_runtime_id,items,item_count,payload_hash)
    VALUES($1,$2,$3,1,$4,$5::jsonb,1,$6)`, [own.agency, source, randomBytes(32).toString('hex'), randomUUID(), JSON.stringify([{ sourceRecordId: `synthetic-empty-${i}` }]), randomBytes(32)]);
  assert.equal((await get(own, source)).response.status, 500, 'stored proposals cannot be hidden by missing metadata');
  assert.deepEqual((await get(other, source)).body, { items: [], nextCursor: null }, 'foreign proposal presence is invisible');
  await admin.query(`INSERT INTO provider_import_source_status(agency_id,source,status,checkpoint_version,snapshot_generation)
    VALUES($1,$2,'ready',1,1)`, [own.agency, source]);
  const populated = await get(own, source);
  assert.equal(populated.response.status, 200);
  assert.equal(populated.body.items.length, 1);
  const cursor = populated.body.nextCursor;
  assert.equal(typeof cursor, 'string');
  assert.equal((await get(other, source, cursor)).response.status, 400, 'cursor cannot cross agency');
  assert.equal((await get(own, sources[1], cursor)).response.status, 400, 'cursor cannot cross source');
  await admin.query('DELETE FROM provider_import_review_proposals WHERE agency_id=$1 AND source=$2 AND id<>$3', [own.agency, source, populated.body.items[0].id]);
  await admin.query('DELETE FROM provider_import_source_status WHERE agency_id=$1 AND source=$2', [own.agency, source]);
  assert.equal((await get(own, source, cursor)).response.status, 500, 'existence is checked outside the cursor page');
  await admin.query('DELETE FROM provider_import_review_proposals WHERE agency_id=$1 AND source=$2', [own.agency, source]);
  assert.deepEqual((await get(own, source, cursor)).body, { items: [], nextCursor: null }, 'a valid cursor over a truly empty source does not fabricate a page');
  await admin.query('DELETE FROM provider_import_sync_checkpoints WHERE agency_id=$1 AND source=$2', [own.agency, source]);
  envelope.fill(0);
  keyRing.keys.get(keyRing.activeKeyId).fill(0);
  assert.deepEqual(await counts(), before);
  assert.ok(wire.every(r => r.method === 'GET'));
  console.log('PASS H actual HTTP/PG: three sources/two agencies, empty GET creates no metadata, permissions and bound cursor preserved, missing metadata with stored proposals fails closed even beyond cursor. Synthetic fixture writes precede checks; not native/OIDC/staging/production.');
});
