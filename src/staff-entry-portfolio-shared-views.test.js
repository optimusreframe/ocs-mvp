import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStaffEntryPortfolio } from './staff-entry-portfolio.js';
import { sourceDocument } from './staff-document-source-test-fixture.js';
import { waitShared, sharedText } from './staff-shared-view-dom-fixture.js';
import { agencyId, membershipId, claimId, batchId, reviewerId } from './staff-import-center-test-fixture.js';

const recipientId = '8d9e9c4a-e019-4cf0-a4e2-5cf42a088303';
const viewId = 'c7bd9b6e-2572-4e60-857b-14ca30ee489d';
const grantId = 'dc60aac9-219b-4f9c-a88d-2e2c615c21c5';
const field = { fieldKey: 'owner_secret', label: 'Owner-only synthetic label', fieldType: 'text', options: [], required: false, version: 1 };
const policy = role => ({
  claimScope: role === 'adjuster' ? 'agency_wide' : 'assigned_or_created',
  clientScope: role === 'adjuster' ? 'agency_wide' : 'assigned_or_created',
  taskScope: 'assigned_or_created', documentAccess: 'standard_only', noteAccess: 'standard_only',
  mortgageVisibility: 'hidden', clientContactVisibility: 'hidden',
});
const row = (id, claimNumber, status, customFields = {}) => ({
  id, clientId: reviewerId, clientName: 'Synthetic authorized client', claimNumber,
  propertyId: claimId, policyId: null, policyholderIds: [], lossType: 'water', lossDate: '2026-11-01',
  region: 'FL', stage: 'intake', status, assigneeMembershipId: null, version: 1,
  createdAt: '2026-11-01T12:00:00.000Z', customFields,
});
const reply = (body, status = 200, etag = null) => ({
  status, ok: status >= 200 && status < 300, json: async () => body,
  headers: { get: key => key.toLowerCase() === 'etag' ? etag : null },
});

test('dedicated portfolio publishes a view to an explicit recipient, applies their own results and revokes access', async t => {
  const doc = sourceDocument('en'), create = doc.createElement.bind(doc);
  doc.createElement = tag => { const node = create(tag); node.ownerDocument = doc; node.removeAttribute = key => delete node.attrs[key]; return node; };
  const root = doc.createElement('section'); doc.body.append(root);
  const storageMap = new Map(), storage = {
    getItem: key => storageMap.get(key) ?? null,
    setItem: (key, value) => storageMap.set(key, value),
    removeItem: key => storageMap.delete(key),
  };
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage });
  t.after(() => originalStorage ? Object.defineProperty(globalThis, 'sessionStorage', originalStorage) : delete globalThis.sessionStorage);

  const actors = new Map([
    [membershipId, { role: 'adjuster', rows: [row(claimId, 'OWNER-SYN-01', 'closed', { owner_secret: 'OWNER PRIVATE VALUE' })], fieldVisible: true }],
    [recipientId, { role: 'assistant', rows: [row(batchId, 'RECIPIENT-SYN-01', 'closed', { recipient_field: 'RECIPIENT VALUE' })], fieldVisible: false }],
  ]);
  const views = new Map(), grants = new Map(), calls = [], publicationIntents = new Map();
  let recipientRevoked = false, losePublicationAck = true;
  const grantsForView = () => [...grants.values()].filter(grant => grant.viewId === viewId);
  const viewBody = access => {
    const saved = views.get(viewId);
    return saved && { ...saved, access };
  };
  const recipientHasView = actorId => !recipientRevoked && grantsForView().some(grant => grant.recipientMembershipId === actorId && grant.status === 'active');

  t.mock.method(globalThis, 'fetch', async (path, options = {}) => {
    const url = new URL(path, 'http://localhost'), method = options.method ?? 'GET';
    const actorId = options.headers?.['x-ocs-expected-membership-id'];
    const actor = actors.get(actorId);
    calls.push({ path: url.pathname, query: url.searchParams, method, actorId, options });
    assert.equal(options.headers?.['x-ocs-agency-id'], agencyId);
    assert.ok(actor, `unknown synthetic membership ${actorId}`);

    if (url.pathname === '/v1/agency/my-capabilities') return reply({ role: actor.role, capabilities: ['claims.read'], accessPolicyVersion: 1, accessPolicy: policy(actor.role) });
    if (url.pathname === '/v1/claims') {
      const requested = (url.searchParams.get('customFields') ?? '').split(',').filter(Boolean);
      const customFieldColumns = actor.fieldVisible ? [field] : [];
      const items = actor.rows.map(value => ({ ...value, customFields: actor.fieldVisible && requested.includes('owner_secret')
        ? { owner_secret: 'OWNER PRIVATE VALUE' } : {} }));
      return reply({ items, nextCursor: null, customFieldColumns });
    }
    if (url.pathname === '/v1/claim-views' && method === 'GET') return reply({ items: [] });
    if (url.pathname === '/v1/shared-claim-views/recipients') return reply({ items: [
      { membershipId: recipientId, role: 'assistant', displayLabel: 'Synthetic assistant recipient' },
    ], nextCursor: null });
    if (url.pathname === '/v1/shared-claim-views/creation-intent') {
      const key = options.headers?.['idempotency-key'];
      return reply(publicationIntents.get(key) ?? { state: 'unknown', viewId: null });
    }
    if (url.pathname === '/v1/shared-claim-views' && method === 'GET') {
      const audience = url.searchParams.get('audience');
      const isOwner = views.has(viewId) && audience === 'owned' && actorId === membershipId;
      const isRecipient = views.has(viewId) && audience === 'received' && recipientHasView(actorId);
      return reply({ items: isOwner ? [viewBody('owner')] : isRecipient ? [viewBody('recipient')] : [], nextCursor: null });
    }
    if (url.pathname === '/v1/shared-claim-views' && method === 'POST') {
      assert.equal(actorId, membershipId);
      const body = JSON.parse(options.body);
      assert.equal(body.name, 'Published synthetic view');
      assert.deepEqual(body.recipientMembershipIds, [recipientId]);
      views.set(viewId, { id: viewId, entityType: 'claim', name: body.name, configuration: body.configuration,
        version: 1, createdAt: '2026-12-06T12:00:00.000Z', updatedAt: '2026-12-06T12:00:00.000Z' });
      grants.set(grantId, { id: grantId, viewId, recipientMembershipId: recipientId, status: 'active', version: 1,
        createdAt: '2026-12-06T12:00:00.000Z', updatedAt: '2026-12-06T12:00:00.000Z' });
      publicationIntents.set(options.headers['idempotency-key'], { state: 'created', viewId });
      if (losePublicationAck) { losePublicationAck = false; throw Error('Lost synthetic publication acknowledgement'); }
      return reply(viewBody('owner'), 201, '"1"');
    }
    if (url.pathname === `/v1/shared-claim-views/${viewId}` && method === 'GET') {
      if (actorId === membershipId && views.has(viewId)) return reply(viewBody('owner'), 200, '"1"');
      if (actorId === recipientId && recipientHasView(actorId)) return reply(viewBody('recipient'), 200, '"1"');
      return reply({ error: 'Not found' }, 404);
    }
    if (url.pathname === `/v1/shared-claim-views/${viewId}/grants` && method === 'GET') return reply({ items: grantsForView(), nextCursor: null });
    if (url.pathname === `/v1/shared-claim-views/${viewId}/grants/${grantId}` && method === 'DELETE') {
      assert.equal(actorId, membershipId);
      const grant = { ...grants.get(grantId), status: 'revoked', version: 2, updatedAt: '2026-12-06T12:01:00.000Z' };
      grants.set(grantId, grant); recipientRevoked = true;
      return reply(grant, 200, '"2"');
    }
    assert.fail(`Unexpected synthetic request ${method} ${url.pathname}`);
  });

  const mount = (actorId, hostRoot = root) => {
    const actor = actors.get(actorId);
    const session = { snapshot: { mode: 'workspace-unavailable', selectedAgency: { agencyId, membershipId: actorId,
      role: actor.role } } };
    const mounted = mountStaffEntryPortfolio({ workspace: hostRoot, session, current: () => true,
      t: (_es, en) => en, onSessionExpired: () => assert.fail('session expired') });
    t.after(() => mounted.dispose());
    const all = () => hostRoot.querySelectorAll('*');
    return {
      root: hostRoot, mounted, all,
      personal: key => all().find(node => node.dataset.personalViewFocus === key),
      shared: key => all().find(node => node.dataset.sharedViewFocus === key),
      data: (key, value) => all().find(node => Object.hasOwn(node.dataset, key) && (value === undefined || node.dataset[key] === value)),
      claims: () => calls.filter(call => call.actorId === actorId && call.path === '/v1/claims'),
      sharedCalls: () => calls.filter(call => call.actorId === actorId && call.path.startsWith('/v1/shared-claim-views')),
    };
  };
  const owner = mount(membershipId);
  await waitShared(() => owner.data('staffClaimRow', claimId) && owner.data('sharedViewOpen') && !owner.data('sharedViewOpen').disabled);
  assert.equal(owner.sharedCalls().length, 0, 'the shared endpoint is read only after explicit open');

  const search = owner.all().find(node => node.name === 'q');
  search.value = 'Synthetic published query';
  const portfolioForm = owner.all().find(node => node.className === 'ocs-staff-portfolio-controls');
  portfolioForm.events.submit({ preventDefault() {} });
  await waitShared(() => owner.data('staffClaimRow', claimId) && owner.claims().at(-1)?.query.get('q') === 'Synthetic published query');
  const status = owner.data('staffPortfolioStatus'); status.value = 'closed'; status.events.change();
  await waitShared(() => owner.data('staffClaimRow', claimId) && owner.claims().at(-1)?.query.get('status') === 'closed');
  const sort = owner.data('staffPortfolioSort'); sort.value = 'loss_date_asc'; sort.events.change();
  await waitShared(() => owner.data('staffClaimRow', claimId) && owner.claims().at(-1)?.query.get('sort') === 'loss_date_asc');
  const ownerField = owner.personal('column-custom:owner_secret'); assert.ok(ownerField);
  ownerField.checked = true; ownerField.events.change();
  owner.personal('showColumns').events.click();
  await waitShared(() => owner.data('staffClaimRow', claimId) && owner.claims().at(-1)?.query.get('customFields') === 'owner_secret');

  owner.data('sharedViewOpen').events.click();
  await waitShared(() => owner.data('sharedViews') && owner.shared('loadRecipients') && !owner.shared('loadRecipients').disabled);
  owner.shared('loadRecipients').events.click();
  await waitShared(() => owner.shared(`person-${recipientId}`));
  const name = owner.shared('name'); name.value = 'Published synthetic view'; name.events.input();
  const recipient = owner.shared(`person-${recipientId}`); recipient.checked = true; recipient.events.change();
  owner.shared('publish').events.click();
  await waitShared(() => owner.shared('confirmPublish') && !owner.shared('confirmPublish').disabled);
  owner.shared('confirmPublish').events.click();
  await waitShared(() => owner.shared('publication-read') && !owner.shared('publication-read').disabled);
  assert.equal(owner.sharedCalls().filter(call => call.path === '/v1/shared-claim-views' && call.method === 'POST').length, 1);
  owner.shared('publication-read').events.click();
  await waitShared(() => owner.shared(`revoke-${grantId}`) && !owner.shared(`revoke-${grantId}`).disabled);
  assert.equal(owner.sharedCalls().filter(call => call.path === '/v1/shared-claim-views' && call.method === 'POST').length, 1,
    'recovery after the lost 201 resolves the original publication nonce without a second POST');
  const publication = JSON.parse(owner.sharedCalls().find(call => call.path === '/v1/shared-claim-views' && call.method === 'POST').options.body);
  assert.deepEqual(publication.configuration, { schemaVersion: 2, q: 'Synthetic published query', status: 'closed',
    sort: 'loss_date_asc', clientId: null, columns: ['claimNumber', 'clientName', 'lossType', 'lossDate', 'region', 'stage', 'status', 'custom:owner_secret'] });

  const recipientRoot = doc.createElement('section'); doc.body.append(recipientRoot);
  const receiver = mount(recipientId, recipientRoot);
  await waitShared(() => receiver.data('staffClaimRow', batchId) && receiver.data('sharedViewOpen') && !receiver.data('sharedViewOpen').disabled);
  receiver.data('sharedViewOpen').events.click();
  await waitShared(() => receiver.data('sharedViews') && receiver.shared('choose')?.children.some(option => option.value === viewId));
  const choose = receiver.shared('choose'); choose.value = viewId; choose.events.change();
  await waitShared(() => receiver.shared('apply') && !receiver.shared('apply').disabled);
  const readsBeforeApply = receiver.claims().length;
  receiver.shared('apply').events.click();
  await waitShared(() => receiver.data('staffClaimRow', batchId)
    && receiver.claims().length > readsBeforeApply
    && receiver.claims().at(-1)?.query.get('q') === 'Synthetic published query'
    && receiver.claims().at(-1)?.query.get('sort') === 'loss_date_asc');
  const receiverQuery = receiver.claims().at(-1).query;
  assert.equal(receiverQuery.get('status'), 'closed');
  assert.equal(receiverQuery.get('customFields'), 'owner_secret');
  assert.match(sharedText(recipientRoot), /RECIPIENT-SYN-01/);
  assert.doesNotMatch(sharedText(recipientRoot), /OWNER-SYN-01|OWNER PRIVATE VALUE|Owner-only synthetic label/);
  assert.equal(receiver.data('staffClaimRow', claimId), undefined);

  owner.shared(`revoke-${grantId}`).events.click();
  await waitShared(() => owner.shared('confirmRevoke') && !owner.shared('confirmRevoke').disabled);
  owner.shared('confirmRevoke').events.click();
  await waitShared(() => grants.get(grantId)?.status === 'revoked' && !owner.shared(`revoke-${grantId}`));
  await waitShared(() => receiver.shared('refresh') && !receiver.shared('refresh').disabled);
  const claimReadsBeforeRefresh = receiver.claims().length;
  const sharedReadsBeforeRefresh = receiver.sharedCalls().length;
  receiver.shared('refresh').events.click();
  await waitShared(() => receiver.sharedCalls().length > sharedReadsBeforeRefresh
    && receiver.sharedCalls().at(-1).path === '/v1/shared-claim-views'
    && receiver.sharedCalls().at(-1).query.get('audience') === 'received'
    && receiver.sharedCalls().at(-1).method === 'GET');
  await waitShared(() => receiver.shared('refresh') && !receiver.shared('refresh').disabled);
  assert.equal(receiver.shared('choose').value, '');
  assert.equal(receiver.shared('choose').children.some(option => option.value === viewId), false);
  assert.equal(receiver.claims().length, claimReadsBeforeRefresh, 'refreshing a revoked view does not re-query claims');
  assert.match(sharedText(recipientRoot), /RECIPIENT-SYN-01/);
  assert.doesNotMatch(sharedText(recipientRoot), /OWNER-SYN-01|OWNER PRIVATE VALUE|Owner-only synthetic label/);
});
