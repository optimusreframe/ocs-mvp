import test from 'node:test';
import assert from 'node:assert/strict';
import { createPortalProductionReader,validatePortalClaimPage,readPortalPageWithFreshScope } from './portal-production-reader.js';
const agencyId = 'd2311000-0000-4000-8000-000000000001';
const claimId = 'd2313000-0000-4000-8000-000000000001';
const documentId = 'd2313000-0000-4000-8000-000000000002';
const page = () => ({ items: [{ id: claimId, claimNumber: 'SYNTHETIC-2313', lossType: null, lossDate: null, status: null, documents: [{ id: documentId, fileName: '../synthetic.txt', version: 1 }] }], nextCursor: null, visibility: { progress: false, documents: true, requests: false, appointments: false, support: false, version: 1, externalServices: false } });
const response = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
function fixture(replies,scopeProof=()=>response({claimId,visibilityVersion:1})) {
  const client = { snapshot: { status: 'authenticated', generation: 1, agencyId } }; const calls = [],scopeCalls=[],deniedClaims=[];
  const reader = createPortalProductionReader({ client, onClaimDenied: id => deniedClaims.push(id), origin: 'https://ocs.example.invalid', fetchImpl: async (url, options) => { if(new URL(url).pathname.endsWith('/scope')){scopeCalls.push({url,options});return scopeProof(url,scopeCalls.length);}
    calls.push({ url, options }); const next = replies.shift(); assert.ok(next); return typeof next === 'function' ? next() : next; } });
  return { reader, client, calls,scopeCalls,deniedClaims };
}
const wait = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
for (const change of [b => { b.extra = true; }, b => { b.visibility.documents = 'true'; }, b => { b.visibility.externalServices = true; }, b => { b.items[0].id = '../other'; }, b => { b.items.push(b.items[0]); }, b => { b.items[0].documents.push(b.items[0].documents[0]); }, b => { b.items[0].documents[0].version = 0; }, b => { b.nextCursor = 5; }, b => { b.items[0].claimNumber = ''; }]) {
  test('claim page rejects malformed shape or ambiguous scoped reference: '+change.toString(), () => { const b = page(); change(b); assert.throws(() => validatePortalClaimPage(b)); });
}
test('reads are cookie-only and preserve opaque cursor without tenant override', async () => {
  const { reader, calls } = fixture([response(page())]); await reader.readClaims('opaque+/=&');
  assert.equal(new URL(calls[0].url).searchParams.get('cursor'), 'opaque+/=&');
  assert.equal(calls[0].options.credentials, 'same-origin'); assert.equal(calls[0].options.redirect, 'error'); assert.equal(calls[0].options.cache, 'no-store'); assert.equal(calls[0].options.headers, undefined);
});
for (const change of ['logout', 'agency', 'generation', 'new-read', 'invalidate']) test('late claim data discarded after '+change, async () => {
  const late = wait(); const { reader, client } = fixture([() => late.promise, response(page())]); const pending = reader.readClaims();
  if (change === 'logout') client.snapshot.status = 'anonymous';
  if (change === 'agency') client.snapshot.agencyId = 'OTHER';
  if (change === 'generation') client.snapshot.generation += 1;
  if (change === 'new-read') await reader.readClaims();
  if (change === 'invalidate') reader.invalidate();
  late.resolve(response(page())); assert.equal(await pending, null);
});
test('unauthenticated readers cannot initiate API requests', async () => { const { reader, client, calls } = fixture([]); client.snapshot.status = 'anonymous'; await assert.rejects(reader.readClaims()); assert.equal(calls.length, 0); });
test('document download requires current loaded page and server visibility', async () => {
  const b = page(); b.visibility.documents = false; const { reader, calls } = fixture([response(b)]); await reader.readClaims();
  await assert.rejects(reader.download(claimId, documentId, {})); assert.equal(calls.length, 1);
});
test('document references cannot escape published current page', async () => {
  const { reader, calls } = fixture([response(page())]); await reader.readClaims();
  await assert.rejects(reader.download('OTHER', documentId, {})); await assert.rejects(reader.download(claimId, 'OTHER', {})); assert.equal(calls.length, 1);
});
test('valid document download sanitizes filename and uses exact scoped path', async () => {
  const { reader, calls } = fixture([response(page()), new Response('synthetic document')]); await reader.readClaims(); let saved;
  const result = await reader.download(claimId, documentId, { download: async (blob, fileName) => { saved = { text: await blob.text(), fileName }; }, redact: () => assert.fail() });
  assert.equal(result.status, 'downloaded'); assert.deepEqual(saved, { text: 'synthetic document', fileName: '.._synthetic.txt' });
  assert.equal(new URL(calls[1].url).pathname, `/v1/portal/claims/${claimId}/documents/${documentId}/content`);
});
test('logout while document body loads never invokes download', async () => {
  const late = wait(); const content = new Response(); content.blob = () => late.promise;
  const { reader, client } = fixture([response(page()), content]); await reader.readClaims();
  const pending = reader.download(claimId, documentId, { download: () => assert.fail('stale blob'), redact: () => assert.fail() }); await Promise.resolve();
  client.snapshot.generation += 1; reader.invalidate(); late.resolve(new Blob(['synthetic'])); assert.equal((await pending).status, 'stale');
});
for (const status of [401, 403, 404]) test('document denial redacts and invalidates page '+status, async () => {
  const { reader, calls } = fixture([response(page()), new Response(null, { status })]); await reader.readClaims(); let redacted = false;
  assert.equal((await reader.download(claimId, documentId, { download: () => assert.fail(), redact: () => { redacted = true; } })).status, 'denied');
  assert.equal(redacted, true); await assert.rejects(reader.download(claimId, documentId, {})); assert.equal(calls.length, 2);
});
test('HTTP500 download remains an error, never a successful denial', async () => { const { reader } = fixture([response(page()), new Response(null, { status: 500 })]); await reader.readClaims(); await assert.rejects(reader.download(claimId, documentId, { download: () => assert.fail(), redact: () => assert.fail() }), { status: 500 }); });

test('a loaded page from an older authenticated generation cannot initiate a download', async () => {
  const { reader, client, calls } = fixture([response(page())]); await reader.readClaims(); client.snapshot.generation += 1;
  await assert.rejects(reader.download(claimId, documentId, { download: () => assert.fail() })); assert.equal(calls.length, 1);
});

test('workspace scopes exist only for currently loaded claims and are immutable session references', async () => {
  const { reader, client } = fixture([response(page())]);
  assert.equal(reader.captureClaimScope(claimId), null); await reader.readClaims();
  const scope = reader.captureClaimScope(claimId); assert.ok(scope); assert.equal(scope.claimId, claimId);
  assert.ok(Object.isFrozen(scope)); assert.ok(Object.isFrozen(scope.visibility)); assert.equal(reader.captureClaimScope('OTHER'), null);
  assert.equal(reader.claimScopeIsCurrent(scope), true); client.snapshot.generation += 1; assert.equal(reader.claimScopeIsCurrent(scope), false);
});
test('a newly loaded page invalidates a workspace scope even for the same claim', async () => {
  const { reader } = fixture([response(page()), response(page())]); await reader.readClaims();
  const scope = reader.captureClaimScope(claimId); await reader.readClaims(); assert.equal(reader.claimScopeIsCurrent(scope), false);
  assert.equal(reader.claimScopeIsCurrent(reader.captureClaimScope(claimId)), true); reader.invalidate(); assert.equal(reader.captureClaimScope(claimId), null);
});
test('refuses an authorized but delayed claim page if exact linkage was withdrawn before adoption',async()=>{
 const proof=wait(),called=wait(),f=fixture([response(page())],async()=>{called.resolve();return proof.promise;});
 const pending=f.reader.readClaims();await called.promise;proof.resolve(new Response(null,{status:404}));
 await assert.rejects(pending,{status:404,claimScopeUnverified:true});assert.equal(f.reader.captureClaimScope(claimId),null);
 assert.equal(new URL(f.scopeCalls[0].url).pathname,'/v1/portal/claims/'+claimId+'/scope');
 assert.equal(f.scopeCalls[0].options.cache,'no-store');assert.equal(f.scopeCalls[0].options.credentials,'same-origin');
});
test('refuses bytes already read when exact claim authority or visibility is no longer valid',async()=>{
 for(const failure of [new Response(null,{status:404}),response({claimId,visibilityVersion:2})]){
   const f=fixture([response(page()),new Response('sensitive')],(_url,n)=>n===3?failure:response({claimId,visibilityVersion:1}));
   await f.reader.readClaims();let revoked=0;
   const r=await f.reader.download(claimId,documentId,{download:()=>assert.fail(),redact:()=>revoked++});
   assert.equal(revoked,1);assert.equal(r.status,'denied');assert.equal(f.reader.captureClaimScope(claimId),null);
 }
});
test('one new first page restores B after A is withdrawn from an older A+B page without changing session',async()=>{
 const old=page(),other={...old.items[0],id:documentId,claimNumber:'Authorized B',documents:[]};old.items.push(other);
 const fresh={...old,items:[other]},released=wait(),started=wait();
 const h=fixture([response(old),response(fresh)],async url=>{
   if(new URL(url).pathname.includes(claimId)){started.resolve();await released.promise;return new Response(null,{status:404});}
   return response({claimId:documentId,visibilityVersion:1});
 });
 const pending=readPortalPageWithFreshScope(h.reader,'old-cursor',()=>true);await started.promise;released.resolve();const actual=await pending;
 assert.deepEqual(h.deniedClaims,[claimId]);assert.equal(actual.cursor,null);assert.deepEqual(actual.page.items.map(row=>row.id),[documentId]);assert.ok(h.reader.captureClaimScope(documentId));assert.equal(h.reader.captureClaimScope(claimId),null);
 assert.deepEqual(h.calls.map(c=>new URL(c.url).searchParams.get('cursor')),['old-cursor',null]);assert.equal(h.client.snapshot.status,'authenticated');
});
test('a temporary or malformed exact proof stays a read error, leaves authentication intact, and can be retried',async()=>{
 for(const reply of [new Response(null,{status:503}),response({claimId:documentId,visibilityVersion:1})]){
   let temporary=true;const h=fixture([response(page()),response(page())],()=>temporary?reply:response({claimId,visibilityVersion:1}));
   await assert.rejects(readPortalPageWithFreshScope(h.reader,null,()=>true),{claimScopeUnverified:true});assert.equal(h.calls.length,1);assert.deepEqual(h.deniedClaims,[]);
   assert.equal(h.client.snapshot.status,'authenticated');assert.equal(h.reader.captureClaimScope(claimId),null);temporary=false;
   assert.equal((await readPortalPageWithFreshScope(h.reader,null,()=>true)).page.items.length,1);
 }
});
