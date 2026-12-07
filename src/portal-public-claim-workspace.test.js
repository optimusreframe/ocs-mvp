import test from 'node:test';
import assert from 'node:assert/strict';
import { createPortalPublicClaimWorkspace } from './portal-public-claim-workspace.js';
import { validatePortalWelcome, validatePortalRequest, validatePortalClaimCollection } from './portal-public-claim-contract.js';
const claimId = 'd2314000-0000-4000-8000-000000000001'; const other = 'd2314000-0000-4000-8000-000000000002';
const now = '2026-11-19T12:00:00.000000Z';
const visibility = { progress: true, documents: true, requests: true, appointments: true, support: true };
const input = { category: 'appointment', title: 'Synthetic appointment', body: 'Synthetic request\nPlease review.' };
const item = (overrides = {}) => ({ id: other, claimId, policyholderId: 'd2314000-0000-4000-8000-000000000003', ...input, status: 'new', response: '', version: 1, createdAt: now, updatedAt: now, ...overrides });
const welcome = () => ({ welcome: { subject: 'Synthetic welcome', content: 'Synthetic\nplain text <b>only</b>', language: 'en', languageFallback: true, ctaLabel: 'VER CLAIMS', ctaPath: '/#portal', availableAt: now, deliveryState: 'available_in_portal', externalServices: false }, externalServices: false });
const appointment = () => ({ id: other, claimId, title: 'Synthetic inspection', eventType: 'appointment', startsAt: now, endsAt: '2026-11-19T13:00:00.000000Z', location: 'Synthetic address', status: 'scheduled', version: 1, createdAt: now, updatedAt: now });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function harness({ flags = {}, handler, changes = () => {}, allowOther = false,verify=async()=>true } = {}) {
  const calls = []; let token = 1; let keyCount = 0; let denied = 0;
  const scope = id => Object.freeze({ claimId: id, agencyId: other, sessionGeneration: 1, requestToken: token, visibility: { ...visibility, ...flags } });
  const reader = {verifyClaimScope:verify, captureClaimScope: id => id === claimId || allowOther && id === other ? scope(id) : null, claimScopeIsCurrent: expected => expected?.requestToken === token };
  const workspace = createPortalPublicClaimWorkspace({ reader, origin: 'https://ocs.example.invalid', createKey: () => `test-${++keyCount}`, onChange: changes, onDenied: () => { denied += 1; }, fetchImpl: async (url, init) => {
    calls.push({ url, init }); if (handler) { const result = await handler(url, init, calls.length); if (result !== undefined) return result; }
    if (url.includes('/welcome?')) return json(welcome());
    if (url.includes('/appointments')) return json({ items: [appointment()], nextCursor: null, externalServices: false });
    if (init.method === 'POST') return json(item(JSON.parse(init.body)), 201);
    return json({ items: [item()], nextCursor: null });
  } });
  return { workspace, calls, invalidate: () => { token += 1; }, keyCount: () => keyCount, denied: () => denied };
}

test('opens only a loaded claim, uses cookie-only bound paths and validates all three existing protocols', async () => {
  const { workspace, calls } = harness(); await assert.rejects(workspace.open(other)); assert.equal(calls.length, 0);
  await workspace.open(claimId, 'es'); assert.equal(calls.length, 3);
  for (const { url, init } of calls) { assert.ok(url.startsWith(`https://ocs.example.invalid/v1/portal/claims/${claimId}/`)); assert.equal(init.credentials, 'same-origin'); assert.equal(init.cache, 'no-store'); assert.equal(init.redirect, 'error'); assert.equal(init.headers, undefined); }
  assert.equal(workspace.snapshot.welcome.status, 'ready'); assert.equal(workspace.snapshot.requests.status, 'ready'); assert.equal(workspace.snapshot.appointments.status, 'ready');
  assert.equal(workspace.snapshot.requests.data.items[0].policyholderId, undefined);
});
for (const flags of [{ progress: false }, { requests: false }, { appointments: false }, { progress: false, requests: false, appointments: false }]) test('visibility prevents endpoint access '+JSON.stringify(flags), async () => {
  const { workspace, calls } = harness({ flags }); await workspace.open(claimId);
  for (const [flag, kind] of [['progress', 'welcome'], ['requests', 'requests'], ['appointments', 'appointments']]) if (flags[flag] === false) { assert.equal(workspace.snapshot[kind].status, 'hidden'); assert.ok(!calls.some(call => call.url.includes('/'+kind))); }
});
test('request categories respect support, documents and appointments flags before transport', async () => {
  const { workspace, calls } = harness({ flags: { support: false, documents: false, appointments: false } }); await workspace.open(claimId); const count = calls.length;
  for (const category of ['general', 'other', 'documents', 'appointment']) await assert.rejects(workspace.submit({ ...input, category }));
  assert.equal(calls.length, count);
});
test('opaque cursor is encoded; duplicate IDs, mixed claim and hidden categories rejected', () => {
  for (const values of [[item(), item()], [item({ claimId: other })], [item({ category: 'unknown' })]]) assert.throws(() => validatePortalClaimCollection({ items: values, nextCursor: null }, 'requests', claimId, visibility));
  assert.throws(() => validatePortalClaimCollection({ items: [item({ category: 'general' })], nextCursor: null }, 'requests', claimId, { ...visibility, support: false }));
});
test('GET pagination encodes only cursor and section allowlist rejects path traversal', async () => {
  const { workspace, calls } = harness(); await workspace.open(claimId); await workspace.load('requests', 'opaque+/=&');
  assert.equal(new URL(calls.at(-1).url).searchParams.get('cursor'), 'opaque+/=&'); const count = calls.length;
  await assert.rejects(workspace.load('../../auth/portal/logout')); assert.equal(calls.length, count);
});
for (const modify of [w => { w.welcome.ctaPath = 'https://foreign.invalid'; }, w => { w.welcome.externalServices = true; }, w => { w.welcome.html = '<b>no</b>'; }, w => { w.welcome.language = 'fr'; }, w => { w.welcome.availableAt = 'invalid'; }]) test('Welcome closed protocol '+modify.toString(), () => { const body = welcome(); modify(body); assert.throws(() => validatePortalWelcome(body)); });
for (const modify of [a => { a.claimId = other; }, a => { a.endsAt = a.startsAt; }, a => { a.status = 'confirmed'; }, a => { a.attendees = []; }]) test('appointment DTO cannot invent scope or status '+modify.toString(), () => { const body = appointment(); modify(body); assert.throws(() => validatePortalClaimCollection({ items: [body], nextCursor: null, externalServices: false }, 'appointments', claimId, visibility)); });
test('request public projection removes policyholderId without accepting extra server fields', () => {
  assert.equal(validatePortalRequest(item(), claimId, visibility).policyholderId, undefined);
  assert.throws(() => validatePortalRequest(item({ token: 'synthetic' }), claimId, visibility));
});
for (const action of ['reset', 'generation']) test('late private GETs cannot restore state after '+action, async () => {
  const late = deferred(); const { workspace, invalidate } = harness({ handler: url => url.includes('/welcome?') ? late.promise : undefined });
  const opening = workspace.open(claimId);
  if (action === 'generation') { invalidate(); workspace.reset(); } else workspace.reset();
  late.resolve(json(welcome())); await opening; assert.equal(workspace.snapshot.claimId, null); assert.equal(workspace.snapshot.welcome.data, undefined);
});
for (const status of [401, 403, 404]) test('read denial clears every section without retry loops '+status, async () => {
  const { workspace, denied, calls } = harness({ handler: url => url.includes('/requests') ? json({}, status) : undefined }); await workspace.open(claimId);
  assert.equal(workspace.snapshot.claimId, null); assert.equal(denied(), 1); assert.equal(calls.length, 3);
});
test('one section failure is not an empty result or a failure of other sections; explicit retry succeeds', async () => {
  let fail = true; const { workspace } = harness({ handler: url => url.includes('/appointments') && fail ? json({}, 500) : undefined }); await workspace.open(claimId);
  assert.equal(workspace.snapshot.appointments.status, 'error'); assert.equal(workspace.snapshot.welcome.status, 'ready');
  fail = false; await workspace.load('appointments'); assert.equal(workspace.snapshot.appointments.status, 'ready');
});
test('language race discards late Welcome response and retains in-memory draft', async () => {
  const late = deferred(),started=deferred(); const { workspace } = harness({ handler: url => {if(url.endsWith('language=es')){started.resolve();return late.promise;}} });
  const opening = workspace.open(claimId, 'es'); await started.promise;workspace.updateDraft(input); await workspace.language('en'); late.resolve(json({ ...welcome(), welcome: null })); await opening;
  assert.equal(workspace.snapshot.welcome.data.welcome.subject, 'Synthetic welcome'); assert.deepEqual(workspace.snapshot.draft, input);
});
test('created request uses idempotency key and reloads server list, never inserts a fabricated row', async () => {
  const { workspace, calls, keyCount } = harness(); await workspace.open(claimId); await workspace.submit(input);
  assert.equal(workspace.snapshot.submission.status, 'sent'); assert.equal(workspace.snapshot.draft.body, ''); assert.equal(keyCount(), 1);
  const post = calls.find(call => call.init.method === 'POST'); assert.deepEqual(JSON.parse(post.init.body), input); assert.equal(post.init.headers['idempotency-key'], 'test-1'); assert.ok(calls.at(-1).url.endsWith('/requests'));
});
test('lost response locks exact payload/key; retry429 remains uncertain; later201 confirms one intent', async () => {
  let postCount = 0; const { workspace, calls, keyCount } = harness({ handler: (url, init) => {
    if (init.method !== 'POST') return;
    postCount += 1; if (postCount === 1) throw new Error('synthetic lost response after commit'); if (postCount === 2) return json({}, 429);
  } }); await workspace.open(claimId); await workspace.submit(input); assert.equal(workspace.snapshot.submission.status, 'uncertain');
  workspace.updateDraft({ ...input, title: 'Changed' }); assert.equal(workspace.snapshot.draft.title, input.title); await assert.rejects(workspace.submit({ ...input, title: 'Changed' }));
  await workspace.retrySubmission(); assert.equal(workspace.snapshot.submission.status, 'uncertain'); await workspace.retrySubmission(); assert.equal(workspace.snapshot.submission.status, 'sent');
  const posts = calls.filter(call => call.init.method === 'POST'); assert.equal(posts.length, 3); assert.equal(keyCount(), 1); assert.equal(new Set(posts.map(call => call.init.headers['idempotency-key'])).size, 1); assert.equal(new Set(posts.map(call => call.init.body)).size, 1);
});
test('pending POST cannot be double submitted or repopulate a closed workspace', async () => {
  const late = deferred(); const { workspace } = harness({ handler: (url, init) => init.method === 'POST' ? late.promise : undefined }); await workspace.open(claimId); const pending = workspace.submit(input);
  await assert.rejects(workspace.submit(input)); workspace.reset(); late.resolve(json(item(), 201)); await pending; assert.equal(workspace.snapshot.claimId, null); assert.equal(workspace.snapshot.submission.status, 'idle');
});
test('certain validation rejection allows correction; invalid201 stays uncertain', async () => {
  let invalid = false; const { workspace } = harness({ handler: (url, init) => init.method === 'POST' ? invalid ? json(item({ claimId: other }), 201) : json({}, 422) : undefined });
  await workspace.open(claimId); await workspace.submit(input); assert.equal(workspace.snapshot.submission.status, 'rejected'); invalid = true; await workspace.submit(input); assert.equal(workspace.snapshot.submission.status, 'uncertain');
});
test('draft survives independently completed section reads without causing a render per keystroke', async () => {
  const late = deferred(),started=deferred(); let renders = 0; const { workspace } = harness({ changes: () => { renders += 1; }, handler: url => {if(url.includes('/appointments')){started.resolve();return late.promise;}} });
  const pending = workspace.open(claimId); await started.promise;const before = renders; workspace.updateDraft(input); assert.equal(renders, before);
  late.resolve(json({ items: [], nextCursor: null, externalServices: false })); await pending; assert.deepEqual(workspace.snapshot.draft, input);
});

test('opening another loaded claim discards late Welcome from the previous claim', async () => {
  const late = deferred(); const { workspace } = harness({ allowOther: true, flags: { requests: false, appointments: false }, handler: url => url.includes(`/${claimId}/welcome`) ? late.promise : json({ ...welcome(), welcome: { ...welcome().welcome, subject: 'Claim B' } }) });
  const first = workspace.open(claimId); await workspace.open(other); late.resolve(json(welcome())); await first;
  assert.equal(workspace.snapshot.claimId, other); assert.equal(workspace.snapshot.welcome.data.welcome.subject, 'Claim B');
});
test('a private 200 received before unlink cannot populate the workspace and other authorized claims remain available',async()=>{
 const started=deferred(),late=deferred();let access=true;
 const h=harness({allowOther:true,verify:async s=>{if(s.claimId===claimId&&!access)throw Object.assign(Error(),{status:404,claimScopeUnverified:true});return true;},
  handler:url=>{if(url.includes('/'+claimId+'/welcome')){started.resolve();return late.promise;}if(url.includes('/'+other+'/'))return json({welcome:null,externalServices:false});},
  flags:{progress:true,requests:false,appointments:false}});
 const opening=h.workspace.open(claimId);await started.promise;access=false;late.resolve(json(welcome()));await opening;
 assert.equal(h.denied(),1);assert.equal(h.workspace.snapshot.claimId,null);assert.equal(h.workspace.snapshot.welcome.data,undefined);
 await h.workspace.open(other);assert.equal(h.workspace.snapshot.claimId,other);
});
test('a fresh authority denial before request submission discards draft and prevents even the first POST',async()=>{
 let access=true;const h=harness({verify:async()=>{if(!access)throw Object.assign(Error(),{status:404,claimScopeUnverified:true});return true;}});
 await h.workspace.open(claimId);h.workspace.updateDraft(input);access=false;await h.workspace.submit(input);
 assert.equal(h.workspace.snapshot.claimId,null);assert.equal(h.workspace.snapshot.draft.body,'');assert.ok(!h.calls.some(call=>call.init.method==='POST'));
});

for (const status of [503, undefined]) test('validated 201 and temporary scope failure recover by authorized reads only '+status, async () => {
  let fail = false;
  const h = harness({ allowOther: true, verify: async () => {
    if (fail) throw Object.assign(Error(), { status, claimScopeUnverified: true });
    return true;
  }, handler: (_url, init) => { if (init.method === 'POST') fail = true; } });
  const w = h.workspace;
  await w.open(claimId); await w.submit(input);
  assert.equal(w.snapshot.claimId, null); assert.equal(w.snapshot.draft.body, '');
  assert.equal(w.snapshot.requests.data, undefined);
  w.reset(); fail = false; await w.open(other);
  assert.equal(w.snapshot.submission.status, 'idle');
  await w.open(claimId);
  assert.deepEqual(w.snapshot.submission, { status: 'sent', recovered: true });
  assert.equal(w.snapshot.requests.status, 'ready');
  await assert.rejects(w.retrySubmission()); await assert.rejects(w.submit(input));
  assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 1);
  assert.equal(h.keyCount(), 1);
  w.startAnotherRequest(); assert.equal(w.snapshot.submission.status, 'idle');
});

test('uncertain transport retains its original key and canonical body after a temporary proof failure', async () => {
  let status = 0, count = 0;
  const h = harness({ verify: async () => {
    if (status) throw Object.assign(Error(), { status, claimScopeUnverified: true });
    return true;
  }, handler: (_url, init) => { if (init.method === 'POST' && ++count === 1) throw Error(); } });
  const w = h.workspace;
  await w.open(claimId); await w.submit(input);
  status = 503; await w.retrySubmission(); w.reset();
  assert.equal(w.snapshot.draft.body, '');
  status = 0; await w.open(claimId);
  assert.equal(w.snapshot.submission.status, 'uncertain'); assert.equal(w.snapshot.draft.body, '');
  await assert.rejects(w.submit(input)); await w.retrySubmission();
  const posts = h.calls.filter(call => call.init.method === 'POST');
  assert.equal(posts.length, 2); assert.deepEqual(posts[0].init.headers, posts[1].init.headers);
  assert.equal(posts[0].init.body, posts[1].init.body); assert.equal(w.snapshot.submission.status, 'sent');
});

test('definitive 404 following temporary scope failure retires the recovery record', async () => {
  let status = 0;
  const h = harness({ verify: async () => {
    if (status) throw Object.assign(Error(), { status, claimScopeUnverified: true });
    return true;
  }, handler: (_url, init) => { if (init.method === 'POST') status = 503; } });
  const w = h.workspace;
  await w.open(claimId); await w.submit(input);
  status = 404; await w.open(claimId);
  assert.equal(w.snapshot.claimId, null); await assert.rejects(w.retrySubmission());
  status = 0; await w.open(claimId);
  assert.equal(w.snapshot.submission.status, 'idle');
  assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 1);
});
