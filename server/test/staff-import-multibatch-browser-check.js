import assert from 'node:assert/strict';
import {csvRow,csvText} from '../../src/staff-import-preview-test-fixture.js';

export async function verifyStaffMultibatchPreview(page,seededDraft,language,{admin,agencyId}){
  const read=key=>page.locator('[data-staff-import-center] [data-import-read-focus="'+key+'"]');
  const preview=key=>page.locator('[data-import-preview-focus="'+key+'"]');
  const seededId=seededDraft.rows[0].sourceRecordId;
  const rows=Array.from({length:100},(_,i)=>csvRow('NATIVE-FIRST-'+i));
  const suppliedNumber='t2315ß—revoked.ſ/link';
  const sourceIds=[seededId,'NATIVE-LAST','NATIVE-NUMBER-MATCH'];
  rows.push(csvRow(seededId),csvRow(sourceIds[1]),csvRow(sourceIds[2],{'claim number':suppliedNumber}));
  rows[0]['claim number']='ß.'+rows[100]['claim number'];
  const stored=await admin.query(`SELECT id,claim_number FROM claims WHERE agency_id=$1 AND
    upper(regexp_replace(claim_number,'[^A-Za-z0-9]','','g'))=
    upper(regexp_replace($2,'[^A-Za-z0-9]','','g'))`,[agencyId,suppliedNumber]);
  assert.equal(stored.rowCount,1);
  assert.equal(stored.rows[0].claim_number,'T2315-REVOKED-LINK');
  const effects=async()=>(await admin.query(`SELECT
    (SELECT count(*)::int FROM claims WHERE agency_id=$1) AS claims,
    (SELECT count(*)::int FROM import_batches WHERE agency_id=$1) AS batches,
    (SELECT count(*)::int FROM import_source_records WHERE agency_id=$1) AS lineage,
    (SELECT claim_number FROM claims WHERE agency_id=$1 AND id=$2) AS stored_number`,
    [agencyId,stored.rows[0].id])).rows[0];
  const before=await effects();
  const posts=[];
  const collect=response=>{
    const req=response.request(),path=new URL(response.url()).pathname;
    if(req.method()==='POST'&&path.startsWith('/v1/import-center/'))posts.push({path,status:response.status(),body:req.postDataJSON()});
  };
  page.on('response',collect);
  try{
    await read('open-preview').click();
    await preview('file').setInputFiles({name:'synthetic-multi.csv',mimeType:'text/csv',buffer:Buffer.from(csvText(rows))});
    await preview('batch').selectOption('1');
    assert.equal(await page.locator('[data-import-preview-row]').count(),0);
    assert.deepEqual(posts,[]);
    const [wire]=await Promise.all([
      page.waitForResponse(res=>res.request().method()==='POST' && new URL(res.url()).pathname==='/v1/import-center/preview'),
      preview('preview').click(),
    ]);
    const existing=page.locator('[data-import-preview-row="101"]'),candidate=page.locator('[data-import-preview-row="102"]');
    await existing.waitFor();
    assert.equal(await page.locator('[data-import-preview-row]').count(),3);
    assert.equal(await existing.getAttribute('data-import-preview-status'),'conflict');
    assert.equal(await page.locator('html').getAttribute('lang'),language);
    const english=language==='en';
    await existing.getByText((english?'Batch ':'Lote ')+seededDraft.batch.id+(english?' · Draft':' · Borrador'),{exact:true}).waitFor();
    await existing.getByText(english?'Claim number also appears in row 1 of the file.':'Número de expediente repetido en la fila 1 del archivo.',{exact:true}).waitFor();
    assert.ok((await existing.innerText()).includes(seededId));
    assert.ok((await existing.innerText()).includes(rows[100]['customer name']));
    assert.equal(await candidate.getAttribute('data-import-preview-status'),'new_candidate');
    assert.ok((await candidate.innerText()).includes('NATIVE-LAST'));
    const match=page.locator('[data-import-preview-row="103"]');
    assert.equal(await match.getAttribute('data-import-preview-status'),'existing_match');
    assert.ok((await match.innerText()).includes(suppliedNumber));
    const reviewed=(await wire.json()).rows.find(row=>row.sourceRecordId===sourceIds[2]);
    assert.equal(reviewed.status,'existing_match');
    assert.equal(reviewed.claim.claimNumber,suppliedNumber);
    assert.ok(reviewed.existingReference);
    assert.deepEqual(await effects(),before);
    assert.deepEqual(posts.map(({path,status})=>[path,status]),[['/v1/import-center/preview',200],['/v1/import-center/batches/reconcile',200]]);
    assert.deepEqual(posts[0].body.rows.map(row=>row['source record id']),sourceIds);
    assert.deepEqual(posts[1].body,{source:'ClaimWizard',sourceRecordIds:sourceIds});
    assert.doesNotMatch(JSON.stringify(posts),/NATIVE-FIRST|NEVER SEND|unused PRIVATE/);
    await page.getByRole('button',{name:/Volver al historial de importación|Back to import history/}).click();
    await read('refresh').waitFor();
    return {language,fileRows:103,reviewedFileRows:[101,102,103],reconciledSourceIds:3,normalizedStoredMatch:true,normalizedFileDuplicate:true,unchangedBusinessRows:true,identifiedSeededDraft:true,creationPosts:0};
  }finally{page.off('response',collect);}
}
