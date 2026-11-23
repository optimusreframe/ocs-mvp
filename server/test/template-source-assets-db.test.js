import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm, readdir, stat, readFile, appendFile, utimes } from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import { fixture, pool, admin } from './staff-shared-view-api-fixture.js';
import { syntheticPdfForm } from './pdf-template-form-fixture.js';
import { createTemplateSourceAssetRepository } from '../documents/template-source-assets.js';
import { createLocalPrivateStorageAdapter } from '../documents/private-storage.js';
import { reconcilePrivateStorage } from '../documents/storage-reconcile.js';

const code = value => error => error.code === value;
async function setup(t, { role = 'admin-a' } = {}) {
  const h = await fixture(t, { seedViews: false }), actor = h.actors[role], draftId = randomUUID();
  if (role !== 'admin-a') await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['documents.read','documents.write','documents.templates.manage'],version=version+1 WHERE agency_id=$1 AND role=$2", [h.agency, actor.role]);
  await admin.query("INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by) VALUES($1,$2,'T2116 Synthetic source','estimate','Synthetic {{claim.number}}',$3,$3)", [draftId,h.agency,actor.id]);
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-template-source-assets-'));t.after(() => rm(root, { recursive: true, force: true }));
  const storage = createLocalPrivateStorageAdapter({ root }), calls = { writes: 0, reads: 0, removes: 0 }, observed = { ...storage,
    async write(input) { calls.writes++; return storage.write(input); },
    async read(input) { calls.reads++; return storage.read(input); },
    async remove(input) { calls.removes++; return storage.remove(input); },
  };
  let fault = null;
  const controlledPool = { async connect() { const db = await pool.connect();return { async query(...args) { let result;try{result = await db.query(...args)}catch(error){console.error('SYNTHETIC_PG_DIAGNOSTIC',JSON.stringify({code:error.code,constraint:error.constraint,permissionObject:error.message?.match(/^permission denied for (?:table|function) ([a-z0-9_]+)/)?.[1]}));throw error}if (fault && (fault === 'insert' && args[0].startsWith('INSERT INTO document_template_source_assets') || fault === 'commit' && args[0] === 'COMMIT')) { fault = null;throw Error('Synthetic injected acknowledgement failure'); } return result; },release: value => db.release(value) }; } };
  const repository = createTemplateSourceAssetRepository({ pool: controlledPool, privateStorageAdapter: observed }), { bytes } = await syntheticPdfForm();
  const input = { draftId, templateVersion: 1, key: randomUUID(), bytes };
  const rows = async () => (await admin.query('SELECT * FROM document_template_source_assets WHERE agency_id=$1 ORDER BY source_version', [h.agency])).rows;
  const audit = async () => (await admin.query("SELECT changes FROM audit_events WHERE agency_id=$1 AND event_type='agency.document_template_source.quarantined'", [h.agency])).rows;
  const files = async () => (await readdir(root, { recursive: true })).filter(n => n.endsWith('.quarantine'));
  const lookup = () => repository.lookupCreation(actor, { draftId, templateVersion: 1, key: input.key, sha256: createHash('sha256').update(input.bytes).digest('hex'), byteSize: input.bytes.length });
  return { h,actor,draftId,root,storage,observed,calls,repository,input,rows,audit,files,lookup,setFault: value => { fault = value; } };
}

test('private source intake persists immutable pending identity, private bytes and empty audit without rendering authority', async t => {
  const f = await setup(t), result = await f.repository.register(f.actor, f.input), row = (await f.rows())[0];
  assert.deepEqual(Object.keys(result).sort(),['id','draftId','templateVersion','version','sha256','byteSize','mediaType','rendererProfile','status','scanStatus','createdAt'].sort());
  for(const table of ['claims','documents'])assert.equal(Number((await admin.query('SELECT count(*) n FROM '+table+' WHERE agency_id=$1',[f.h.agency])).rows[0].n),0);
  assert.equal(result.status, 'quarantined');assert.equal(result.scanStatus, 'pending');assert.equal(result.version, 1);assert.equal(result.rendererProfile, 'acroform-text-v1');assert.equal(result.storageKey, undefined);
  assert.equal(row.creation_key_hash, createHash('sha256').update(f.input.key).digest('hex'));assert.equal(row.template_draft_id, f.draftId);
  const file = path.join(f.root, row.storage_key);assert.equal((await stat(file)).mode & 0o777, 0o600);assert.deepEqual(new Uint8Array(await readFile(file)), f.input.bytes);
  assert.deepEqual(await f.audit(), [{ changes: {} }]);const reads = f.calls.reads;
  await assert.rejects(f.repository.readInventory(f.actor,{draftId:result.draftId,templateVersion:result.templateVersion,assetId:result.id,sourceTemplateVersion:result.templateVersion,sourceVersion:result.version,sha256:result.sha256,rendererProfile:result.rendererProfile,inspectorVersion:'acroform-inspector-v1'}), code('SOURCE_ASSET_NOT_CLEAN'));assert.equal(f.calls.reads, reads);
  assert.equal((await f.lookup()).state, 'committed');assert.equal(f.calls.writes, 1);
});

test('concurrent exact nonce replays create one file, source version and audit', async t => {
  const f = await setup(t), outcomes = await Promise.allSettled(Array.from({ length: 8 }, () => f.repository.register(f.actor, f.input)));
  assert.equal(outcomes.filter(r => r.status === 'rejected').length, 0, 'all concurrent transactions must settle before fixture cleanup');
  const results = outcomes.map(r => r.value);
  assert.equal(new Set(results.map(r => r.id)).size, 1);assert.equal((await f.rows()).length, 1);assert.equal((await f.audit()).length, 1);assert.equal((await f.files()).length, 1);assert.equal(f.calls.writes, 1);
  await assert.rejects(f.repository.register(f.actor, { ...f.input, bytes: Buffer.concat([f.input.bytes, Buffer.from('\nsynthetic changed')]) }), code('SOURCE_ASSET_CONFLICT'));
  assert.equal(f.calls.writes, 1);
});

test('lost COMMIT acknowledgement preserves spent nonce and file; precommit failure rolls both record and audit back', async t => {
  const f = await setup(t);f.setFault('insert');await assert.rejects(f.repository.register(f.actor, f.input), code('SOURCE_ASSET_FAILED'));assert.equal((await f.rows()).length, 0);assert.equal((await f.audit()).length, 0);assert.equal((await f.files()).length, 0);
  f.setFault('commit');await assert.rejects(f.repository.register(f.actor, f.input), code('SOURCE_ASSET_COMMIT_UNCERTAIN'));assert.equal((await f.rows()).length, 1);assert.equal((await f.files()).length, 1);assert.equal((await f.audit()).length, 1);
  const outcome = await f.lookup();assert.equal(outcome.state, 'committed');const writes = f.calls.writes;assert.equal((await f.repository.register(f.actor, f.input)).id, outcome.asset.id);assert.equal(f.calls.writes, writes);
});

test('current independent capabilities and membership revoke both intake and exact replay', async t => {
  for (const missing of ['documents.read','documents.write','documents.templates.manage']) {
    const f = await setup(t, { role: 'adjuster-a' });await f.repository.register(f.actor, f.input);
    await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2', [f.h.agency,f.actor.role,['documents.read','documents.write','documents.templates.manage'].filter(c => c !== missing)]);
    await assert.rejects(f.repository.register({ ...f.actor, capabilities: ['documents.read','documents.write','documents.templates.manage'] }, f.input), code('SOURCE_ASSET_DENIED'));
    await assert.rejects(f.lookup(), code('SOURCE_ASSET_DENIED'));assert.equal(f.calls.writes, 1);assert.equal((await f.rows()).length, 1);
  }
  const f = await setup(t);await admin.query("UPDATE memberships SET status='suspended' WHERE id=$1", [f.actor.membershipId]);
  await assert.rejects(f.repository.register(f.actor, f.input), code('SOURCE_ASSET_DENIED'));assert.equal(f.calls.writes, 0);
});

test('inactive principal and forged role cannot adopt a trusted actor or bypass authority', async t => {
  const f = await setup(t, { role: 'adjuster-a' });
  await assert.rejects(f.repository.register({ ...f.actor, role: 'agency_admin' }, f.input), code('SOURCE_ASSET_DENIED'));
  await admin.query("UPDATE auth_principals SET status='revoked' WHERE id=$1", [f.actor.id]);
  await assert.rejects(f.repository.register(f.actor, f.input), code('SOURCE_ASSET_DENIED'));assert.equal(f.calls.writes, 0);
});

test('stale, archived and foreign parents fail before storage, while source versions serialize per draft', async t => {
  const f = await setup(t), first = await f.repository.register(f.actor, f.input), second = await f.repository.register(f.actor, { ...f.input, key: randomUUID() });
  assert.equal(first.version, 1);assert.equal(second.version, 2);assert.notEqual(first.id, second.id);
  await admin.query('UPDATE agency_document_template_drafts SET version=2 WHERE agency_id=$1 AND id=$2', [f.h.agency,f.draftId]);
  await assert.rejects(f.repository.register(f.actor, { ...f.input, key: randomUUID() }), code('SOURCE_ASSET_STALE'));
  assert.equal((await f.repository.register(f.actor, f.input)).id, first.id);
  const third = await f.repository.register(f.actor, { ...f.input, templateVersion: 2, key: randomUUID() });assert.equal(third.version, 3);assert.equal(third.templateVersion, 2);
  await admin.query("UPDATE agency_document_template_drafts SET status='archived',version=3 WHERE agency_id=$1 AND id=$2", [f.h.agency,f.draftId]);
  await assert.rejects(f.repository.register(f.actor, { ...f.input, templateVersion: 3, key: randomUUID() }), code('SOURCE_ASSET_STALE'));
  const other = await setup(t);await assert.rejects(other.repository.register(other.actor, { ...other.input, draftId: f.draftId }), code('SOURCE_ASSET_NOT_FOUND'));assert.equal(other.calls.writes, 0);assert.equal(f.calls.writes, 3);
});

test('forced RLS, append-only grants and guards preserve spent identity and cannot certify clean', async t => {
  const f = await setup(t);const result = await f.repository.register(f.actor, f.input), db = await pool.connect();
  try {
    await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [f.h.agency,f.actor.id]);assert.equal((await db.query('SELECT * FROM document_template_source_assets')).rowCount, 1);
    await db.query("SELECT set_config('ocs.agency_id',$1,true)", [randomUUID()]);assert.equal((await db.query('SELECT * FROM document_template_source_assets')).rowCount, 0);await db.query('ROLLBACK');
    for (const statement of ['UPDATE document_template_source_assets SET scan_status=\'clean\'', 'DELETE FROM document_template_source_assets', 'TRUNCATE document_template_source_assets']) await assert.rejects(db.query(statement), e => e.code === '42501');
  } finally { db.release(); }
  await assert.rejects(admin.query("UPDATE document_template_source_assets SET scan_status='clean' WHERE agency_id=$1 AND id=$2", [f.h.agency,result.id]), e => e.code === '23514');
  assert.equal((await f.rows())[0].scan_status, 'pending');assert.deepEqual(await f.audit(), [{ changes: {} }]);
});

test('missing or tampered private source remains spent and is never regenerated on replay', async t => {
  for (const mode of ['tamper','missing']) {
    const f = await setup(t);await f.repository.register(f.actor, f.input);const row = (await f.rows())[0], file = path.join(f.root,row.storage_key);
    if (mode === 'tamper') await appendFile(file,'synthetic tamper');else await rm(file);
    assert.deepEqual(await f.lookup(), { state: 'committed_unavailable', asset: null });
    await assert.rejects(f.repository.register(f.actor, f.input), code('SOURCE_ASSET_UNAVAILABLE'));assert.equal(f.calls.writes, 1);assert.equal((await f.rows()).length, 1);assert.equal((await f.audit()).length, 1);
  }
});

test('template source namespace is excluded from generic orphan reconciliation even after grace expiry', async t => {
  const f = await setup(t);await f.repository.register(f.actor, f.input);const row = (await f.rows())[0], file = path.join(f.root,row.storage_key), old = new Date(Date.now() - 3 * 86400000);await utimes(file,old,old);
  const plan = await reconcilePrivateStorage({ root: f.root, referencedKeys: [], now: Date.now(), apply: false });
  assert.equal(plan.candidates.length, 0);assert.equal((await stat(file)).isFile(), true);assert.equal((await f.lookup()).state, 'committed');
});

test('creation lookup is read-only for an unknown nonce and actor-separated for an existing one', async t => {
  const f = await setup(t, { role: 'adjuster-a' });assert.deepEqual(await f.lookup(), { state: 'unknown', asset: null });assert.equal((await f.rows()).length, 0);assert.equal(f.calls.writes, 0);
  const first = await f.repository.register(f.actor, f.input);const adminActor = f.h.actors['admin-a'];const other = await f.repository.register(adminActor, f.input);assert.notEqual(other.id,first.id);assert.equal(other.version, 2);assert.equal((await f.rows()).length, 2);
});

test('capability changes wait for source intake and subsequent recovery reauthorizes the new policy', async t => {
  const f = await setup(t, { role: 'adjuster-a' });let entered, release;
  const ready = new Promise(resolve => { entered = resolve; }), wait = new Promise(resolve => { release = resolve; }), write = f.observed.write;
  f.observed.write = async input => { await write(input);entered();await wait; };
  const creation = f.repository.register(f.actor, f.input);await ready;
  const revocation = admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY[]::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'", [f.h.agency]);
  let blocked = false;
  try {
    for (let n = 0; n < 200 && !blocked; n++) {
      blocked = Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'UPDATE agency_role_capabilities SET capabilities=ARRAY[]%'")).rows[0].n) > 0;
      if (!blocked) await new Promise(resolve => setTimeout(resolve,10));
    }
    assert(blocked, 'real capability UPDATE must wait on the intake authorization lock');
  } finally { release(); }
  const result = await creation;await revocation;assert.equal(result.scanStatus, 'pending');assert.equal((await f.rows()).length, 1);
  await assert.rejects(f.lookup(), code('SOURCE_ASSET_DENIED'));assert.equal(f.calls.writes, 1);
});

test('uppercase authenticated UUIDs use canonical private scope and the same spent nonce', async t => {
  const f = await setup(t), upper = { ...f.actor, id: f.actor.id.toUpperCase(), agencyId: f.actor.agencyId.toUpperCase(), membershipId: f.actor.membershipId.toUpperCase() };
  const result = await f.repository.register(upper, f.input);assert.equal((await f.repository.register(f.actor, f.input)).id, result.id);assert.equal(f.calls.writes, 1);
  assert((await f.rows())[0].storage_key.startsWith(f.h.agency+'/template-sources/'));
});
