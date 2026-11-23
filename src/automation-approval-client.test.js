import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAutomationApprovalDraftRequest, createAutomationApprovalDraft } from './automation-approval-client.js';

const rule = { id: 'rule/tenant-local', version: 4 };
const proposal = { deduplicationKey: 'a'.repeat(64) };
const event = { eventId: 'event-demo-01', eventType: 'claim.created', data: { claimId: 'claim-demo-01', stage: 'intake' } };

test('automation approval adapter builds a versioned tenant API request with stable idempotency', () => {
  const request = buildAutomationApprovalDraftRequest({ rule, proposal, event, idempotencyKey: 'retry-key-1' });
  assert.equal(request.url, '/v1/agency/automation-rules/rule%2Ftenant-local/proposals');
  assert.deepEqual(request.init.headers, {
    'content-type': 'application/json',
    'if-match': '"4"',
    'idempotency-key': 'retry-key-1',
  });
  assert.deepEqual(JSON.parse(request.init.body), { ...event, proposalKey: proposal.deduplicationKey });
});

test('automation approval adapter uses only the injected local transport and returns API status/body', async () => {
  const actor = { role: 'agency_admin', agencyId: 'agency-test' };
  const calls = [];
  const result = await createAutomationApprovalDraft({
    request: async (...args) => {
      calls.push(args);
      return { ok: true, status: 201, json: async () => ({ id: 'approval-demo-01', status: 'draft' }) };
    },
    actor,
    rule,
    proposal,
    event,
    idempotencyKey: 'retry-key-1',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2], actor);
  assert.equal(calls[0][0], '/v1/agency/automation-rules/rule%2Ftenant-local/proposals');
  assert.equal(result.response.status, 201);
  assert.deepEqual(result.body, { id: 'approval-demo-01', status: 'draft' });
});

test('automation approval adapter rejects incomplete input before calling transport', async () => {
  let calls = 0;
  const request = async () => { calls += 1; return { ok: true, status: 201, json: async () => ({}) }; };
  await assert.rejects(createAutomationApprovalDraft({ request, rule, proposal, event }), TypeError);
  assert.equal(calls, 0);
});

test('automation approval adapter also reads synchronous Fastify inject responses', async () => {
  const result = await createAutomationApprovalDraft({
    request: async () => ({ ok: true, status: 201, json: () => ({ id: 'approval-inject-01' }) }),
    rule,
    proposal,
    event,
    idempotencyKey: 'inject-key-01',
  });
  assert.deepEqual(result.body, { id: 'approval-inject-01' });
});
