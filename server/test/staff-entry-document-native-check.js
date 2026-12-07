import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {openPortalDocumentProbe} from './staff-entry-portal-document-access.js';
import {scanStaffEntryFixture} from './staff-entry-document-scan-fixture.js';

async function verifyStaffDownload(page,row,reference) {
  const [file] = await Promise.all([page.waitForEvent('download'),row.getByRole('button',{name:'Descargar archivo',exact:true}).click()]);
  try {
    assert.equal(file.suggestedFilename(),reference.file_name);
    const stream=await file.createReadStream();
    assert.ok(stream);
    const hash=createHash('sha256');
    let size=0;
    for await (const chunk of stream) {hash.update(chunk);size+=chunk.length;}
    assert.equal(size,reference.byte_size);
    assert.equal(hash.digest('hex'),reference.content_sha256);
  } finally {await file.delete();}
}

export async function verifyStaffEntryDocumentWrites({page,agencyId,actor,claimId,claimNumber,holdUploadResponse,documentId,admin,privateStorageAdapter,portalFixture}) {
  const documents=page.locator('[data-staff-claim-documents]');
  const intake=key=>documents.locator('[data-staff-document-intake="'+key+'"]');
  const listPath='/v1/claims/'+claimId+'/documents';
  const writes=[];
  const expectedWrites=[];
  let firstUpload;
  const collect=response=>{
    const method=response.request().method(),path=new URL(response.url()).pathname;
    if (path.startsWith('/v1/') && method!=='GET') writes.push({method,path,status:response.status()});
  };
  const publication=async id=>(await admin.query(`SELECT file_name,visibility,visibility_revision,policyholder_id,content_sha256,byte_size::int
    FROM documents WHERE agency_id=$1 AND claim_id=$2 AND id=$3`,[agencyId,claimId,id])).rows[0];
  const findRow=name=>documents.locator('li').filter({hasText:name});
  async function registerAndScan(classification) {
    const fileName='synthetic-staff-'+classification+'.pdf';
    const bytes=Buffer.from('%PDF-1.4\nDisposable Staff '+classification+' scan fixture\n%%EOF\n');
    const metadata=async()=>(await admin.query(`SELECT id,document_type,file_name,media_type,byte_size::int,classification,
      scan_status,status,visibility,created_by,policyholder_id,storage_key,content_sha256 FROM documents
      WHERE agency_id=$1 AND claim_id=$2 AND file_name=$3`,[agencyId,claimId,fileName])).rows;
    assert.deepEqual(await metadata(),[]);
    await intake('open').click();
    const classificationInput=documents.getByLabel('Clasificación del documento',{exact:true});
    assert.equal(await classificationInput.inputValue(),'internal');
    if (classification==='customer_shareable') await classificationInput.selectOption(classification);
    await documents.locator('input[type=file]').setInputFiles({name:fileName,mimeType:'application/pdf',buffer:bytes});
    await intake('review').click();
    await intake('confirm').waitFor();
    assert.deepEqual(await metadata(),[]);
    assert.deepEqual(writes,expectedWrites);
    await intake('confirm').click();
    const row=findRow(fileName);
    await row.waitFor();
    const records=await metadata();
    assert.equal(records.length,1);
    const [{id,...record}]=records;
    assert.deepEqual(record,{document_type:'other',file_name:fileName,media_type:'application/pdf',byte_size:bytes.length,
      classification,scan_status:'not_uploaded',status:'metadata_only',visibility:'internal',created_by:actor.id,
      policyholder_id:null,storage_key:null,content_sha256:null});
    await documents.getByText('Registro confirmado · '+id,{exact:true}).waitFor();
    expectedWrites.push({method:'POST',path:listPath,status:201});
    await row.getByRole('button',{name:'Subir archivo a cuarentena',exact:true}).click();
    await row.getByLabel('Archivo para el registro').setInputFiles({name:fileName,mimeType:'application/pdf',buffer:bytes});
    await row.getByRole('button',{name:'Revisar archivo',exact:true}).click();
    const confirm=row.getByRole('button',{name:'Confirmar envío a cuarentena',exact:true});
    await confirm.waitFor();
    assert.deepEqual(await metadata(),records);
    assert.deepEqual(writes,expectedWrites);
    const path=listPath+'/'+id+'/content';
    const loseAcknowledgement=classification==='internal';
    if (loseAcknowledgement) firstUpload=holdUploadResponse(path);
    const [request]=await Promise.all([
      page.waitForRequest(req=>req.method()==='POST' && new URL(req.url()).pathname===path),confirm.click(),
    ]);
    assert.equal(request.headers()['if-match'],'"1-1"');
    assert.equal(request.headers()['x-ocs-file-media-type'],'application/pdf');
    if (loseAcknowledgement) {
      assert.equal(await firstUpload.committed.promise,201);
      const key=request.headers()['idempotency-key'];
      const marker=await page.evaluate(({key,id})=>Object.entries(sessionStorage)
        .filter(([slot])=>slot.startsWith('ocs.staff-document-upload.v1:') && slot.endsWith(':'+id))
        .map(([,value])=>value===key),{key,id});
      assert.deepEqual(marker,[true]);
      const removed=await admin.query(`DELETE FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2
        AND operation='document.content.receive' AND idempotency_key=$3`,
        [agencyId,actor.id,createHash('sha256').update(key).digest('hex')]);
      assert.equal(removed.rowCount,1);
    } else {
      await documents.getByText(/Envío a cuarentena confirmado/).waitFor();
      expectedWrites.push({method:'POST',path,status:201});
    }
    const [uploaded]=await metadata();
    assert.equal(uploaded.status,'quarantined');
    assert.equal(uploaded.scan_status,'pending');
    assert.equal(uploaded.visibility,'internal');
    assert.equal(uploaded.content_sha256,createHash('sha256').update(bytes).digest('hex'));
    assert.equal(uploaded.storage_key,agencyId+'/'+id+'/'+uploaded.content_sha256+'.quarantine');
    assert.equal(await row.getByRole('button',{name:'Descargar archivo',exact:true}).count(),0);
    assert.equal(await row.getByRole('button',{name:'Configurar acceso al portal',exact:true}).count(),0);
    await scanStaffEntryFixture({admin,agencyId,documentId:id,privateStorageAdapter,expectedBytes:bytes,expectedOutcome:'clean',classification});
    if (loseAcknowledgement) {
      await page.reload();
      await page.locator('[data-staff-portfolio-open]').click();
      const search=page.locator('input[type=search]');
      await search.fill(claimNumber);
      await search.press('Enter');
      await page.locator('[data-staff-claim-open="'+claimId+'"]').click();
      await page.getByRole('button',{name:'Documentos del expediente',exact:true}).click();
      const lookupPath=listPath+'/'+id+'/content-upload-intent';
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='GET' && new URL(r.url()).pathname===lookupPath),
        documents.locator('[data-staff-document-upload-receipt-read]').click(),
      ]);
      assert.equal(response.status(),200);
      assert.equal(response.request().headers()['idempotency-key'],request.headers()['idempotency-key']);
      const versions=await admin.query('SELECT id FROM document_versions WHERE agency_id=$1 AND document_id=$2 ORDER BY blob_ordinal',[agencyId,id]);
      assert.equal(versions.rowCount,1);
      const artifactId=versions.rows[0].id;
      assert.deepEqual(await response.json(),{state:'created',artifactId,claimId,documentId:id});
      const recovered=documents.locator('[data-staff-document-upload-receipt-state="created"]');
      await recovered.waitFor();
      assert.ok((await recovered.textContent()).includes(artifactId));
      assert.equal(await page.evaluate(id=>Object.keys(sessionStorage).some(slot=>
        slot.startsWith('ocs.staff-document-upload.v1:') && slot.endsWith(':'+id)),id),false);
      assert.equal(firstUpload.attempts,1);
    } else await documents.getByRole('button',{name:'Actualizar documentos',exact:true}).click();
    await row.getByRole('button',{name:'Descargar archivo',exact:true}).waitFor();
    assert.equal(await row.getByRole('button',{name:'Configurar acceso al portal',exact:true}).count(),classification==='customer_shareable'?1:0);
    await verifyStaffDownload(page,row,uploaded);
    return {id,reference:uploaded};
  }

  async function changePublication(id,holder,publish) {
    const before=await publication(id);
    const row=findRow(before.file_name);
    const button=name=>row.getByRole('button',{name,exact:true});
    const manage='Configurar acceso al portal', revoke='Quitar acceso al portal';
    await button(publish?manage:revoke).click();
    if (publish) await row.getByLabel('Titular del expediente').selectOption(holder);
    const confirm=button(publish?'Confirmar acceso del titular':'Confirmar retirada de acceso');
    await confirm.waitFor();
    assert.deepEqual(await publication(id),before);
    assert.deepEqual(writes,expectedWrites);
    await confirm.click();
    await button(publish?revoke:manage).waitFor();
    assert.deepEqual(await publication(id),{...before,visibility:publish?'customer':'internal',
      policyholder_id:publish?holder:null,visibility_revision:before.visibility_revision+1});
    expectedWrites.push({method:'PUT',path:listPath+'/'+id+'/publication',status:200});
  }

  let portal;
  page.on('response',collect);
  try {
    const internal=await registerAndScan('internal');
    const shareable=await registerAndScan('customer_shareable');
    const seed=await publication(documentId);
    assert.equal(seed.visibility,'customer');
    assert.ok(seed.policyholder_id);
    portal=await openPortalDocumentProbe({staffPage:page,fixture:portalFixture,agencyId,claimId,documentId});
    await portal.checkPrivate(internal.id,internal.reference);
    await portal.checkDocument(shareable.id,false,shareable.reference);
    await portal.checkSeed(true,seed);
    await changePublication(shareable.id,seed.policyholder_id,true);
    await portal.checkDocument(shareable.id,true,shareable.reference);
    await changePublication(shareable.id,seed.policyholder_id,false);
    await portal.checkDocument(shareable.id,false,shareable.reference);
    await changePublication(documentId,seed.policyholder_id,false);
    await portal.checkSeed(false,seed);
    await verifyStaffDownload(page,findRow(seed.file_name),seed);
    await changePublication(documentId,seed.policyholder_id,true);
    await portal.checkSeed(true,seed);
    assert.deepEqual(writes,expectedWrites);
    assert.equal(firstUpload.attempts,1);
    return writes;
  } finally {
    page.off('response',collect);
    await portal?.close();
  }
}
