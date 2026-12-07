import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStaffEntryClaimTasks } from './staff-entry-claim-tasks.js';
import { sourceDocument } from './staff-document-source-test-fixture.js';
import { sharedText, waitShared, flushShared } from './staff-shared-view-dom-fixture.js';

const claimId = '61111111-1111-4111-8111-111111111111', clientId = '21111111-1111-4111-8111-111111111111';
const task = {
  id: '81111111-1111-4111-8111-111111111111', claimId, clientId: null, title: 'PRIVATE <b>claim task</b>',
  status: 'open', priority: 'normal', version: 1, assigneeMembershipId: null, dueAt: null, checklistRequired: false,
};
function setup(t, configure = () => {}, initialTaskId=null) {
  const doc = sourceDocument('en'), target = doc.createElement('div');
  target.ownerDocument = doc;
  doc.body.append(target);
  const hooks = {};
  const state = { caps: ['tasks.read','claims.read'], taskScope: 'assigned_or_created', expired: 0, claimLost: 0 };
  const listCalls = [];
  const client = {
    async readCapabilitiesSnapshot() { return { role: 'adjuster', capabilities: state.caps, accessPolicyVersion: 1, accessPolicy: { claimScope: 'assigned_or_created', taskScope: state.taskScope } }; },
    async read(id, expectedClient) {
      assert.equal(id, claimId); assert.equal(expectedClient, clientId);
      if (hooks.parent) return hooks.parent();
      return { id, clientId, version: 1 };
    },
    async readTasks(id, options) {
      assert.equal(id, claimId); listCalls.push(options.cursor);
      if (hooks.list) return hooks.list(options.cursor);
      return { items: [task], nextCursor: null };
    },
    async readTask(id) { assert.equal(id, task.id); return hooks.detail ? hooks.detail() : task; },
  };
  configure(hooks, state);
  const handle = mountStaffEntryClaimTasks({ target, client, claimId, clientId, initialTaskId, role: 'adjuster', current: () => true, t: (es,en) => en,
    onSessionExpired: () => state.expired++, onClaimAccessLost: () => state.claimLost++ });
  t.after(handle.dispose);
  const buttons = () => doc.body.querySelectorAll('button');
  return { doc, hooks, state, handle, listCalls, text: () => sharedText(target),
    button: label => buttons().find(b => b.textContent === label), ready: () => waitShared(() => buttons().length > 0) };
}

test('Claim task pagination rereads each page and opens the current status from a scoped detail response', async t => {
  const next = { ...task, id: '91111111-1111-4111-8111-111111111111', title: 'Second synthetic task' };
  const f = setup(t, hooks => { hooks.list = cursor => cursor ? { items: [next], nextCursor: null } : { items: [task], nextCursor: 'page-two' }; });
  await f.ready();
  const stale = f.button(task.title);
  f.button('Next page').events.click();
  await f.ready();
  assert.ok(f.button(next.title)); assert.equal(f.button(task.title), undefined);
  stale.events.click(); assert.deepEqual(f.listCalls, [null, 'page-two']);
  f.button('Previous page').events.click(); await f.ready();
  f.hooks.detail = () => ({ ...task, status: 'done', version: 2 });
  f.button(task.title).events.click(); await f.ready();
  assert.match(f.text(), /Completed/); assert.match(f.text(), /Unassigned/);
  assert.equal(f.doc.body.querySelectorAll('b').length, 0);
  f.button('Back to tasks').events.click(); await f.ready();
  assert.deepEqual(f.listCalls, [null, 'page-two', null, null]);
});

test('Changing task scope or withdrawing tasks.read during a response clears private rows', async t => {
  const f = setup(t);
  await f.ready();
  f.hooks.list = () => { f.state.taskScope = 'agency_wide'; return { items: [task], nextCursor: null }; };
  f.button('Refresh tasks').events.click(); await f.ready();
  assert.doesNotMatch(f.text(), /PRIVATE/);
  assert.match(f.text(), /could not be verified/);
  f.hooks.list = () => { f.state.caps = ['claims.read']; return { items: [task], nextCursor: null }; };
  f.button('Retry').events.click(); await f.ready();
  assert.doesNotMatch(f.text(), /PRIVATE/); assert.match(f.text(), /no longer available/);
  assert.equal(f.state.claimLost, 0);
});

test('Claim withdrawal and session expiry retire the panel and notify the owning summary', async t => {
  for (const status of [401, 404]) {
    const f = setup(t);
    await f.ready();
    const open = f.button(task.title);
    f.hooks.parent = () => { throw Object.assign(Error('PRIVATE error'), { status }); };
    open.events.click(); await waitShared(() => f.state.expired + f.state.claimLost === 1);
    assert.equal(f.text().trim(), ''); assert.equal(f.state.expired, status === 401 ? 1 : 0);
    open.events.click(); assert.equal(f.state.expired + f.state.claimLost, 1);
  }
});

test('Foreign task detail and cycling pagination expose only a recoverable read error', async t => {
  const f = setup(t, hooks => { hooks.list = () => ({ items: [task], nextCursor: 'repeat' }); });
  await f.ready();
  f.button('Next page').events.click(); await f.ready();
  assert.match(f.text(), /could not be verified/); assert.doesNotMatch(f.text(), /PRIVATE/);
  f.button('Retry').events.click(); await f.ready();
  f.hooks.detail = () => ({ ...task, claimId: task.id });
  f.button(task.title).events.click(); await f.ready();
  assert.match(f.text(), /could not be verified/); assert.doesNotMatch(f.text(), /PRIVATE/);
});

test('Disposing a held task read prevents later publication and detached actions', async t => {
  let release;
  const f = setup(t, hooks => { hooks.list = () => new Promise(resolve => { release = resolve; }); });
  await waitShared(() => release);
  f.handle.dispose();
  release({ items: [task], nextCursor: null }); await flushShared();
  assert.equal(f.text().trim(), '');
});


test('Home task reference opens its scoped detail without listing and preserves deliberate focus changes during loading',async t=>{
  for(const external of [false,true]){
    let release;const held=new Promise(resolve=>{release=resolve;});
    const f=setup(t,hooks=>{hooks.detail=()=>held;},task.id);
    const outside=f.doc.createElement('button');f.doc.body.append(outside);
    if(external){f.doc.emit('keydown',outside);outside.focus();}
    release(task);await waitShared(()=>f.doc.body.querySelectorAll('h4').length===1);
    assert.deepEqual(f.listCalls,[]);assert.equal(f.doc.activeElement,external?outside:f.doc.body.querySelectorAll('h4')[0]);
  }
});
