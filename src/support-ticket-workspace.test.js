import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSupportTicketWorkspace } from './support-ticket-workspace.js';

const ticket = (overrides = {}) => ({ id: '81111111-1111-4111-8111-111111111111', claimId: null, subject: 'Synthetic support request', description: 'Fictional details', status: 'open', priority: 'normal', ownerMembershipId: '71111111-1111-4111-8111-111111111111', version: 1, createdAt: '2026-10-26T12:00:00Z', updatedAt: '2026-10-26T12:00:00Z', ...overrides });

test('support queue applies actor filters and merges cursor pages without duplicate tickets', async () => {
  const calls = []; let page = 0;
  const workspace = createSupportTicketWorkspace({ capabilities: () => ['support.tickets.read'], membershipId: () => '71111111-1111-4111-8111-111111111111', request: async (path) => { calls.push(path); page += 1; return { body: { items: [ticket({ id: page === 1 ? '81111111-1111-4111-8111-111111111111' : '81111111-1111-4111-8111-222222222222' })], nextCursor: page === 1 ? 'cursor-page-two' : null } }; } });
  await workspace.load(); await workspace.load({ append: true });
  assert.match(calls[0], /status=open/); assert.match(calls[0], /owner=me/); assert.match(calls[1], /cursor=cursor-page-two/);
  assert.equal(workspace.state.items.length, 2); assert.equal(workspace.state.nextCursor, null);
});

test('support queue can query only unassigned tickets', async () => {
  const calls = []; const workspace = createSupportTicketWorkspace({ capabilities: () => ['support.tickets.read'], request: async (path) => { calls.push(path); return { body: { items: [], nextCursor: null } }; } });
  workspace.state.filters.owner = 'unassigned'; await workspace.load();
  assert.match(calls[0], /owner=unassigned/);
  assert.equal(workspace.state.error, '');
});

test('support tickets create locally with idempotency and update with optimistic version', async () => {
  const calls = []; const workspace = createSupportTicketWorkspace({ capabilities: () => ['support.tickets.read', 'support.tickets.write', 'support.tickets.assign'], membershipId: () => ticket().ownerMembershipId, request: async (path, options = {}) => { calls.push({ path, options }); return { body: ticket({ status: options.method === 'PATCH' ? JSON.parse(options.body).status : 'open', version: options.method === 'PATCH' ? 2 : 1 }) }; } });
  await workspace.create({ subject: ' Synthetic request ', description: ' Invented demo details ' });
  assert.equal(calls[0].path, '/v1/support-tickets'); assert.ok(calls[0].options.headers['idempotency-key']); assert.deepEqual(JSON.parse(calls[0].options.body), { subject: 'Synthetic request', description: 'Invented demo details', priority: 'normal' });
  const current = ticket(); await workspace.update(current, { status: 'waiting_agency', ownerMembershipId: null });
  const patchCall = calls.find(({ options }) => options.method === 'PATCH'); assert.equal(patchCall.path, `/v1/support-tickets/${current.id}`); assert.equal(patchCall.options.headers['if-match'], '"1"'); assert.deepEqual(JSON.parse(patchCall.options.body), { status: 'waiting_agency', ownerMembershipId: null });
  assert.equal(workspace.state.notice, 'Cambios guardados en la agencia demo.');
});

test('support assignment fails closed when the role lacks the assignment capability', async () => {
  let writes = 0; const workspace = createSupportTicketWorkspace({ capabilities: () => ['support.tickets.write'], request: async () => { writes += 1; return { body: ticket() }; } });
  await assert.rejects(workspace.update(ticket(), { status: 'closed', ownerMembershipId: null }), /no puede asignar/);
  assert.equal(writes, 0);
});

test('support ticket API rejects malformed pages without accepting partial records', async () => {
  const workspace = createSupportTicketWorkspace({ capabilities: () => ['support.tickets.read'], request: async () => ({ body: { items: [{ id: 'bad', subject: 'Unverified' }], nextCursor: null } }) });
  await workspace.load(); assert.match(workspace.state.error, /validación local/); assert.equal(workspace.state.items.length, 0);
});
