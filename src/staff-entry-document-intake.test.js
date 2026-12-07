import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStaffEntryDocumentIntake } from './staff-entry-document-intake.js';
import { createStaffClaimsWorkspace } from './staff-claims-workspace.js';
import { sharedDocument, sharedText, waitShared } from './staff-shared-view-dom-fixture.js';
import { operationStorage } from './task-operation-coordination-test-fixture.js';

const agencyId = 'a1111111-1111-4111-8111-111111111111', membershipId = 'a1111111-1111-4111-8111-111111111114';
const claimId = 'b1111111-1111-4111-8111-111111111111', clientId = 'c1111111-1111-4111-8111-111111111111';
const documentId = 'd1111111-1111-4111-8111-111111111111', scope = '/v1/claims/' + claimId;
function fixture(t, mortgageVisibility = 'hidden') {
  const auth = {mode:'workspace-unavailable', selectedAgency:{agencyId, membershipId, role:'adjuster'}};
  const doc = sharedDocument('es'), target = doc.createElement('div');
  target.ownerDocument = doc;
  doc.body.append(target);
  const storage = operationStorage(), requests = [], saved = [], errors = [];
  const state = {loss:false, proof:'unknown', permission:['claims.read','documents.read','documents.write'],
    policy:{claimScope:'agency_wide', clientScope:'agency_wide', taskScope:'agency_wide', documentAccess:'all',
      mortgageVisibility, clientContactVisibility:'hidden', noteAccess:'standard_only'}, reads:0 };
  let record, key;
  const client = createStaffClaimsWorkspace({agencyId, async fetchImpl(path, options) {
    const method = options.method ?? 'GET';
    requests.push([method,path]);
    assert.equal(options.headers['x-ocs-agency-id'], agencyId);
    const json = (raw, status=200) => new Response(JSON.stringify(raw), {status, headers:{'content-type':'application/json'}});
    if (path === '/v1/agency/my-capabilities') return json({role:'adjuster', capabilities:state.permission,
      accessPolicy:state.policy, accessPolicyVersion:1});
    if (path === scope) return json({id:claimId, clientId, version:2, policyholderIds:[]});
    if (path === scope+'/documents' && method === 'POST') {
      const payload = JSON.parse(options.body);
      state.postedClassification = payload.classification;
      assert.deepEqual(Object.keys(payload).sort(), ['byteSize','classification','documentType','fileName','mediaType']);
      key = options.headers['idempotency-key'];
      assert.match(key,/^[\da-f-]{36}$/);
      state.proof = state.loss === 'never-admitted' ? 'unknown' : 'created';
      record = {id:documentId, claimId, ...payload, status:'metadata_only', scanStatus:'not_uploaded', visibility:'internal',
        policyholderId:null, templateSource:null, version:1, visibilityRevision:1,
        createdAt:'2026-11-01T00:00:00Z', updatedAt:'2026-11-01T00:00:00Z'};
      if (state.loss) throw Error('Uncertain transport');
      return json(record,201);
    }
    if (path === scope+'/document-creation-intent' || path === scope+'/document-creation-intent/cancel') {
      assert.equal(options.headers['idempotency-key'], key);
      if (path.endsWith('/cancel') && state.proof === 'unknown') state.proof = 'cancelled';
      return json({claimId, state:state.proof, documentId:state.proof === 'created' ? documentId : null});
    }
    if (path === scope+'/documents/'+documentId) return json(record);
    throw Error('Unexpected transport');
  }});
  let view;
  function mount() {
    view?.dispose();
    view = mountStaffEntryDocumentIntake({target, client, claimId, clientId, role:'adjuster', getContext:()=>auth,
      getStorage:()=>storage, policy:{write:state.permission.includes('documents.write'), mortgageVisibility:state.policy.mortgageVisibility},
      t:(es)=>es, current:()=>true, onSaved:()=>saved.push(documentId), onSessionExpired:()=>errors.push('session'),
      onClaimAccessLost:()=>errors.push('claim'), onReadDenied:()=>errors.push('read')});
  }
  const button = action => target.querySelectorAll('button').find(node=>node.dataset.staffDocumentIntake===action);
  function click(action) { const node=button(action); assert.ok(node && !node.disabled, action); node.events.click(); }
  async function review(type='estimate', classification='internal') {
    click('open');
    target.querySelectorAll('select')[0].value = type;
    target.querySelectorAll('select')[1].value = classification;
    target.querySelectorAll('input')[0].files = [{
      name:'PRIVATE synthetic.pdf', type:'application/pdf', size:32,
      arrayBuffer(){state.reads++; throw Error('File bytes must stay on the device');},
    }];
    click('review');
    await waitShared(()=>button('confirm') && !button('confirm').disabled);
  }
  mount();
  t.after(()=>view.dispose());
  return {state, target, requests, saved, errors, storage, button, click, review, mount,
    text:()=>sharedText(target), creates:()=>requests.filter(([method,path])=>method==='POST' && path===scope+'/documents')};
}

test('explicit review posts only internal metadata once and verifies the receipt using the real SDK', async t => {
  const h = fixture(t);
  await h.review();
  assert.equal(h.creates().length,0);
  assert.match(h.text(), /PRIVATE synthetic.pdf · Estimado · application\/pdf · 32 bytes/);
  const detached = h.button('confirm');
  h.click('confirm');
  detached.events.click();
  await waitShared(()=>h.saved.length===1);
  assert.match(h.text(), /Registro confirmado/);
  assert.equal(h.creates().length,1);
  assert.equal(h.state.postedClassification,'internal');
  assert.equal(h.state.reads,0);
  assert.equal(h.storage.length,0);
  assert.deepEqual(h.errors,[]);
});

test('mortgage type is hidden by policy and loss after review prevents metadata dispatch', async t => {
  const h = fixture(t);
  h.click('open');
  assert.ok(!h.target.querySelectorAll('option').some(option=>option.value==='mortgage_statement'));
  h.state.policy.mortgageVisibility = 'visible';
  h.mount();
  await h.review('mortgage_statement');
  h.state.policy.mortgageVisibility = 'hidden';
  h.click('confirm');
  await waitShared(()=>h.errors.includes('read'));
  assert.equal(h.creates().length,0);
  assert.equal(h.storage.length,0);
});

test('lost acknowledgement is recovered read-only after remount without resending metadata or bytes', async t => {
  const h = fixture(t);
  h.state.loss = true;
  await h.review();
  h.click('confirm');
  await waitShared(()=>h.button('recover')&&!h.button('recover').disabled);
  assert.equal(h.storage.length,1);
  assert.doesNotMatch(JSON.stringify([...h.storage.map.values()]), /PRIVATE synthetic|application\/pdf/);
  h.state.permission = ['claims.read','documents.read'];
  h.mount();
  assert.equal(h.button('open'),undefined);
  assert.equal(h.button('cancel'),undefined);
  h.click('recover');
  await waitShared(()=>h.saved.length===1);
  assert.equal(h.creates().length,1);
  assert.equal(h.state.postedClassification,'internal');
  assert.equal(h.state.reads,0);
  assert.equal(h.storage.length,0);
});

test('unknown intent survives read and requires a second explicit cancellation action', async t => {
  const h = fixture(t);
  h.state.loss = 'never-admitted';
  await h.review();
  h.click('confirm');
  await waitShared(()=>h.button('recover')&&!h.button('recover').disabled);
  h.click('recover');
  await waitShared(()=>h.button('cancel')&&!h.button('cancel').disabled);
  assert.equal(h.storage.length,1);
  h.click('cancel');
  await waitShared(()=>h.button('confirm-cancel')&&!h.button('confirm-cancel').disabled);
  assert.equal(h.requests.some(([,path])=>path.endsWith('/cancel')),false);
  h.click('confirm-cancel');
  await waitShared(()=>h.storage.length===0);
  assert.match(h.text(),/cancelación/);
  assert.equal(h.creates().length,1);
  assert.equal(h.saved.length,0);
});


test('shareable classification requires explicit review and the registered document stays internal', async t => {
  const h=fixture(t);
  await h.review('other','customer_shareable');
  assert.match(h.text(),/Clasificación compartible con el titular/);
  assert.equal(h.creates().length,0);
  h.click('confirm');
  await waitShared(()=>h.saved.length===1);
  assert.equal(h.state.postedClassification,'customer_shareable');
  assert.equal(h.requests.some(([,path])=>path.includes('/publication')),false);
});
