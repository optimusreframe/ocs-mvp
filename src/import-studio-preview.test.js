import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  beginCsvUpload,
  claimWizardCsvRows,
  clearCsvUpload,
  csvStatus,
  csvCorrectionValue,
  correctCsvRow,
  finishCsvUpload,
  importSourceRows,
  mappedCsvFieldCount,
  parseClaimImportCsv,
  parseCsvFile,
  projectCsvRows,
  claimWizardCsvBatchPlan,
  suggestClaimWizardCsvMapping,
  previewSyntheticImport,
  CLAIM_WIZARD_CSV_BATCH_ROWS,
  CLAIM_WIZARD_CSV_FILE_MAX_BYTES,
  CLAIM_WIZARD_CSV_FILE_MAX_ROWS,
} from './import-studio-preview.js';

test('Claim Wizard CSV state stays in memory, rejects stale reads, and projects only mapped columns', () => {
  clearCsvUpload();
  const first = beginCsvUpload();
  const second = beginCsvUpload();
  const parsed = parseClaimImportCsv('record_id,claim_number,Routing Number\nCSV-1,DEMO-1,synthetic-private');
  assert.equal(finishCsvUpload(first, parsed), false, 'an earlier file read cannot replace a newer selection');
  assert.equal(finishCsvUpload(second, parsed), true);
  assert.equal(csvStatus().busy, false);
  assert.equal(importSourceRows('ClaimWizard')[0].record_id, 'CSV-1');
  assert.deepEqual(projectCsvRows({ sourceRecordId: 'record_id', claimNumber: 'claim_number' }).map(row => ({ ...row })), [{ record_id: 'CSV-1', claim_number: 'DEMO-1' }]);
  assert.equal(JSON.stringify(projectCsvRows({ sourceRecordId: 'record_id', claimNumber: 'claim_number' })).includes('Routing Number'), false);
  clearCsvUpload();
  assert.equal(claimWizardCsvRows().length, 0);
  assert.notEqual(csvStatus().revision, 0, 'clearing the file invalidates any cached preview');
});

test('Claim Wizard CSV rows are copied and immutable after acceptance so the source fingerprint cannot drift', () => {
  clearCsvUpload();
  const sequence = beginCsvUpload();
  const parsed = parseClaimImportCsv('record_id,claim_number\nCSV-IMMUTABLE,DEMO-IMMUTABLE');
  assert.equal(finishCsvUpload(sequence, parsed), true);
  parsed.rows[0].claim_number = 'CHANGED-AFTER-ACCEPT';
  assert.equal(csvStatus().rows[0].claim_number, 'DEMO-IMMUTABLE', 'mutating the parser result cannot mutate accepted source rows');
  assert.notEqual(csvStatus().rows[0], parsed.rows[0], 'accepted state owns a defensive row copy');
  assert.throws(() => { csvStatus().rows[0].claim_number = 'CHANGED-THROUGH-STATUS'; }, TypeError);
  assert.throws(() => { claimWizardCsvRows()[0].claim_number = 'CHANGED-THROUGH-ROWS-API'; }, TypeError);
  assert.equal(projectCsvRows({ claimNumber: 'claim_number' })[0].claim_number, 'DEMO-IMMUTABLE');
  clearCsvUpload();
});

test('Claim Wizard CSV acceptance rejects malformed rows without retaining a partial import', () => {
  clearCsvUpload();
  const sequence = beginCsvUpload();
  let getterCalled = false;
  assert.equal(finishCsvUpload(sequence, {
    headers: ['record_id', 'claim_number'],
    rows: [{ record_id: 'CSV-BAD', get claim_number() { getterCalled = true; return 'DEMO-BAD'; } }],
    fingerprint: 'a'.repeat(64),
  }), true, 'the current file read finishes with a visible validation error');
  assert.equal(getterCalled, false, 'malformed import objects cannot run accessors while being accepted');
  assert.match(csvStatus().error, /validación local/);
  assert.deepEqual(csvStatus().headers, []);
  assert.deepEqual(claimWizardCsvRows(), []);
  assert.equal(csvStatus().fingerprint, '');
  const sparseSequence = beginCsvUpload();
  const sparseRows = new Array(1);
  assert.equal(finishCsvUpload(sparseSequence, { headers: ['record_id'], rows: sparseRows }), true);
  assert.match(csvStatus().error, /validación local/);
  assert.deepEqual(claimWizardCsvRows(), []);
  clearCsvUpload();
});

test('Claim Wizard header suggestions use only unique known aliases and preserve deliberate mappings', () => {
  const suggestions=suggestClaimWizardCsvMapping([
    'Record ID','Claim Number','Insured Name','Date of Loss','Cause of Loss','Loss Address','Property City','State','ZIP Code','Mortgage Lender','Routing Number','id',
  ],{sourceRecordId:'id'});
  assert.deepEqual(suggestions,{
    sourceRecordId:'id',claimNumber:'Claim Number',customerName:'Insured Name',lossDate:'Date of Loss',lossType:'Cause of Loss',
    propertyAddress:'Loss Address',propertyCity:'Property City',propertyRegion:'State',propertyPostalCode:'ZIP Code',mortgageLenderName:'Mortgage Lender',
  });
  assert.equal(Object.hasOwn(suggestions,'sourceVersion'),false);
  assert.equal(JSON.stringify(suggestions).includes('Routing Number'),false);
  assert.deepEqual(suggestClaimWizardCsvMapping(['Claim #','Claim Number','Insured Name']),{customerName:'Insured Name'},'ambiguous aliases remain unmapped');
  assert.deepEqual(suggestClaimWizardCsvMapping(['claim_number','Claim Number','insured_name'],{claimNumber:'claim_number'}),{claimNumber:'claim_number',customerName:'insured_name'},'an existing valid selection is preserved');
  assert.deepEqual(suggestClaimWizardCsvMapping(['id']),{},'a generic ID header is never assumed to be a claim record ID');
});

test('CSV file reader rejects oversized input before reading and fails closed on invalid UTF-8', async () => {
  await assert.rejects(parseCsvFile({ size: CLAIM_WIZARD_CSV_FILE_MAX_BYTES + 1, arrayBuffer() { throw new Error('must not read an oversized file'); } }), /supera el límite local/);
  await assert.rejects(parseCsvFile(new Blob([Uint8Array.of(0xff, 0xfe, 0xff)])), /UTF-8 válido/);
  const parsed = await parseCsvFile(new Blob(['record_id,claim_number\nCSV-2,DEMO-2']));
  assert.equal(parsed.rows[0].record_id, 'CSV-2');
  assert.match(parsed.fingerprint,/^[a-f0-9]{64}$/);
});

test('large Claim Wizard exports split into bounded review batches and preserve source row numbers',async()=>{
  clearCsvUpload();
  assert.equal(CLAIM_WIZARD_CSV_BATCH_ROWS,100);
  assert.equal(CLAIM_WIZARD_CSV_FILE_MAX_ROWS,10000);
  const mapping={sourceRecordId:'record_id',sourceVersion:'source_version',claimNumber:'claim_number',customerName:'customer_name',lossDate:'loss_date',lossType:'loss_type',propertyAddress:'property_address',propertyCity:'city',propertyRegion:'state',propertyPostalCode:'zip'};
  const headers=Object.keys(mapping).map(key=>mapping[key]);
  const rows=Array.from({length:101},(_,index)=>[`CSV-LARGE-${String(index+1).padStart(3,'0')}`,`rev-${index+1}`,`CSV-CLAIM-${index+1}`,'Synthetic Client','2026-10-01','water','1 Demo St','Albany','NY','12207'].join(','));
  const file=new Blob([[headers.join(','),...rows].join('\n')]);
  const parsed=await parseCsvFile(file);const sequence=beginCsvUpload({name:'large-demo-export.csv',size:file.size});assert.equal(finishCsvUpload(sequence,parsed),true);
  assert.equal(csvStatus().batchCount,2);assert.equal(csvStatus().rows.length,101);
  assert.equal(projectCsvRows(mapping,{},0).length,100);assert.equal(projectCsvRows(mapping,{},1).length,1);
  assert.equal(Object.hasOwn(projectCsvRows(mapping,{},1)[0],'unmapped'),false);
  const second=previewSyntheticImport({source:'ClaimWizard',mapping,chunkIndex:1});assert.equal(second.rows.length,1);assert.equal(second.rows[0].rowNumber,101);assert.equal(second.rows[0].sourceRecordId,'CSV-LARGE-101');
  assert.throws(()=>projectCsvRows(mapping,{},2),/lote CSV seleccionado/);
  clearCsvUpload();
});

test('Claim Wizard batches split before 100 rows when mapped JSON size reaches the safe request budget',async()=>{
  clearCsvUpload();
  const mapping={sourceRecordId:'record_id',claimNumber:'claim_number'};
  const customFieldMapping={client:{long_a:'field_a',long_b:'field_b'},claim:{}};
  const headers=['record_id','claim_number','field_a','field_b'];
  const rows=Array.from({length:80},(_,index)=>[`CSV-BYTES-${index+1}`,`DEMO-${index+1}`,'a'.repeat(2000),'b'.repeat(2000)].join(','));
  const file=new Blob([[headers.join(','),...rows].join('\n')]);
  const parsed=await parseCsvFile(file);const sequence=beginCsvUpload({name:'large-byte-demo.csv',size:file.size});assert.equal(finishCsvUpload(sequence,parsed),true);
  const plan=claimWizardCsvBatchPlan(mapping,customFieldMapping);
  assert.ok(plan.length>1);
  assert.deepEqual(plan.map(batch=>batch.start),[0,...plan.slice(0,-1).map(batch=>batch.end)]);
  assert.ok(plan.every(batch=>batch.rowCount<=CLAIM_WIZARD_CSV_BATCH_ROWS&&batch.projectedBytes<=204*1024));
  assert.equal(plan.reduce((sum,batch)=>sum+batch.rowCount,0),rows.length);
  clearCsvUpload();
});

test('clearing a selected Claim Wizard CSV invalidates an in-flight file read', () => {
  clearCsvUpload();
  const sequence = beginCsvUpload();
  const parsed = parseClaimImportCsv('record_id,claim_number\nCSV-PRIVATE,DEMO-PRIVATE');
  clearCsvUpload();
  assert.equal(finishCsvUpload(sequence, parsed), false, 'a read that completes after clear cannot restore the removed rows');
  assert.deepEqual(claimWizardCsvRows(), []);
  assert.equal(csvStatus().busy, false);
});

test('CSV review exposes safe file metadata, counts only mapped columns, and allows bounded in-memory corrections', () => {
  clearCsvUpload();
  const sequence=beginCsvUpload({name:'/private/path/claims.csv',size:321});
  const parsed=parseClaimImportCsv('record_id,claim_number,customer,loss_date,loss_type,address,city,state,zip,unmapped\nCSV-3,DEMO-3,Demo Client,2026-10-01,fire,,Miami,FL,33101,secret-demo');
  assert.equal(finishCsvUpload(sequence,parsed),true);
  assert.equal(csvStatus().fileName,'claims.csv','the browser path is discarded');
  assert.equal(csvStatus().byteSize,321);
  const mapping={sourceRecordId:'record_id',claimNumber:'claim_number',customerName:'customer',lossDate:'loss_date',lossType:'loss_type',propertyAddress:'address',propertyCity:'city',propertyRegion:'state',propertyPostalCode:'zip'};
  assert.equal(mappedCsvFieldCount(mapping),9);
  assert.equal(mappedCsvFieldCount({...mapping,sourceVersion:'record_id'}),9,'one source column mapped twice is counted once');
  const preview=()=>previewSyntheticImport({source:'ClaimWizard',mapping});
  assert.equal(preview().rows[0].status,'invalid');
  assert.equal(csvCorrectionValue(1,'address'),undefined);
  assert.equal(correctCsvRow(1,'address','44 Demo Street'),true);
  assert.equal(csvCorrectionValue(1,'address'),'44 Demo Street','the editor can render the saved in-memory value after its rerender');
  assert.equal(preview().rows[0].status,'new_candidate','the corrected mapped value is revalidated');
  assert.equal(preview().rows[0].property.addressLine1,'44 Demo Street');
  assert.equal(projectCsvRows(mapping)[0].address,'44 Demo Street');
  assert.equal(JSON.stringify(projectCsvRows(mapping)).includes('secret-demo'),false);
  assert.equal(correctCsvRow(1,'unmapped','not-projectable'),true,'unmapped corrections remain excluded from the projection');
  assert.equal(csvCorrectionValue(1,'unmapped'),'not-projectable');
  assert.equal(JSON.stringify(projectCsvRows(mapping)).includes('not-projectable'),false);
  assert.equal(correctCsvRow(0,'address','bad-row'),false);
  assert.equal(correctCsvRow(1,'address','x'.repeat(2001)),false);
  clearCsvUpload();
  assert.equal(csvStatus().fileName,'');
  assert.equal(csvStatus().byteSize,0);
  assert.equal(csvStatus().correctionsCount,0);
  assert.equal(csvCorrectionValue(1,'address'),undefined);
  assert.deepEqual(claimWizardCsvRows(),[]);
});

test('Import Studio exposes a clear-memory action for a selected CSV and invalidates its preview', async () => {
  const [view, demo] = await Promise.all([
    readFile(new URL('./import-studio-view.js', import.meta.url), 'utf8'),
    readFile(new URL('./full-demo.js', import.meta.url), 'utf8'),
  ]);
  assert.match(view, /csvState\.rows\.length\|\|csvState\.busy\|\|csvState\.error\)form\.append\(button\(csvState\.busy\?'Cancelar lectura y retirar CSV':'Retirar CSV de memoria','btn sm',\['importCsvClear','true'\]\)\)/);
  assert.match(view,/beginCsv\(\{name:file\?\.name,size:file\?\.size\}\)/);
  assert.match(view,/csvState\.fileName\|\|'archivo local'[\s\S]*?csvMappedFieldCount\?\.\(workspace\.mapping,workspace\.customFieldMapping\)/);
  assert.match(view,/16 MiB y 10,000 filas|16 MiB and 10,000 rows/);
  assert.match(view,/import-csv-chunk-control/);
  assert.match(view,/data-import-csv-chunk/);
  assert.match(view,/Corregir filas antes de crear la propuesta[\s\S]*?data-import-csv-correction-row/);
  assert.match(view,/const correction=csvCorrectionValue\?\.\(row\.rowNumber,sourceField\);input\.value=correction===undefined\?/,'the correction editor retains its in-memory value across the form rerender');
  assert.match(view,/correctCsv\?\.\(Number\(target\.dataset\.importCsvCorrectionRow\)/);
  assert.match(view,/csvState=getCsvState\?\.\(\)\?\?initialCsvState/,'async CSV completion rerenders read a fresh state snapshot instead of the one captured at route entry');
  assert.match(demo,/getCsvState:importCsvStateForWorkspace/,'the CSV renderer can query its current, mapping-aware chunk plan after an asynchronous read');
  assert.match(demo, /function clearImportCsv\(\)\{importPreviewTools\?\.clearCsvUpload\(\);const workspace=importWorkspace\(\);workspace\.csvFingerprint='';workspace\.csvChunkIndex=0/);
  assert.match(demo,/csvFingerprint=csv\.fingerprint/,'only a file hash and batch cursor persist; CSV rows stay in tab memory');
  assert.match(demo,/sendImportChunkProposal\(\{workspace,fileFingerprint:csv\.fingerprint,chunkIndex/,'the client persists its chunk attempt before sending the request');
  assert.match(demo,/linkImportChunkProposal\(requestWorkspace,\{fileFingerprint:csv\.fingerprint,chunkIndex,batchId:created\.body\.id,batchCount:csv\.batchCount\}\)/,'created chunk proposals are linked idempotently to the persisted fingerprint/cursor');
  assert.match(view,/batch\.start\+1/,'batch selector displays the actual byte-bounded row ranges');
  assert.match(view,/workspace\.csvChunkBatches=\{\}/,'changing a mapping cannot retain stale batch-to-proposal links');
  assert.match(demo, /clearCsv:clearImportCsv/);
  assert.match(demo, /screenId==='import'&&button\.dataset\.importCsvClear\)\{clearImportCsv\(\);renderImportStudio\(1\);toast\('CSV retirado de la memoria de esta pestaña · previews invalidados'\);return true\}/);
  assert.match(demo,/if\(screenId==='import'\)renderImportStudio\(importWorkspace\(\)\.step\);\s*else if\(screenId\)\{const csv=importPreviewTools\?\.csvStatus\(\);if\(csv&&\(csv\.rows\.length\|\|csv\.busy\|\|csv\.error\)\)clearImportCsv\(\)\}/,'leaving Import Center clears completed, failed, and in-flight CSV state');
});

test('multi-batch CSV sessions show every row range and distinguish retry, linked, and human-review states', async () => {
  const [view, demo] = await Promise.all([
    readFile(new URL('./import-studio-view.js', import.meta.url), 'utf8'),
    readFile(new URL('./full-demo.js', import.meta.url), 'utf8'),
  ]);
  assert.match(view, /for\(let index=0;index<csvState\.batchCount;index\+\+\)[\s\S]*?const \{first,last\}=range\(index\)/,
    'the session summary covers each batch and its real source row range');
  assert.match(view, /Intento posiblemente pendiente · reintentar conserva la misma clave/,
    'a batch with an uncertain saved request is visibly marked as retryable with its stable key');
  assert.match(view, /Pendiente de aprobación humana independiente/,
    'a linked pending batch explicitly requires independent human approval');
  assert.match(view, /providerProposalOpenBatch/,
    'linked proposals have a direct review action');
  assert.match(demo, /button\.dataset\.providerProposalOpenBatch\)\{state\.importWorkspace=\{\.\.\.importWorkspace\(\),step:7\};save\(\);void openLocalImportBatch\(button\.dataset\.providerProposalOpenBatch\);renderImportStudio\(7\)/,
    'the review action opens the exact linked proposal rather than a stale selection');
  assert.match(view, /csvChunkAttempts\|\|\{\}/,
    'summary state is derived from bounded file fingerprints, chunk cursors, and proposal references');
});

test('Claim Wizard CSV mapping UI offers reviewable suggestions only when an uploaded CSV is present', async () => {
  const view=await readFile(new URL('./import-studio-view.js',import.meta.url),'utf8');
  assert.match(view,/if\(hasCsv\)\{[\s\S]*?Sugerir encabezados CSV conocidos/);
  assert.match(view,/suggestClaimWizardCsvMapping\(csvState\.headers,workspace\.mapping\)/);
  assert.match(view,/Revisa cada campo y luego guarda el mapeo/);
  assert.match(view,/suggestions are local and require review before saving/i);
});

test('provider worker status is tenant-scoped, refreshable, and only queues an explicit local restart request', async () => {
  const [view, demo] = await Promise.all([
    readFile(new URL('./import-studio-view.js', import.meta.url), 'utf8'),
    readFile(new URL('./full-demo.js', import.meta.url), 'utf8'),
  ]);
  assert.match(view,/Connected provider worker status|Estado del worker de proveedores/);
  assert.match(view,/providerSyncStatusRefresh/);
  assert.match(view,/Solicitar nueva instantánea|Request fresh snapshot/);
  assert.match(view,/instantánea obsoleta · solo historial|stale snapshot · history only/);
  assert.match(view,/FUENTE CAMBIÓ|SOURCE CHANGED/);
  assert.match(view,/No se guardó la página ni avanzó el cursor cifrado/);
  assert.match(demo,/button\.dataset\.providerSyncStatusRefresh\)\{void refreshLocalProviderSourceStatus\(\);return true\}/);
  assert.match(demo,/localCustomerRequest\('\/v1\/import-center\/provider-sync-status'/);
  assert.match(demo,/localCustomerRequest\('\/v1\/import-center\/provider-sync-restart-requests'/);
  assert.match(demo,/providerSyncRestart/);
  assert.match(view,/disabled=true/,'stale provider proposals keep history but their actions are disabled');
  assert.match(view,/no tiene proveedores conectados|no providers are connected in this demo/);
});
