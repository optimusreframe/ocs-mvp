import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaffAgencyBrandingAdmin } from './staff-agency-branding-admin.js';
import { SharedTestElement, sharedDocument, sharedText, flushShared } from './staff-shared-view-dom-fixture.js';
const id = n => 'd2319000-0000-4000-8000-' + String(n).padStart(12, '0');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const failure = status => Object.assign(Error('Synthetic denied'), { status });
async function fixture(t, { holdRead = false, editorOptions = {} } = {}) {
  const previous = { document: globalThis.document, Element: globalThis.Element };
  const doc = sharedDocument(); doc.getElementById = () => null;
  const create = doc.createElement.bind(doc); doc.createElement = tag => { const node = create(tag); node.querySelector = selector => node.querySelectorAll(selector)[0] ?? null; return node; };
  globalThis.document = doc; globalThis.Element = SharedTestElement;
  t.after(() => Object.assign(globalThis, previous));
  let auth = { mode: 'workspace-unavailable', selectedAgency: { agencyId: id(1), membershipId: id(2), role: 'agency_admin' } };
  const profile = { id: id(1), displayName: 'Synthetic agency', settingsVersion: 1, companyProfile: { legalName: 'PRIVATE synthetic legal name', contactEmail: 'private@example.invalid', contactPhone: null, city: null, website: null, licensedStates: null, brandColor: '#2857C5' } };
  const read = deferred(); let readCalls = 0, writes = 0, saved = 0, denied = 0, lastPayload = null; const hooks = {};
  const client = { readCapabilitiesSnapshot: async () => hooks.caps ? hooks.caps() : { role: 'agency_admin', capabilities: ['agency.access.manage'] }, readAgencyProfile: async () => { readCalls++; return hooks.read ? hooks.read() : holdRead ? read.promise : structuredClone(profile); }, updateAgencyProfile: async (_version, payload) => { writes++; lastPayload = structuredClone(payload); return hooks.save ? hooks.save(payload) : { ...structuredClone(profile), settingsVersion: 2, displayName:payload.displayName, companyProfile: Object.fromEntries(Object.entries(payload).filter(([k])=>k!=='displayName')) }; } };
  const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},oldStorage=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:storage});t.after(()=>{if(oldStorage)Object.defineProperty(globalThis,'sessionStorage',oldStorage);else delete globalThis.sessionStorage;});
  client.readAgencyLogoContext=async()=>({agencyId:id(1),actorId:id(4),membershipId:id(2),role:'agency_admin'});
  client.agencyProfile=async()=>({prepare:(version,fields)=>({reference:{agencyId:id(1),actorId:id(4),membershipId:id(2),key:crypto.randomUUID(),version},fields}),send:async cap=>({profile:await client.updateAgencyProfile(cap.reference.version,cap.fields),outcome:{version:cap.reference.version,state:'committed'}}),lookup:async ref=>({version:ref.version,state:hooks.outcome??'unknown'}),cancel:async ref=>({version:ref.version,state:'cancelled'}),dispose(){}});
  const editor = createStaffAgencyBrandingAdmin({ client, getContext: () => auth, onRead: (row,proof) => hooks.onRead ? hooks.onRead(row,proof) : true, onDenied: (error,proof) => hooks.onDenied?.(error,proof), onSaved: async (row,proof) => { saved++; return hooks.onSaved ? hooks.onSaved(row,proof) : true; }, onAuthError: async () => { denied++; }, ...editorOptions });
  const host = doc.createElement('div'); doc.body.append(host); editor.mount(host); await flushShared();
  const inputs = () => host.querySelectorAll('input');
  const edit = (value = 'PRIVATE changed draft') => { const input = inputs().find(n => n.name === 'legalName'); input.value = value; input.events.input(); };
  const submit = () => host.querySelectorAll('form')[0].events.submit({ preventDefault() {} });
  const cancel=async()=>{host.querySelectorAll('button').find(n=>n.dataset.agencyProfileRecoveryAction==='cancel').events.click();await flushShared();await flushShared();};
  return { cancel, values, editor, host, hooks, profile, read, inputs, edit, submit, remount: () => editor.mount(host), writes: () => writes, lastPayload: () => lastPayload, saved: () => saved, denied: () => denied, readCalls: () => readCalls, change: (key, value) => { auth = key === 'session' ? { ...auth, selectedAgency: { ...auth.selectedAgency } } : { ...auth, selectedAgency: { ...auth.selectedAgency, [key]: value } }; }, sameOwnerProfileRefresh: () => { auth = { ...auth, agencyProfile: {} }; } };
}
for (const status of [401, 403, 404]) test(`branding clears private profile and controls after operation denial ${status}`, async t => {
  const f = await fixture(t); f.edit(); const retiredInput = f.inputs().find(n => n.name === 'legalName'); f.hooks.save = async () => { throw failure(status); };
  await f.submit(); assert.equal(retiredInput.value, ''); assert.equal(f.inputs().length, 0); assert.doesNotMatch(sharedText(f.host), /PRIVATE|private@example/); assert.equal(f.saved(), 0);
});
test('branding drops a late read after membership/session ownership changes', async t => {
  const f = await fixture(t, { holdRead: true }); f.change('membershipId', id(3)); f.read.resolve(f.profile); await flushShared();
  assert.equal(f.inputs().length, 0); assert.doesNotMatch(sharedText(f.host), /PRIVATE/);
});
test('branding discards a late profile body after the current management capability is revoked', async t => {
  const f = await fixture(t, { holdRead: true });
  f.hooks.caps = async () => ({ role: 'agency_admin', capabilities: [] });
  f.read.resolve(f.profile);
  await flushShared(); await flushShared();
  assert.equal(f.inputs().length, 0);
  assert.doesNotMatch(sharedText(f.host), /PRIVATE|private@example/);
});
test('branding suppresses late committed response and callback after session replacement', async t => {
  const f = await fixture(t); const gate = deferred(); f.edit(); f.hooks.save = () => gate.promise; const pending = f.submit(); await flushShared(); f.change('session'); gate.resolve({ ...f.profile, settingsVersion: 2 }); await pending;
  assert.equal(f.saved(), 0); assert.equal(f.inputs().length, 0); assert.doesNotMatch(sharedText(f.host), /PRIVATE/);
});
test('branding revalidates revoked capability before sending and does not silently restore private form', async t => {
  const f = await fixture(t); f.edit(); f.hooks.caps = async () => ({ role: 'agency_admin', capabilities: [] }); await f.submit();
  assert.equal(f.writes(), 0); assert.equal(f.inputs().length, 0); assert.doesNotMatch(sharedText(f.host), /PRIVATE/);
});
test('branding dispose retires captured controls and late operations without affecting another host', async t => {
  const f = await fixture(t); f.edit(); const oldForm = f.host.querySelectorAll('form')[0]; assert.equal(typeof f.editor.dispose, 'function'); f.editor.dispose();
  await oldForm.events.submit({ preventDefault() {} }); assert.equal(f.writes(), 0); assert.equal(f.inputs().length, 0);
});
test('same-owner profile refresh still allows one save and explicit conflict preserves local draft', async t => {
  const f = await fixture(t); f.edit(); f.sameOwnerProfileRefresh(); await f.submit(); assert.equal(f.writes(), 1); assert.equal(f.saved(), 1);
  f.edit('PRIVATE conflict draft'); f.hooks.save = async () => { throw failure(412); }; await f.submit(); assert.ok(f.inputs().some(n => n.value === 'PRIVATE conflict draft')); await f.cancel(); assert.ok(f.readCalls() >= 2);
});

test('branding owner changed while capabilities are pending sends no profile PATCH', async t => {
  const f = await fixture(t); f.edit(); const gate = deferred(); f.hooks.caps = () => gate.promise; const pending = f.submit(); await flushShared(); f.change('role', 'adjuster'); gate.resolve({ role: 'agency_admin', capabilities: ['agency.access.manage'] }); await pending;
  assert.equal(f.writes(), 0); assert.equal(f.inputs().length, 0); assert.equal(f.saved(), 0);
});
test('branding conflict followed by denied reread clears both saved profile and unsent draft', async t => {
  const f = await fixture(t); f.edit(); f.hooks.save = async () => { throw failure(412); }; f.hooks.read = async () => { throw failure(403); }; await f.submit(); await f.cancel();
  assert.equal(f.inputs().length, 0); assert.doesNotMatch(sharedText(f.host), /PRIVATE/); assert.equal(f.saved(), 0);
});
test('branding conflict with unavailable reread has no writable stale version until explicit successful read', async t => {
  const f = await fixture(t); f.edit(); f.hooks.save = async () => { throw failure(412); }; f.hooks.read = async () => { throw failure(503); }; await f.submit(); await f.cancel();
  assert.equal(f.inputs().length, 0); assert.equal(f.writes(), 1); f.hooks.read = async () => ({ ...f.profile, settingsVersion: 7 }); await f.editor.reload();
  assert.ok(f.inputs().some(n => n.value === 'PRIVATE changed draft')); assert.match(sharedText(f.host), /versión 7/); assert.equal(f.writes(), 1);
});

test('current loaded profile notifies consumer with proof; retired producer proof cannot publish', async t => {
  const f = await fixture(t); let proof,notifications=0; f.hooks.onRead = (row,current) => { proof=current; notifications++; assert.equal(row.id,f.profile.id); assert.equal(current(),true); return true; };
  await f.editor.reload(); assert.equal(notifications,1); f.remount(); await flushShared(); assert.equal(notifications,1); f.editor.dispose(); assert.equal(proof(),false);
});
test('denial notifies current consumer and remount cannot silently reread private profile', async t => {
  const f = await fixture(t); f.edit(); let notices=0; f.hooks.save=async()=>{throw failure(403)}; f.hooks.onDenied=(_error,proof)=>{assert.equal(proof(),true);notices++}; await f.submit(); const reads=f.readCalls();
  f.remount(); await flushShared(); assert.equal(notices,1); assert.equal(f.readCalls(),reads); assert.equal(f.inputs().length,0); await f.editor.reload(); assert.equal(f.readCalls(),reads+1); assert.ok(f.inputs().length>0);
});
test('rejected profile publication retires form until explicit read and sends no write', async t => {
  const f = await fixture(t); f.hooks.onRead=()=>false; await f.editor.reload(); const reads=f.readCalls(); assert.equal(f.inputs().length,0); f.remount(); await flushShared(); assert.equal(f.readCalls(),reads); assert.equal(f.writes(),0);
  f.hooks.onRead=()=>true; await f.editor.reload(); assert.ok(f.inputs().length>0);
});
test('save publication conflict rereads version and preserves review without replaying PATCH', async t => {
  const f = await fixture(t); f.edit(); f.hooks.onSaved=()=>false; f.hooks.read=async()=>({...f.profile,settingsVersion:3}); await f.submit(); assert.equal(f.writes(),1); assert.match(sharedText(f.host),/versión 3/); assert.ok(f.inputs().some(n=>n.value==='PRIVATE changed draft'));
});

test('branding canonical display name is required distinct from legal name and saved through the same original recovery path',async t=>{const f=await fixture(t);const input=f.inputs().find(n=>n.name==='displayName');assert.equal(input.required,true);input.value='Synthetic <b>public name</b>';input.events.input();await f.submit();assert.equal(f.writes(),1);assert.equal(f.saved(),1);assert.equal(f.inputs().find(n=>n.name==='displayName').value,'Synthetic <b>public name</b>');assert.equal(f.inputs().find(n=>n.name==='legalName').value,'PRIVATE synthetic legal name');assert.equal(f.values.size,0);});

test('dedicated brand form sends only displayName and brandColor', async t => {
  const f = await fixture(t, { editorOptions: { editableFields:['displayName','brandColor'], includeLogo:false } });
  assert.deepEqual(f.inputs().map(input => input.name).filter(Boolean), ['displayName']);
  assert.equal(f.inputs().some(input => input.getAttribute('aria-label') === 'Color hexadecimal de marca'), true);
  const save = f.host.querySelectorAll('button').find(button => button.dataset.agencyProfileSave !== undefined);
  assert.equal(save.disabled, true, 'the limited fields match the loaded profile');
  assert.equal(f.inputs().some(input => input.name === 'website' || input.name === 'legalName' || input.name === 'contactEmail'), false);
  const name = f.inputs().find(input => input.name === 'displayName'); name.value = 'T3340 <strong>Synthetic portal name</strong>'; name.events.input();
  assert.equal(save.disabled, false, 'editing one of the limited fields enables save');
  const color = f.inputs().find(input => input.getAttribute('aria-label') === 'Color hexadecimal de marca'); color.value = '#774433'; color.events.input();
  await f.submit();
  assert.deepEqual(f.lastPayload(), { displayName:'T3340 <strong>Synthetic portal name</strong>', brandColor:'#774433' });
  assert.equal(f.writes(), 1);
});
