import test from 'node:test';import assert from 'node:assert/strict';
import {importReadFixture} from './staff-import-center-api-fixture.js';import {admin} from './staff-shared-view-api-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';import {createStaffImportPreviewController} from '../../src/staff-import-preview-controller.js';
import {createStaffImportDraftController} from '../../src/staff-import-draft-controller.js';
import {csvFile,csvText,csvRow} from '../../src/staff-import-preview-test-fixture.js';
async function setup(t){const f=await importReadFixture(t),wire=[],hooks={};f.h.setActor(f.requester);const client=createStaffClaimsWorkspace({agencyId:f.h.agency,fetchImpl:async(path,options={})=>{const entry={path,method:options.method??'GET',body:options.body,headers:options.headers};wire.push(entry);await hooks.before?.(path,options);const response=await fetch(new URL(path,f.origin),options);entry.status=response.status;await hooks.after?.(path,response);return response;}}),auth={mode:'workspace-unavailable',selectedAgency:{agencyId:f.h.agency,membershipId:f.requester.membershipId,role:f.requester.role}},c=createStaffImportPreviewController({client,getContext:()=>auth});t.after(()=>c.dispose());return{...f,wire,hooks,client,auth,c};}
async function business(agency){const out={};for(const table of ['import_batches','import_source_records','claims','clients','properties','policyholders','tasks','approval_requests'])out[table]=(await admin.query('SELECT to_jsonb(t) row FROM '+table+' t WHERE agency_id=$1 ORDER BY to_jsonb(t)::text',[agency])).rows;return out;}
test('actual Staff factory previews explicit synthetic CSV with six server classifications and no import effects',async t=>{const f=await setup(t),prior=f.applied.rows[0],rows=[csvRow('NEW'),csvRow('EXISTING',{'claim number':f.applied.rows[1].claimNumber}),csvRow('DUP-1',{'claim number':'DUPLICATE'}),csvRow('DUP-2',{'claim number':'DUPLICATE'}),csvRow('INVALID',{'loss date':'bad-date'}),csvRow(prior.sourceRecordId,{'claim number':prior.claimNumber})],before=await business(f.h.agency);assert.equal(await f.c.selectFile(csvFile(csvText(rows))),true);assert.equal(f.wire.filter(x=>x.method==='POST').length,0);f.c.editMapping('sourceVersion','');assert.equal(await f.c.preview(),true);assert.ok(f.c.state.result.rows.every(row=>row.sourceVersion===null));assert.deepEqual(f.c.state.result.counts,{new_candidate:1,existing_match:1,conflict:2,invalid:1,already_imported:1});assert.deepEqual(await business(f.h.agency),before);const writes=f.wire.filter(x=>x.method==='POST');assert.equal(writes.length,1);assert.equal(writes[0].path,'/v1/import-center/preview');assert.equal(writes[0].headers['idempotency-key'],undefined);assert.equal(writes[0].headers['x-ocs-agency-id'],f.h.agency);assert.doesNotMatch(writes[0].body,/unused PRIVATE|NEVER SEND PRIVATE|DO NOT RETAIN/);assert.equal(JSON.parse(writes[0].body).rows.length,6);assert.equal(f.c.state.result.origin,'uploaded_csv');});
test('Staff HTTP post-preview role withdrawal discards returned authorized private rows before publication',async t=>{const f=await setup(t);await f.c.selectFile(csvFile());f.hooks.after=async path=>{if(path!=='/v1/import-center/preview')return;await admin.query("UPDATE memberships SET role='assistant',version=version+1 WHERE id=$1",[f.requester.membershipId]);f.requester.role='assistant';};assert.equal(await f.c.preview(),false);assert.equal(f.c.state.result,null);assert.deepEqual(f.c.state.mapping,{});assert.equal(f.c.state.rowCount,0);assert.equal(f.c.state.error,'denied');});
test('Staff HTTP limited role never reads a selected private file or sends a preview',async t=>{const f=await setup(t);const who=f.h.actors['assistant-a'];f.h.setActor(who);const auth={mode:'workspace-unavailable',selectedAgency:{agencyId:f.h.agency,membershipId:who.membershipId,role:who.role}},c=createStaffImportPreviewController({client:f.client,getContext:()=>auth});t.after(()=>c.dispose());let reads=0;assert.equal(await c.selectFile({...csvFile(),text:async()=>{reads++;return csvText();}}),false);assert.equal(reads,0);assert.equal(c.state.error,'denied');assert.equal(f.wire.filter(x=>x.method==='POST').length,0);});

async function mappedProposal(t) {
  const f = await setup(t);
  const definitions = [['client','score','number'], ['claim','confirmed','boolean']];
  for (const [entity, key, type] of definitions) {
    await admin.query(`INSERT INTO agency_custom_fields(id,agency_id,entity_type,field_key,label,field_type,classification,required,created_by,updated_by)
      VALUES(gen_random_uuid(),$1,$2,$3,$3,$4,'internal',true,$5,$5)`, [f.h.agency, entity, key, type, f.requester.id]);
  }
  const rows = csvText([csvRow('CSV-MAPPED')]).split('\n');
  rows[0] += ',"score column","confirmed column"';
  rows[1] += ',"0","false"';
  assert.equal(await f.c.selectFile(csvFile(rows.join('\n'))), true);
  assert.equal(await f.c.loadFields(), true);
  for (const field of f.c.state.definitions) assert.equal(f.c.editCustomMapping(field, field.fieldKey + ' column'), true);
  assert.equal(await f.c.preview(), true, f.c.state.error);
  const captured = f.c.captureProposal();
  const memory = new Map(), storage = { getItem: k => memory.get(k) ?? null, setItem: (k,v) => memory.set(k,v), removeItem: k => memory.delete(k) };
  const draft = createStaffImportDraftController({ client: f.client, getContext: () => f.auth, getStorage: () => storage, sourceSnapshot: { input: captured.input, preview: captured.preview } });
  t.after(() => draft.dispose());
  assert.equal(await draft.verify(), true);
  const row = draft.state.rows[0];
  assert.deepEqual(row.customFields.map(f => f.value), [0, false]);
  draft.select(row, true);
  draft.action(row, 'new');
  assert.equal(await draft.prepare(), true);
  return { ...f, draft, captured, memory };
}

test('Staff preview and draft preserve typed custom mappings, current definitions, selected columns and metadata-only journal', async t => {
  const f = await mappedProposal(t);
  const held = f.h.hold("AND id=ANY($2::uuid[]) AND status='active'");
  const confirmation = f.draft.confirm();
  try {
    await Promise.race([held.ready, confirmation.then(() => { throw Error('Draft did not lock the reviewed definitions.'); })]);
    const editor = await admin.connect();
    try {
      await editor.query('BEGIN');
      await editor.query("SET LOCAL lock_timeout='150ms'");
      await assert.rejects(editor.query("UPDATE agency_custom_fields SET version=version+1 WHERE agency_id=$1 AND field_key='score'", [f.h.agency]), { code: '55P03' });
    } finally {
      await editor.query('ROLLBACK');
      editor.release();
    }
  } finally { held.release(); }
  assert.equal(await confirmation, true);
  const body = JSON.parse(f.wire.find(r => r.path === '/v1/import-center/batches').body);
  assert.deepEqual(body.customFieldMapping, { client: { score: 'score column' }, claim: { confirmed: 'confirmed column' } });
  assert.deepEqual(body.mappedFieldVersions, f.captured.input.mappedFieldVersions);
  assert.doesNotMatch(JSON.stringify(body), /NEVER SEND|unused PRIVATE/);
  assert.doesNotMatch(JSON.stringify([...f.memory]), /score|confirmed|CSV-MAPPED/);
  const row = (await admin.query('SELECT status,items FROM import_batches WHERE agency_id=$1 AND id=$2', [f.h.agency, f.draft.state.proof.batchId])).rows[0];
  assert.equal(row.status, 'draft');
  assert.deepEqual(row.items[0].client.customFields, { score: 0 });
  assert.deepEqual(row.items[0].claim.customFields, { confirmed: false });
  assert.deepEqual(row.items[0].fieldVersions, body.mappedFieldVersions);
});

test('Changed field version between the last read and staging returns 412 and cannot save the reviewed draft', async t => {
  const f = await mappedProposal(t);
  const change = () => admin.query("UPDATE agency_custom_fields SET label='Changed after review',version=version+1 WHERE agency_id=$1 AND field_key='score'", [f.h.agency]);
  f.hooks.before = async path => { if (path === '/v1/import-center/batches') await change(); };
  assert.equal(await f.draft.confirm(), false);
  assert.equal(f.draft.state.error, 'fieldsChanged');
  assert.deepEqual(f.draft.state.rows, []);
  assert.equal(f.wire.find(r => r.path === '/v1/import-center/batches').status, 412);
  assert.equal(await f.draft.recover(), true);
  assert.equal(f.draft.state.proof.state, 'unknown');
  assert.equal(f.draft.state.canRetry, false);
  const staged = await admin.query("SELECT 1 FROM import_batches WHERE agency_id=$1 AND items @> '[{\"sourceRecordId\":\"CSV-MAPPED\"}]'::jsonb", [f.h.agency]);
  assert.equal(staged.rowCount, 0);
  assert.equal(await f.c.preview(), false);
  assert.equal(f.c.state.error, 'fieldsChanged');
  assert.equal(f.c.state.rowCount, 0);
});
