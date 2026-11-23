import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPortalGmailRefreshTokenRetirementRepository,
  createPortalGmailRefreshTokenVersionReconciler,
  PortalGmailRefreshTokenReconciliationError,
} from './portal-provider-gmail-refresh-token-version-reconciler.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const reference = `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`;
const now = Date.parse('2026-11-07T12:00:00.000Z');
const oldDate = '2026-11-05T12:00:00.000Z';

function version(versionId, createdAt = oldDate, overrides = {}) {
  return { agencyId, reference, versionId, createdAt, immutable: true, ...overrides };
}

test('reconciler tombstones only DB-confirmed stale versions before deleting the exact immutable version', async () => {
  const calls = [];
  const reconciler = createPortalGmailRefreshTokenVersionReconciler({
    agencyId,
    clock: () => now,
    secretStore: {
      async listImmutableVersions(input) {
        calls.push(['list', input]);
        return [version('still-current'), version('orphan-v7')];
      },
      async deleteImmutableVersion(input) {
        calls.push(['delete', input]);
        return { agencyId, reference, versionId: input.versionId, deleted: true };
      },
    },
    repository: {
      async retireUnreferencedVersion(input) {
        calls.push(['retire', input]);
        const retired = input.versionId === 'orphan-v7';
        return { agencyId, reference, versionId: input.versionId, retired, retiredAt: retired ? new Date(now).toISOString() : null };
      },
    },
  });
  assert.deepEqual(await reconciler.reconcile({ limit: 2 }), { examined: 2, retained: 1, retired: 1, deleted: 1 });
  assert.deepEqual(calls.map(([kind]) => kind), ['list', 'retire', 'retire', 'delete']);
  assert.equal(calls[0][1].agencyId, agencyId);
  assert.equal(calls[0][1].reference, reference);
  assert.deepEqual(Object.keys(calls[0][1]).sort(), ['agencyId', 'limit', 'provider', 'purpose', 'reference', 'signal'].sort());
  assert.deepEqual(calls.at(-1)[1], {
    agencyId, provider: 'gmail', purpose: 'portal-gmail-oauth-refresh-token', reference, versionId: 'orphan-v7', signal: undefined,
  });
});

test('reconciler refuses young, mutable, duplicate, cross-tenant and oversized inventory before deletion', async (t) => {
  for (const [name, candidates] of [
    ['mutable version', [version('mutable', oldDate, { immutable: false })]],
    ['cross-tenant version', [version('cross-tenant', oldDate, { agencyId: '22222222-2222-4222-8222-222222222222' })]],
    ['duplicate version', [version('duplicate'), version('duplicate')]],
  ]) {
    await t.test(name, async () => {
      let retirements = 0;
      let deletions = 0;
      const reconciler = createPortalGmailRefreshTokenVersionReconciler({
        agencyId, clock: () => now,
        secretStore: {
          async listImmutableVersions() { return candidates; },
          async deleteImmutableVersion() { deletions += 1; return {}; },
        },
        repository: { async retireUnreferencedVersion() { retirements += 1; return {}; } },
      });
      await assert.rejects(reconciler.reconcile(), PortalGmailRefreshTokenReconciliationError);
      assert.equal(retirements, name === 'duplicate version' ? 1 : 0);
      assert.equal(deletions, 0);
    });
  }
  let youngRetirements = 0;
  const youngReconciler = createPortalGmailRefreshTokenVersionReconciler({
    agencyId, clock: () => now,
    secretStore: {
      async listImmutableVersions() { return [version('young', '2026-11-07T11:59:59.000Z')]; },
      async deleteImmutableVersion() { assert.fail('young versions are never deleted'); },
    },
    repository: { async retireUnreferencedVersion() { youngRetirements += 1; return {}; } },
  });
  assert.deepEqual(await youngReconciler.reconcile(), { examined: 1, retained: 1, retired: 0, deleted: 0 });
  assert.equal(youngRetirements, 0);
  const reconciler = createPortalGmailRefreshTokenVersionReconciler({
    agencyId, clock: () => now,
    secretStore: {
      async listImmutableVersions() { return Array.from({ length: 101 }, (_, i) => version(`v${i}`)); },
      async deleteImmutableVersion() { return {}; },
    },
    repository: { async retireUnreferencedVersion() { return {}; } },
  });
  await assert.rejects(reconciler.reconcile({ limit: 100 }), PortalGmailRefreshTokenReconciliationError);
});

test('tombstone persists when external deletion is ambiguous; rerun can retry the exact version', async () => {
  let attempts = 0;
  const reconciler = createPortalGmailRefreshTokenVersionReconciler({
    agencyId, clock: () => now,
    secretStore: {
      async listImmutableVersions() { return [version('orphan-retry')]; },
      async deleteImmutableVersion(input) {
        attempts += 1;
        if (attempts === 1) throw new Error('provider detail');
        return { agencyId, reference, versionId: input.versionId, deleted: true };
      },
    },
    repository: { async retireUnreferencedVersion(input) {
      return { agencyId, reference, versionId: input.versionId, retired: true, retiredAt: new Date(now).toISOString() };
    } },
  });
  await assert.rejects(reconciler.reconcile(), PortalGmailRefreshTokenReconciliationError);
  assert.deepEqual(await reconciler.reconcile(), { examined: 1, retained: 0, retired: 1, deleted: 1 });
  assert.equal(attempts, 2);
});

test('retirement repository calls only the fixed worker SQL function and returns minimized evidence', async () => {
  const calls = [];
  const pool = { async connect() { return {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT * FROM public.app_retire_portal_gmail_refresh_token_version')) return { rows: [{
        agency_id: agencyId, secret_reference: reference, secret_version_id: 'orphan-v7', retired: true,
        retired_at: new Date(now),
      }] };
      return { rows: [] };
    },
    release(discard = false) { calls.push({ sql: discard ? 'DESTROY' : 'RELEASE' }); },
  }; } };
  const repository = createPortalGmailRefreshTokenRetirementRepository({ pool });
  assert.deepEqual(await repository.retireUnreferencedVersion({ agencyId, reference, versionId: 'orphan-v7', createdAt: oldDate }), {
    agencyId, reference, versionId: 'orphan-v7', retired: true, retiredAt: new Date(now).toISOString(),
  });
  assert.equal(calls[1].sql, 'SET LOCAL ROLE ocs_portal_delivery_worker');
  assert.deepEqual(calls[2].values, [agencyId, '00000000-0000-4000-8000-000000000021']);
  assert.match(calls[3].sql, /^SELECT \* FROM public\.app_retire_portal_gmail_refresh_token_version\(\$1,\$2,\$3,\$4\)$/);
  assert.deepEqual(calls[3].values, [agencyId, reference, 'orphan-v7', new Date(oldDate).toISOString()]);
  assert.equal(calls.at(-2).sql, 'COMMIT');
  assert.equal(calls.at(-1).sql, 'RELEASE');
});

test('retirement repository fails closed when the exact tenant/reference or stale-age contract is invalid', async () => {
  let connections = 0;
  const repository = createPortalGmailRefreshTokenRetirementRepository({ pool: { async connect() { connections += 1; throw new Error(); } } });
  await assert.rejects(repository.retireUnreferencedVersion({ agencyId, reference: 'other-tenant/ref', versionId: 'v1', createdAt: oldDate }), PortalGmailRefreshTokenReconciliationError);
  await assert.rejects(repository.retireUnreferencedVersion({ agencyId, reference, versionId: 'v1', createdAt: new Date(Date.now()).toISOString() }), PortalGmailRefreshTokenReconciliationError);
  assert.equal(connections, 0);
});
