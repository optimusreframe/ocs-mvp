import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPortalGmailRefreshTokenRotationRepository,
  createPortalGmailRefreshTokenRotationStore,
  PortalGmailRefreshTokenRotationError,
} from './portal-provider-gmail-refresh-token-rotation-store.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const rotationId = '22222222-2222-4222-8222-222222222222';
const nextCredentialVersion = 'gmail-33333333-3333-4333-8333-333333333333';
const signal = new AbortController().signal;

function request(overrides = {}) {
  return {
    agencyId,
    provider: 'gmail',
    rotationId,
    expectedCredentialVersion: 'gmail-v1',
    nextCredentialVersion,
    priorSecretVersionId: 'refresh-v1',
    refreshToken: Buffer.from('synthetic-rotated-refresh-token'),
    signal,
    ...overrides,
  };
}

function validStage(input) {
  return {
    agencyId: input.agencyId,
    rotationId: input.rotationId,
    reference: input.reference,
    versionId: 'refresh-v2',
    persisted: true,
  };
}

function validCommit(input) {
  return {
    agencyId: input.agencyId,
    rotationId: input.rotationId,
    expectedCredentialVersion: input.expectedCredentialVersion,
    credentialVersion: input.nextCredentialVersion,
    secretVersionId: input.secretVersionId,
    persisted: true,
  };
}

test('rotation store stages one tenant-pinned immutable secret then commits exact DB CAS receipt', async () => {
  const calls = [];
  let stagedBytes;
  const store = createPortalGmailRefreshTokenRotationStore({
    agencyId,
    secretWriter: { async writeImmutableVersion(input) {
      calls.push(['stage', input]);
      assert.equal(input.provider, 'gmail');
      assert.equal(input.purpose, 'portal-gmail-oauth-refresh-token');
      assert.equal(input.reference, `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`);
      assert.equal(input.refreshToken, undefined);
      assert.equal(input.value.toString(), 'synthetic-rotated-refresh-token');
      stagedBytes = input.value;
      return validStage(input);
    } },
    repository: { async commitRefreshTokenRotation(input) {
      calls.push(['commit', input]);
      assert.equal(input.priorSecretVersionId, 'refresh-v1');
      assert.equal(input.secretVersionId, 'refresh-v2');
      return validCommit(input);
    } },
  });
  const result = await store.persistRefreshToken(request());
  assert.deepEqual(result, {
    agencyId, rotationId, expectedCredentialVersion: 'gmail-v1',
    credentialVersion: nextCredentialVersion, secretVersionId: 'refresh-v2', persisted: true,
  });
  assert.deepEqual(calls.map(([name]) => name), ['stage', 'commit']);
  assert.ok(stagedBytes.every((byte) => byte === 0));
});

test('rotation store fails closed and skips DB CAS when secret staging is not exact', async () => {
  let commits = 0;
  const store = createPortalGmailRefreshTokenRotationStore({
    agencyId,
    secretWriter: { async writeImmutableVersion(input) { return { ...validStage(input), reference: 'other-tenant/path' }; } },
    repository: { async commitRefreshTokenRotation() { commits += 1; return {}; } },
  });
  await assert.rejects(store.persistRefreshToken(request()), PortalGmailRefreshTokenRotationError);
  assert.equal(commits, 0);
});

test('rotation store does not accept a stale CAS receipt and leaves staged versions for reachability cleanup', async () => {
  let commits = 0;
  let stagedBytes;
  const store = createPortalGmailRefreshTokenRotationStore({
    agencyId,
    secretWriter: { async writeImmutableVersion(input) { stagedBytes = input.value; return validStage(input); } },
    repository: { async commitRefreshTokenRotation(input) {
      commits += 1;
      return { ...validCommit(input), credentialVersion: 'gmail-v1' };
    } },
  });
  await assert.rejects(store.persistRefreshToken(request()), PortalGmailRefreshTokenRotationError);
  assert.equal(commits, 1);
  assert.ok(stagedBytes.every((byte) => byte === 0));
});

test('rotation store refuses cross-tenant, malformed, aborted, and secret-free invalid calls before staging', async () => {
  let writes = 0;
  const store = createPortalGmailRefreshTokenRotationStore({
    agencyId,
    secretWriter: { async writeImmutableVersion(input) { writes += 1; return validStage(input); } },
    repository: { async commitRefreshTokenRotation(input) { return validCommit(input); } },
  });
  for (const invalid of [
    request({ agencyId: '33333333-3333-4333-8333-333333333333' }),
    request({ provider: 'vonage' }),
    request({ refreshToken: 'not-a-buffer' }),
    request({ signal: new AbortController().signal, rotationId: 'invalid' }),
  ]) await assert.rejects(store.persistRefreshToken(invalid), PortalGmailRefreshTokenRotationError);
  assert.equal(writes, 0);
});

test('rotation store abort fences a late secret write and wipes its staged bytes before returning', async (t) => {
  await t.test('late secret-store write', async () => {
    const controller = new AbortController();
    let writeInput;
    let resolveWrite;
    let commits = 0;
    const store = createPortalGmailRefreshTokenRotationStore({
      agencyId,
      secretWriter: { writeImmutableVersion(input) {
        writeInput = input;
        return new Promise((resolve) => { resolveWrite = resolve; });
      } },
      repository: { async commitRefreshTokenRotation() { commits += 1; return {}; } },
    });
    const pending = store.persistRefreshToken(request({ signal: controller.signal }));
    while (!writeInput) await new Promise((resolve) => setImmediate(resolve));
    controller.abort();
    await assert.rejects(pending, PortalGmailRefreshTokenRotationError);
    assert.ok(writeInput.value.every((byte) => byte === 0));
    resolveWrite(validStage(writeInput));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(commits, 0);
  });

  await t.test('late DB commit receipt', async () => {
    const controller = new AbortController();
    let commitInput;
    let resolveCommit;
    const store = createPortalGmailRefreshTokenRotationStore({
      agencyId,
      secretWriter: { async writeImmutableVersion(input) { return validStage(input); } },
      repository: { commitRefreshTokenRotation(input) {
        commitInput = input;
        return new Promise((resolve) => { resolveCommit = resolve; });
      } },
    });
    const pending = store.persistRefreshToken(request({ signal: controller.signal }));
    while (!commitInput) await new Promise((resolve) => setImmediate(resolve));
    controller.abort();
    await assert.rejects(pending, PortalGmailRefreshTokenRotationError);
    resolveCommit(validCommit(commitInput));
    await new Promise((resolve) => setImmediate(resolve));
  });
});

test('rotation repository calls only the fixed worker SQL capability and minimizes its receipt', async () => {
  const calls = [];
  const pool = { async connect() { return {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT * FROM public.app_commit_portal_gmail_refresh_token_rotation')) return { rows: [{
        agency_id: agencyId, rotation_id: rotationId, expected_credential_version: 'gmail-v1',
        credential_version: nextCredentialVersion, secret_version_id: 'refresh-v2', persisted: true,
      }] };
      return { rows: [] };
    },
    release(discard = false) { calls.push({ sql: discard ? 'DESTROY' : 'RELEASE' }); },
  }; } };
  const repository = createPortalGmailRefreshTokenRotationRepository({ pool });
  const result = await repository.commitRefreshTokenRotation({
    agencyId, rotationId, expectedCredentialVersion: 'gmail-v1', nextCredentialVersion,
    priorSecretVersionId: 'refresh-v1', secretVersionId: 'refresh-v2',
  });
  assert.deepEqual(result, {
    agencyId, rotationId, expectedCredentialVersion: 'gmail-v1',
    credentialVersion: nextCredentialVersion, secretVersionId: 'refresh-v2', persisted: true,
  });
  assert.equal(calls[1].sql, 'SET LOCAL ROLE ocs_portal_delivery_worker');
  assert.deepEqual(calls[2].values, [agencyId, '00000000-0000-4000-8000-000000000021']);
  assert.match(calls[3].sql, /^SELECT \* FROM public\.app_commit_portal_gmail_refresh_token_rotation\(\$1,\$2,\$3,\$4,\$5,\$6\)$/);
  assert.deepEqual(calls[3].values, [agencyId, rotationId, 'gmail-v1', nextCredentialVersion, 'refresh-v1', 'refresh-v2']);
  assert.equal(calls.at(-2).sql, 'COMMIT');
  assert.equal(calls.at(-1).sql, 'RELEASE');
});

test('rotation repository sanitizes CAS conflicts, SQL failures, and destroys clients after rollback failure', async (t) => {
  for (const [name, failRollback, error] of [
    ['CAS conflict', false, Object.assign(new Error('credential changed'), { code: '40001' })],
    ['SQL failure', false, Object.assign(new Error('secret database detail'), { code: '42501' })],
    ['rollback failure', true, Object.assign(new Error('secret database detail'), { code: '42501' })],
  ]) {
    await t.test(name, async () => {
      const calls = [];
      const pool = { async connect() { return {
        async query(sql) {
          calls.push(sql);
          if (sql.startsWith('SELECT * FROM public.app_commit_portal_gmail_refresh_token_rotation')) throw error;
          if (sql === 'ROLLBACK' && failRollback) throw new Error('rollback detail');
          return { rows: [] };
        },
        release(discard = false) { calls.push(discard ? 'DESTROY' : 'RELEASE'); },
      }; } };
      const repository = createPortalGmailRefreshTokenRotationRepository({ pool });
      await assert.rejects(repository.commitRefreshTokenRotation({
        agencyId, rotationId, expectedCredentialVersion: 'gmail-v1', nextCredentialVersion,
        priorSecretVersionId: 'refresh-v1', secretVersionId: 'refresh-v2',
      }), (caught) => {
        assert.ok(caught instanceof PortalGmailRefreshTokenRotationError);
        assert.doesNotMatch(caught.message, /secret database detail/);
        assert.equal(caught.code, error.code === '40001' ? 'PORTAL_GMAIL_REFRESH_ROTATION_CONFLICT' : 'PORTAL_GMAIL_REFRESH_ROTATION_UNAVAILABLE');
        return true;
      });
      assert.ok(calls.includes('ROLLBACK'));
      assert.equal(calls.at(-1), failRollback ? 'DESTROY' : 'RELEASE');
    });
  }
});
