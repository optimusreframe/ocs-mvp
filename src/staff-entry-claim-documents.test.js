import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaffClaimsWorkspace } from './staff-claims-workspace.js';
import { mountStaffEntryClaimDocuments } from './staff-entry-claim-documents.js';
import { sharedDocument, sharedText, waitShared } from './staff-shared-view-dom-fixture.js';

const agencyId = 'a1111111-1111-4111-8111-111111111111';
const claimId = 'b1111111-1111-4111-8111-111111111111';
const clientId = 'c1111111-1111-4111-8111-111111111111';
const scope = '/v1/claims/' + claimId;
const policy = { claimScope:'assigned_or_created', clientScope:'assigned_or_created', taskScope:'agency_wide',
  documentAccess:'standard_only', noteAccess:'standard_only', mortgageVisibility:'hidden', clientContactVisibility:'hidden' };

function fixture(t, {hold = false, capabilities = ['claims.read', 'documents.read'], listStatus = 200} = {}) {
  const doc = sharedDocument('es');
  const create = doc.createElement.bind(doc);
  doc.createElement = tag => {
    const node = create(tag);
    node.ownerDocument = doc;
    node.removeAttribute = key => { delete node.attrs[key]; };
    return node;
  };
  const listeners = new Map();
  doc.defaultView = {
    addEventListener: (event, fn) => listeners.set(event, fn), removeEventListener: event => listeners.delete(event),
    setInterval: fn => { listeners.set('interval', fn); return 1; }, clearInterval: () => listeners.delete('interval'),
  };
  const target = doc.createElement('div');
  doc.body.append(target);
  const state = { capabilities, claimVersion:2, policyVersion:1, mortgageVisibility:'hidden', documentType:'other', classification:'internal', contextStatus:200,
    status:'metadata_only', scanStatus:'not_uploaded', claimed:true, listStatus, sessionLost:0, claimLost:0, empty:false };
  const entered = Promise.withResolvers(), release = Promise.withResolvers(), calls = [];
  const client = createStaffClaimsWorkspace({ agencyId, async fetchImpl(path, options) {
    assert.equal(options.headers['x-ocs-agency-id'], agencyId);
    assert.equal(options.method ?? 'GET', 'GET');
    calls.push(path);
    const json = (body, status = 200) => ({ status, ok:status === 200, json:async()=>body });
    if (path === '/v1/agency/my-capabilities') return json({role:'adjuster', capabilities:state.capabilities,
      accessPolicy:{...policy, mortgageVisibility:state.mortgageVisibility}, accessPolicyVersion:state.policyVersion});
    if (path === scope) return json({id:claimId, clientId, version:state.claimVersion, policyholderIds:[]}, state.contextStatus);
    const url = new URL(path, 'http://localhost');
    assert.equal(url.pathname, scope + '/documents');
    assert.equal(url.searchParams.get('limit'), '25');
    const page = url.searchParams.get('cursor') ? 2 : 1;
    entered.resolve();
    if (hold) await release.promise;
    return json({ items:state.empty ? [] : [{ id:'d1111111-1111-4111-8111-11111111111' + page, claimId,
      documentType:state.documentType, fileName:'PRIVATE <b>folio ' + page + '</b>.pdf', mediaType:'application/pdf', byteSize:null,
      classification:state.classification, scanStatus:state.scanStatus, status:state.status, visibility:'internal',
      version:1, visibilityRevision:1 }], nextCursor:state.empty || page === 2 ? null : 'second-page' }, state.listStatus);
  }});
  const panel = mountStaffEntryClaimDocuments({target, client, claimId, clientId, role:'adjuster', current:()=>state.claimed,
    t:es=>es, onSessionExpired(){ state.sessionLost++; }, onClaimAccessLost(){ state.claimLost++; }});
  t.after(() => { release.resolve(); panel.dispose(); });
  return { doc, target, panel, state, listeners, calls, entered:entered.promise, release:release.resolve,
    text:()=>sharedText(target), button:label=>target.querySelectorAll('button').find(node=>node.textContent===label) };
}

test('document pages resolve the selected claim and permissions on both sides of every list read', async t => {
  const f = fixture(t);
  await waitShared(()=>f.button('Página siguiente'));
  assert.match(f.text(), /PRIVATE <b>folio 1<\/b>.pdf · Solo metadatos/);
  assert.equal(f.target.querySelectorAll('b').length, 0);
  assert.deepEqual(f.calls, ['/v1/agency/my-capabilities',scope,scope+'/documents?limit=25',scope,'/v1/agency/my-capabilities']);
  const next = f.button('Página siguiente');
  next.events.click();
  await waitShared(()=>f.button('Página anterior'));
  assert.match(f.text(), /folio 2/);
  assert.doesNotMatch(f.text(), /folio 1/);
  const before = f.calls.length;
  next.events.click();
  assert.equal(f.calls.length, before);
  assert.ok(f.calls.includes(scope+'/documents?limit=25&cursor=second-page'));
  f.button('Página anterior').events.click();
  await waitShared(()=>f.button('Página siguiente'));
  assert.match(f.text(), /Página 1/);
});

test('missing document permission and restricted metadata under standard policy stay private', async t => {
  const f = fixture(t, {capabilities:['claims.read']});
  await waitShared(()=>f.button('Volver a consultar'));
  assert.deepEqual(f.calls, ['/v1/agency/my-capabilities']);
  f.state.capabilities.push('documents.read');
  f.state.classification = 'restricted';
  f.button('Volver a consultar').events.click();
  await waitShared(()=>f.button('Volver a consultar'));
  assert.doesNotMatch(f.text(), /PRIVATE/);
  assert.equal(f.state.claimLost, 0);
});

for (const scenario of ['revoked document', 'revoked claim', 'policy version', 'claim version', 'claim inaccessible', 'expired session', 'disposed']) {
  test('held document page cannot render after ' + scenario, async t => {
    const f = fixture(t, {hold:true});
    await f.entered;
    if (scenario === 'revoked document') f.state.capabilities = ['claims.read'];
    if (scenario === 'revoked claim') f.state.capabilities = ['documents.read'];
    if (scenario === 'policy version') f.state.policyVersion++;
    if (scenario === 'claim version') f.state.claimVersion++;
    if (scenario === 'claim inaccessible') f.state.contextStatus = 404;
    if (scenario === 'expired session') f.state.contextStatus = 401;
    if (scenario === 'disposed') f.panel.dispose();
    f.release();
    if (scenario === 'disposed') await new Promise(resolve=>setImmediate(resolve));
    else await waitShared(()=>f.state.claimLost || f.state.sessionLost || f.button('Volver a consultar'));
    assert.doesNotMatch(f.text(), /PRIVATE/);
    assert.equal(f.state.claimLost, Number(['revoked claim','claim inaccessible'].includes(scenario)));
    assert.equal(f.state.sessionLost, Number(scenario === 'expired session'));
  });
}

test('visible document metadata is withdrawn on revalidation and an empty authorized page can be reread', async t => {
  const f = fixture(t);
  await waitShared(()=>f.button('Página siguiente'));
  const old = f.button('Página siguiente');
  f.state.capabilities = ['claims.read'];
  f.listeners.get('interval')();
  await waitShared(()=>f.button('Volver a consultar'));
  assert.doesNotMatch(f.text(), /PRIVATE/);
  const calls = f.calls.length;
  old.events.click();
  assert.equal(f.calls.length, calls);
  f.state.capabilities.push('documents.read');
  f.state.empty = true;
  f.button('Volver a consultar').events.click();
  await waitShared(()=>f.button('Actualizar documentos'));
  assert.match(f.text(), /No hay documentos/);
  assert.equal(f.button('Página siguiente'), undefined);
  f.panel.dispose();
  assert.equal(f.listeners.size, 0);
  assert.equal(f.target.childNodes.length, 0);
});

test('Mortgage read visibility admits an authorized policy source for a read-only member', async t => {
  const f = fixture(t, {hold:true});
  await f.entered;
  f.state.documentType = 'policy_source';
  f.release();
  await waitShared(()=>f.button('Volver a consultar'));
  assert.doesNotMatch(f.text(), /PRIVATE/);
  f.state.mortgageVisibility = 'visible';
  f.state.policyVersion++;
  f.button('Volver a consultar').events.click();
  await waitShared(()=>f.button('Página siguiente'));
  assert.match(f.text(), /PRIVATE/);
});

test('changing the claim version retires the controls for a previously verified document page', async t=>{
  const f=fixture(t);
  await waitShared(()=>f.button('Página siguiente'));
  const next=f.button('Página siguiente');
  f.state.claimVersion++;
  f.listeners.get('interval')();
  await waitShared(()=>f.button('Página siguiente')!==next);
  const reads=f.calls.length;
  next.events.click();
  assert.equal(f.calls.length,reads);
});

test('a rejected quarantined file shows its scan decision without offering download or publication', async t=>{
  const f=fixture(t,{hold:true,capabilities:['claims.read','documents.read','documents.publish','clients.read']});
  await f.entered;
  f.state.status='quarantined';f.state.scanStatus='rejected';f.state.classification='customer_shareable';
  f.release();
  await waitShared(()=>f.button('Página siguiente'));
  assert.match(f.text(),/Rechazado por el escáner/);
  assert.equal(f.button('Descargar archivo'),undefined);
  assert.equal(f.button('Configurar acceso al portal'),undefined);
});
