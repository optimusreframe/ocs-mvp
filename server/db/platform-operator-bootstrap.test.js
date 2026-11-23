import assert from 'node:assert/strict';
import test from 'node:test';
import { bootstrapFirstPlatformOperator, parseFirstOperatorBootstrapInput } from './platform-operator-bootstrap.js';

const principalId = '81111111-1111-4111-8111-111111111111';

test('first operator input requires a UUID, allowlisted capabilities, and a manager', () => {
  const result = parseFirstOperatorBootstrapInput({
    principalId: principalId.toUpperCase(),
    capabilities: 'platform.operators.manage,platform.support_access.request,platform.contact_keys.manage',
  });
  assert.equal(result.principalId, principalId);
  assert.deepEqual(result.capabilities, ['platform.contact_keys.manage', 'platform.operators.manage', 'platform.support_access.request']);
  assert.match(result.eventId, /^[0-9a-f-]{36}$/);
  assert.throws(() => parseFirstOperatorBootstrapInput({ principalId: 'not-a-uuid', capabilities: 'platform.operators.manage' }), /UUID/);
  assert.throws(() => parseFirstOperatorBootstrapInput({ principalId, capabilities: 'platform.support_access.request' }), /include platform.operators.manage/);
  assert.throws(() => parseFirstOperatorBootstrapInput({ principalId, capabilities: 'platform.operators.manage,platform.root' }), /allowlist/);
  assert.deepEqual(parseFirstOperatorBootstrapInput({ principalId, capabilities: 'platform.operators.manage,platform.contact_keys.manage' }).capabilities, ['platform.contact_keys.manage','platform.operators.manage']);
});

test('first operator bootstrap serializes, requires local admin, verified identity, and writes immutable audit in one transaction', async () => {
  const calls = [];
  const client = { query: async (sql, values = []) => {
    calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), values });
    if (sql.includes('SELECT session_user')) return { rows: [{ role: 'ocs_admin' }] };
    if (sql.includes('SELECT 1 FROM public.platform_operators')) return { rowCount: 0, rows: [] };
    if (sql.includes('FROM public.auth_principals')) return { rowCount: 1, rows: [{ id: principalId }] };
    return { rowCount: 1, rows: [] };
  } };
  await bootstrapFirstPlatformOperator(client, { principalId, capabilities: ['platform.operators.manage'], eventId: 'event-id' });
  assert.equal(calls[0].sql, 'BEGIN');
  assert.equal(calls[1].sql, 'SELECT session_user AS role');
  assert.match(calls[2].sql, /pg_advisory_xact_lock\(9173162,1\)/);
  assert.ok(calls.some(({ sql }) => sql.startsWith('INSERT INTO public.platform_operators')));
  assert.ok(calls.some(({ sql }) => sql.startsWith('INSERT INTO public.platform_operator_events')));
  assert.equal(calls.at(-1).sql, 'COMMIT');
});

test('first operator bootstrap rolls back if any operator already exists', async () => {
  const calls = [];
  const client = { query: async (sql) => {
    calls.push(sql.replace(/\s+/g, ' ').trim());
    if (sql.includes('SELECT session_user')) return { rows: [{ role: 'ocs_admin' }] };
    if (sql.includes('SELECT 1 FROM public.platform_operators')) return { rowCount: 1, rows: [{}] };
    return { rowCount: 0, rows: [] };
  } };
  await assert.rejects(bootstrapFirstPlatformOperator(client, { principalId, capabilities: ['platform.operators.manage'], eventId: 'event-id' }), /already exists/);
  assert.equal(calls.at(-1), 'ROLLBACK');
  assert.equal(calls.some((sql) => sql.startsWith('INSERT INTO public.platform_operators')), false);
});

test('first operator bootstrap rejects non-admin database role before inspecting registry', async () => {
  const calls = [];
  const client = { query: async (sql) => {
    calls.push(sql.replace(/\s+/g, ' ').trim());
    if (sql.includes('SELECT session_user')) return { rows: [{ role: 'ocs_app' }] };
    return { rowCount: 0, rows: [] };
  } };
  await assert.rejects(bootstrapFirstPlatformOperator(client, { principalId, capabilities: ['platform.operators.manage'], eventId: 'event-id' }), /ocs_admin/);
  assert.equal(calls.some((sql) => sql.includes('platform_operators')), false);
  assert.equal(calls.at(-1), 'ROLLBACK');
});
