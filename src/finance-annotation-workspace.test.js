import test from 'node:test';
import assert from 'node:assert/strict';
import { saveFinanceAnnotationDialog } from './finance-annotation-workspace.js';

function makeWorkspace() {
  const formStatus = { textContent: '' };
  const saveButton = { disabled: false, textContent: 'Guardar anotación' };
  const form = {
    dataset: { sourceRowId: '82222222-2222-4222-8222-222222222222', version: '0' },
    elements: {
      claimId: { value: '', focus() {} },
      status: { value: 'pending' },
      note: { value: 'Nota local', trim() { return this.value.trim(); }, focus() {} },
    },
    querySelector(selector) {
      return selector === '[data-finance-form-status]' ? formStatus
        : selector === '[data-finance-save]' ? saveButton : null;
    },
  };
  const dialog = {
    closed: false,
    querySelector: (selector) => selector === '[data-finance-form]' ? form : null,
    close() { this.closed = true; },
  };
  const mirror = {
    mode: 'api',
    items: [{ id: form.dataset.sourceRowId, sourceVersion: 'sheet-v1' }],
    pendingAnnotationAttempt: null,
    pendingAnnotationUncertain: false,
  };
  return { dialog, form, formStatus, mirror, saveButton, document: { getElementById: () => dialog } };
}

test('confirmed annotation from a stale actor context clears only its attempt and closes its dialog', async () => {
  const workspace = makeWorkspace();
  let actor = 'admin-a';
  const saved = await saveFinanceAnnotationDialog({
    ...workspace,
    actor,
    agencyId: 'agency-demo',
    currentActor: () => actor,
    currentAgencyId: () => 'agency-demo',
    request: async () => {
      actor = 'accounting-a';
      return { ok: true, status: 200, json: async () => ({}) };
    },
    errorMessage: (status) => `Error ${status}`,
    onSaved: async () => assert.fail('stale result must not reload the new actor workspace'),
  });

  assert.equal(saved, false);
  assert.equal(workspace.dialog.closed, true);
  assert.equal(workspace.saveButton.disabled, false);
  assert.equal(workspace.mirror.pendingAnnotationAttempt, null);
  assert.equal(workspace.mirror.pendingAnnotationUncertain, false);
  assert.equal(workspace.form.dataset.financeAttemptKey, undefined);
});

test('uncertain annotation failure after a context switch keeps the idempotent retry but closes the stale dialog', async () => {
  const workspace = makeWorkspace();
  let actor = 'admin-a';
  const saved = await saveFinanceAnnotationDialog({
    ...workspace,
    actor,
    agencyId: 'agency-demo',
    currentActor: () => actor,
    currentAgencyId: () => 'agency-demo',
    request: async () => {
      actor = 'accounting-a';
      throw new Error('transport lost');
    },
    errorMessage: (status) => `Error ${status}`,
    onSaved: async () => assert.fail('uncertain failure must not reload another actor workspace'),
  });

  assert.equal(saved, false);
  assert.equal(workspace.dialog.closed, true);
  assert.equal(workspace.saveButton.disabled, false);
  assert.equal(workspace.mirror.pendingAnnotationAttempt?.actor, 'admin-a');
  assert.equal(workspace.mirror.pendingAnnotationUncertain, true);
  assert.equal(workspace.form.dataset.financeAttemptKey, undefined);
});

test('a role switch away and back invalidates an otherwise matching late response', async () => {
  const workspace = makeWorkspace();
  let contextRevision = 0;
  const saved = await saveFinanceAnnotationDialog({
    ...workspace,
    actor: 'admin-a',
    agencyId: 'agency-demo',
    currentContextToken: () => contextRevision,
    request: async () => {
      contextRevision += 1;
      contextRevision += 1;
      return { ok: true, status: 200, json: async () => ({}) };
    },
    errorMessage: (status) => `Error ${status}`,
    onSaved: async () => assert.fail('a response from the prior role context must not update the reopened view'),
  });

  assert.equal(saved, false);
  assert.equal(workspace.dialog.closed, true);
  assert.equal(workspace.mirror.pendingAnnotationAttempt, null);
  assert.equal(workspace.mirror.pendingAnnotationUncertain, false);
});

test('dialog saves the identity captured at review when the current item has been replaced', async () => {
 const workspace=makeWorkspace(),reviewed='a1111111-1111-4111-8111-111111111111',replacement='b1111111-1111-4111-8111-111111111111';workspace.form.dataset.version='1';workspace.form.dataset.annotationId=reviewed;workspace.mirror.items[0].annotation={id:replacement,version:1};let sent;
 const saved=await saveFinanceAnnotationDialog({...workspace,actor:'admin-a',agencyId:'agency-demo',request:async(_path,options)=>{sent=options;return{ok:true,status:200,json:async()=>({})};},errorMessage:status=>'Error '+status,onSaved:async()=>{}});
 assert.equal(saved,true);assert.equal(sent.headers['if-ocs-finance-annotation-id'],reviewed);
});
