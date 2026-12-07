import test from 'node:test';import assert from 'node:assert/strict';
import {previewClaimImport} from '../packages/ocs-domain/src/import-preview.js';
import {createStaffImportPreviewView} from './staff-import-preview-view.js';
import {fixture,csvFile,csvText,csvRow,deferred,response} from './staff-import-preview-test-fixture.js';
import {sharedDocument,sharedText,waitShared,flushShared} from './staff-shared-view-dom-fixture.js';
async function setup(t,lang='es'){const f=fixture(),doc=sharedDocument(lang),view=createStaffImportPreviewView({document:doc,...f.options});t.after(()=>view.dispose());view.mount(doc.body);const control=k=>doc.body.querySelectorAll('[data-import-preview-focus]').find(n=>n.dataset.importPreviewFocus===k);async function select(file=csvFile()){const n=control('file');n.files=[file];n.value='PRIVATE file name';n.events.change();assert.equal(n.value,'');await waitShared(()=>!view.controller.state.busy);await flushShared();}async function click(k){const n=control(k);assert.ok(n,k);n.events.click();await waitShared(()=>!view.controller.state.busy);await flushShared();}return{f,doc,view,control,select,click,text:()=>sharedText(doc.body)};}
test('CSV view selects in memory without POST, labels mappings, focuses mapping and never renders a filename',async t=>{const h=await setup(t);assert.match(h.text(),/Elegirlo no envía/);await h.select();assert.equal(h.f.calls.filter(x=>x[0]==='preview').length,0);assert.equal(h.control('mapping-sourceRecordId').value,'source record id');assert.equal(h.doc.activeElement.dataset.importPreviewFocus,'mapping');assert.doesNotMatch(h.text(),/DO NOT RETAIN|PRIVATE file name|NEVER SEND/);assert.match(h.text(),/100 filas, 50 columnas y 256 KiB/);});
test('CSV view explicit preview displays server classifications and literal authorized text with result focus',async t=>{const h=await setup(t);await h.select();await h.click('preview');assert.match(h.text(),/PRIVATE <b>synthetic<\/b>/);assert.equal(h.doc.body.querySelectorAll('b').length,0);assert.equal(h.doc.activeElement.dataset.importPreviewFocus,'result');assert.equal(h.doc.body.querySelectorAll('[data-import-preview-row]').length,1);assert.match(h.text(),/Ninguna fila se ha guardado/);assert.ok(h.doc.body.querySelectorAll('button').every(n=>!/(Aprobar|Aplicar importación|Crear lote|Revertir)/.test(n.textContent)));});
test('CSV view mapping edit removes result, prevents incomplete preview and preserves select focus',async t=>{const h=await setup(t);await h.select();await h.click('preview');const n=h.control('mapping-claimNumber');n.focus();n.value='';n.events.change();assert.equal(h.view.controller.state.result,null);assert.equal(h.control('preview').disabled,true);assert.equal(h.doc.activeElement.dataset.importPreviewFocus,'mapping-claimNumber');assert.match(h.text(),/Campos obligatorios pendientes/);assert.equal(h.f.calls.filter(x=>x[0]==='preview').length,1);});
test('CSV view reports duplicates and invalid rows with server issues rather than treating them as new candidates',async t=>{const h=await setup(t);await h.select(csvFile(csvText([csvRow('A'),csvRow('B',{'claim number':'T2369-A'}),csvRow('C',{'loss date':'bad-date'})])));await h.click('preview');const statuses=h.doc.body.querySelectorAll('[data-import-preview-row]').map(n=>n.dataset.importPreviewStatus);assert.deepEqual(statuses,['conflict','conflict','invalid']);assert.match(h.text(),/duplicado dentro del origen/);assert.match(h.text(),/Fecha de pérdida inválida/);});
test('CSV view explicit discard erases private mapping/results without sending requests',async t=>{const h=await setup(t);await h.select();await h.click('preview');const count=h.f.calls.length;await h.click('clear');assert.equal(h.f.calls.length,count);assert.equal(h.view.controller.state.rowCount,0);assert.equal(h.control('preview'),undefined);assert.doesNotMatch(h.text(),/PRIVATE/);});
test('CSV view denied post-response clears CSV and never renders raw errors or private candidate values',async t=>{const h=await setup(t);await h.select();h.f.hooks.preview=body=>{h.f.setCaps([]);return response(body);};await h.click('preview');assert.match(h.text(),/Se descartaron el archivo/);assert.doesNotMatch(h.text(),/PRIVATE/);assert.equal(h.control('preview'),undefined);});
test('CSV view disposed during private file reading leaves root empty and ignores old controls and callbacks',async t=>{const h=await setup(t),d=deferred(),n=h.control('file');n.files=[{...csvFile(),text:()=>d.promise}];n.events.change();await flushShared();h.view.dispose();d.resolve(csvText());await flushShared();assert.equal(h.doc.body.children.length,0);assert.equal(h.view.controller.state.result,null);n.events.change();assert.equal(h.doc.body.children.length,0);});
test('CSV hidden page discards file/results and requires explicit reselection',async t=>{const h=await setup(t);await h.select();await h.click('preview');h.doc.hidden=true;h.doc.emit('visibilitychange');assert.equal(h.view.controller.state.rowCount,0);assert.doesNotMatch(h.text(),/PRIVATE/);assert.match(h.text(),/descartados al salir de la ventana/);});

test('Mapping an editable custom field projects its column, displays a typed result, and invalidates the proposal after an edit', async t => {
  const h = await setup(t);
  const field = { id: crypto.randomUUID(), version: 1, entityType: 'claim', fieldKey: 'csv_flag', label: 'Flag <b>synthetic</b>', fieldType: 'boolean', required: false, canEdit: true, status: 'active' };
  const denied = { ...field, id: crypto.randomUUID(), fieldKey: 'hidden_flag', label: 'Private unmappable field', canEdit: false };
  h.f.client.readCustomFields = async entity => entity === 'claim' ? [field, denied] : [];
  h.f.hooks.preview = body => ({
    ...previewClaimImport({ ...body, customFieldDefinitions: [field] }),
    source: 'ClaimWizard', externalServices: false, synthetic: false,
  });
  await h.select(csvFile(csvText([csvRow('TYPED', { 'unused PRIVATE': 'false' })])));
  await h.click('load-fields');
  assert.doesNotMatch(h.text(), /Private unmappable field/);
  let select = h.control('custom-claim-csv_flag');
  select.value = 'claim number';
  select.events.change();
  assert.equal(h.control('preview').disabled, true);
  select = h.control('custom-claim-csv_flag');
  select.value = 'unused PRIVATE';
  select.events.change();
  await h.click('preview');
  assert.match(h.text(), /Flag <b>synthetic<\/b>/);
  assert.equal(h.doc.body.querySelectorAll('b').length, 0);
  assert.equal(h.view.controller.state.result.rows[0].customFields[0].value, false);
  const proposal = h.view.controller.captureProposal();
  assert.deepEqual(proposal.input.mappedFieldVersions, [{ id: field.id, version: 1 }]);
  select = h.control('custom-claim-csv_flag');
  select.value = '';
  select.events.change();
  assert.equal(h.view.controller.state.result, null);
  assert.equal(proposal.current(), false);
});

test('Choosing a large-file range clears the previous review and shows original row numbers only after explicit review',async t=>{
  const h=await setup(t);
  const rows=Array.from({length:102},(_,i)=>csvRow('DOM-RANGE-'+i));
  rows[101]['source record id']=rows[0]['source record id'];
  await h.select(csvFile(csvText(rows)));
  assert.equal(h.f.calls.filter(r=>r[0]!=='caps').length,0);
  await h.click('preview');
  assert.equal(h.view.controller.state.result.rows[0].status,'conflict');
  const first=h.view.controller.captureProposal(),select=h.control('batch');
  select.value='1';select.events.change();
  assert.equal(first.current(),false);
  assert.equal(h.view.controller.state.result,null);
  assert.equal(h.doc.body.querySelectorAll('[data-import-preview-row]').length,0);
  await h.click('preview');
  assert.deepEqual(h.doc.body.querySelectorAll('[data-import-preview-row]').map(el=>el.dataset.importPreviewRow),['101','102']);
  assert.deepEqual(h.view.controller.state.result.rows.map(r=>r.status),['new_candidate','conflict']);
  assert.match(h.view.controller.state.result.rows[1].issues.join(' '),/fila 1 del archivo/);
  assert.deepEqual(h.f.calls.filter(r=>r[0]==='preview').map(r=>r[1].rows.length),[100,2]);
  assert.deepEqual(h.f.calls.filter(r=>r[0]==='reconcile').map(r=>r[1].sourceRecordIds.length),[100,2]);
  assert.doesNotMatch(h.text(),/NEVER SEND/);
});

for(const lang of ['es','en'])test('CSV row 101 preserves the linked draft and source labels in '+lang,async t=>{
 const h=await setup(t,lang),english=lang==='en',batchId='23690000-0000-4000-8000-000000000001';
 const rows=Array.from({length:101},(_,i)=>csvRow('local-'+(i+1)));
 rows[100]['claim number']=rows[0]['claim number'];
 rows[100]['customer name']='Clínica Fuente <b>literal</b>';
 const known='Valor numérico inválido para Pérdida $&.';
 const official='Mensaje literal del proveedor <b>origen</b>';
 h.f.hooks.preview=body=>{const result=response(body);result.rows[0].issues.push(known,official);return result;};
 h.f.hooks.reconcile=()=>({matches:[{source:'ClaimWizard',status:'draft',itemCount:1,batchId,createdAt:'2026-12-01T12:00:00Z',sourceRecordIds:['local-101']}],unmatchedSourceRecordIds:[]});
 await h.select(csvFile(csvText(rows)));
 const range=h.control('batch');range.value='1';range.events.change();await h.click('preview');
 const [row]=h.doc.body.querySelectorAll('[data-import-preview-row]');
 assert.equal(row.dataset.importPreviewRow,'101');
 const content=sharedText(row);
 for(const literal of [english?'Row 101':'Fila 101',english?'Batch '+batchId+' · Draft':'Lote '+batchId+' · Borrador',
  english?'Claim number also appears in row 1 of the file.':'Número de expediente repetido en la fila 1 del archivo.',
  english?'Invalid numeric value for Pérdida $&.':known,official,rows[100]['customer name']]) assert.ok(content.includes(literal),literal);
 assert.equal(row.querySelectorAll('b').length,0);
 const original=row.querySelectorAll('details');
 assert.equal(original.length,Number(english));
 if(english)assert.ok(sharedText(original[0]).includes(known));
 assert.ok(h.view.controller.captureProposal().preview.rows[0].issues.includes(known));
});
