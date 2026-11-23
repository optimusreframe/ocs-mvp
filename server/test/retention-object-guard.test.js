import assert from 'node:assert/strict';
import test from 'node:test';
import { createPostgresRetentionObjectGuard } from '../db/retention-object-guard.js';

function databaseFixture({ allowed = true } = {}) {
  const calls = [];
  const statements=[];
  const client = {
    async query(sql,values=[]) {
      calls.push(sql);
      statements.push({sql,values});
      if (sql.includes('retention_unheld')||sql.includes('app_storage_reference_removal_allowed')) return { rows: [{ allowed }] };
      return { rows: [] };
    },
    release() { calls.push('RELEASE'); },
  };
  return { calls, statements, database: { async connect() { calls.push('CONNECT'); return client; } } };
}

test('global retention guard holds its transaction lock through object deletion', async () => {
  const { calls, database } = databaseFixture();
  const guard = createPostgresRetentionObjectGuard({ database });
  const result = await guard.runIfUnheld(async () => {
    calls.push('DELETE_OBJECT');
    return { deleted: true };
  });
  assert.deepEqual(result, { status: 'allowed', value: { deleted: true } });
  assert.deepEqual(calls, [
    'CONNECT', 'BEGIN', 'SET LOCAL ROLE ocs_backup_retention_guard', 'SELECT app_lock_global_backup_retention()',
    'SELECT app_global_backup_retention_unheld() AS allowed', 'DELETE_OBJECT', 'COMMIT', 'RELEASE',
  ]);
});

test('global backup retention skips object deletion while any tenant hold is active', async () => {
  const { calls, database } = databaseFixture({ allowed: false });
  const guard = createPostgresRetentionObjectGuard({ database });
  let deleted = false;
  assert.deepEqual(await guard.runIfUnheld(async () => { deleted = true; }), { status: 'held' });
  assert.equal(deleted, false);
  assert.equal(calls.includes('COMMIT'), true);
  assert.equal(calls.includes('ROLLBACK'), false);
  assert.equal(calls.includes('RELEASE'), true);
});

test('global retention guard rolls back and releases the lock when object deletion fails', async () => {
  const { calls, database } = databaseFixture();
  const guard = createPostgresRetentionObjectGuard({ database });
  await assert.rejects(() => guard.runIfUnheld(async () => { throw new Error('synthetic storage timeout'); }), /synthetic storage timeout/);
  assert.equal(calls.includes('ROLLBACK'), true);
  assert.equal(calls.at(-1), 'RELEASE');
});

test('retention guard discards a pooled connection when rollback cannot be confirmed', async () => {
  const calls = [];
  const database = { async connect() { return {
    async query(sql) {
      calls.push(sql);
      if (sql.includes('retention_unheld')||sql.includes('app_storage_reference_removal_allowed')) return { rows: [{ allowed: true }] };
      if (sql === 'ROLLBACK') throw new Error('synthetic connection state is uncertain');
      return { rows: [] };
    },
    release(destroy = false) { calls.push(destroy ? 'DESTROY' : 'RELEASE'); },
  }; } };
  const guard = createPostgresRetentionObjectGuard({ database });

  await assert.rejects(() => guard.runIfUnheld(async () => { throw new Error('synthetic object cleanup failure'); }), /synthetic object cleanup failure/);

  assert.equal(calls.includes('ROLLBACK'), true);
  assert.equal(calls.at(-1), 'DESTROY', 'a session with an unconfirmed rollback must not return to the pool');
});

test('storage retention guard checks only the exact tenant and storage class under its class lock', async () => {
  const { calls, statements, database } = databaseFixture();
  const guard = createPostgresRetentionObjectGuard({ database });
  const agencyId='11111111-1111-4111-8111-111111111111';
  const result=await guard.runIfScopeUnheld({agencyId,dataClass:'document_blob'},async()=>{calls.push('DELETE_OBJECT');return true;});
  assert.deepEqual(result,{status:'allowed',value:true});
  assert.deepEqual(statements.find(item=>item.sql.includes('app_lock_storage_scope_retention'))?.values,[agencyId,'document_blob']);
  assert.deepEqual(statements.find(item=>item.sql.includes('app_storage_scope_retention_unheld'))?.values,[agencyId,'document_blob']);
  assert.ok(calls.indexOf('SELECT app_lock_storage_scope_retention($1::uuid,$2::text)')<calls.indexOf('SELECT app_storage_scope_retention_unheld($1::uuid,$2::text) AS allowed'));
  assert.ok(calls.indexOf('SELECT app_storage_scope_retention_unheld($1::uuid,$2::text) AS allowed')<calls.indexOf('DELETE_OBJECT'));
  assert.throws(()=>guard.runIfScopeUnheld({agencyId,dataClass:'client_record'},async()=>true),/invalid or unavailable/);
});

test('Object reconciliation uses the shared fresh-reference gate under a tenant transaction and rejects mixed physical classes',async()=>{const f=databaseFixture(),agencyId='11111111-1111-4111-8111-111111111111',storageKey=agencyId+'/d2030000-1111-4111-8111-111111111111/'+'a'.repeat(64)+'.quarantine',guard=createPostgresRetentionObjectGuard({database:f.database});let effects=0;assert.deepEqual(await guard.runIfScopeObjectUnreferenced({agencyId,dataClass:'document_blob',storageKey},async()=>{effects++;return true;}),{status:'allowed',value:true});assert.equal(effects,1);assert.ok(f.calls.some(q=>q.includes('app_storage_reference_removal_allowed')));assert.throws(()=>guard.runIfScopeObjectUnreferenced({agencyId,dataClass:'claim_export',storageKey},async()=>true));});
