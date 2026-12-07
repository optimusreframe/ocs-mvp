import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedDocument, sharedText } from './staff-shared-view-dom-fixture.js';
import { mountStaffEntryDocumentPublication } from './staff-entry-document-publication.js';

function fixture(patch = {}) {
  const doc = sharedDocument('es'), target = doc.createElement('li');
  target.ownerDocument = doc; doc.body.append(target);
  const row = {id:'doc', claimId:'claim', version:1, visibilityRevision:2, visibility:'internal', policyholderId:null,
    documentType:'other', classification:'customer_shareable', status:'available_internal', scanStatus:'clean', ...patch};
  const caps = ['documents.publish','clients.read','documents.read','claims.read'];
  const state = {role:'admin', capabilities:caps, revision:2, writes:[], reads:0, refresh:0, active:true};
  const client = {
    async readCapabilitiesSnapshot() {return state;},
    async readClaimDocumentContext() {return {claimId:'claim',clientId:'client',policyholderIds:['linked'],version:1};},
    async readClaimDocument() {return {...row,visibilityRevision:state.revision};},
    async readPolicyholders(_, {cursor}) {state.reads++; return cursor
      ? {items:[{id:'linked',displayName:'Titular sintético',status:'active'}],nextCursor:null}
      : {items:[{id:'other',displayName:'Persona ajena',status:'active'}],nextCursor:'page2'};},
    async setClaimDocumentPublication(...args) {state.writes.push(args); if (state.lost) throw Error('ack lost');},
  };
  mountStaffEntryDocumentPublication({target,client,row,claimId:'claim',clientId:'client',role:'admin',capabilities:caps,
    current:()=>state.active,refresh:()=>{state.refresh++;},t:es=>es});
  return {target,state,button:label=>target.querySelectorAll('button').find(el=>el.textContent===label),
    async click(label){await this.button(label).events.click();}};
}

test('publishing requires explicit selection on a linked active page and confirmation',async()=>{
  const f=fixture();
  await f.click('Configurar acceso al portal'); await f.click('Más titulares');
  assert.doesNotMatch(sharedText(f.target),/Persona ajena/);
  await f.click('Confirmar acceso del titular'); assert.equal(f.state.writes.length,0);
  f.target.querySelectorAll('select')[0].value='linked';
  await f.click('Confirmar acceso del titular');
  assert.deepEqual(f.state.writes[0][2],{policyholderId:'linked',confirmed:true,visibility:'customer'});
  assert.equal(f.state.refresh,1);
});
test('revocation uses previous recipient and uncertain acknowledgement only enables a read',async()=>{
  const f=fixture({visibility:'customer',policyholderId:'old'});
  f.state.lost=true;
  await f.click('Quitar acceso al portal'); await f.click('Confirmar retirada de acceso');
  assert.equal(f.state.reads,0); assert.equal(f.state.writes[0][2].policyholderId,'old');
  assert.equal(f.button('Confirmar retirada de acceso'),undefined);
  await f.click('Consultar documento'); assert.equal(f.state.refresh,1); assert.equal(f.state.writes.length,1);
});
test('changed revision or permission suppresses the pending write',async()=>{
  for(const change of [s=>{s.revision++;},s=>{s.capabilities=[];}]){
    const f=fixture({visibility:'customer',policyholderId:'old'});
    await f.click('Quitar acceso al portal'); change(f.state); await f.click('Confirmar retirada de acceso');
    assert.equal(f.state.writes.length,0); assert.ok(f.button('Consultar documento'));
  }
  for (const patch of [{scanStatus:'pending'},{classification:'internal'},{documentType:'generated_template'}]) {
    assert.equal(fixture(patch).target.querySelectorAll('button').length,0);
  }
});
