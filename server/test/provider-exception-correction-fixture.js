import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {providerExceptionFixture} from './provider-review-exception-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {syntheticImportRows} from './staff-import-center-api-fixture.js';

export async function correctionFixture(t) {
  const f=await providerExceptionFixture(t);
  const {proposalId,rows,send}=f;
  const {rows:[{worker}]}=await admin.query('SELECT worker_runtime_id AS worker FROM provider_import_review_proposals WHERE agency_id=$1 AND id=$2',[f.h.agency,proposalId]);
  const original={...rows[0],lossDate:'2026-11-01',sourceVersion:'corrected-v2'};
  function correct(method,body,actor=f.requester,row=1){
    f.h.setActor(actor);
    return f.h.app.inject({method,url:f.path+'/rows/'+row+'/exception/correction',payload:body});
  }
  async function admit(row=1,classification='invalid'){
    const response=await send('PUT',row,{...f.decision,classification});
    assert.equal(response.statusCode,200,response.body);return response.json();
  }
  async function target({checkpoint=4,items=[syntheticImportRows(randomUUID(),1)[0],original],selected=[2],apply=true}={}) {
    const id=randomUUID();
    await admin.query("UPDATE provider_import_source_status SET checkpoint_version=$2 WHERE agency_id=$1 AND source='ClaimWizard'",[f.h.agency,checkpoint]);
    await admin.query(`INSERT INTO provider_import_review_proposals(agency_id,id,source,page_key,snapshot_generation,checkpoint_version,
      worker_runtime_id,items,item_count,payload_hash) VALUES($1,$2,'ClaimWizard',$3,2,$4,$5,$6,$7,$8)`,[f.h.agency,id,
      randomBytes(32).toString('hex'),checkpoint,worker,JSON.stringify(items),items.length,randomBytes(32)]);
    const r=await f.produce('POST','provider-sync-proposals/'+id+'/convert-reviewed',{snapshotGeneration:2,checkpointVersion:checkpoint,mappingVersion:1,
      rows:selected.map(rowNumber=>({rowNumber,clientDecision:'create_new'}))},checkpoint);
    assert.equal(r.status,201,JSON.stringify(r.body));
    if(apply){
      assert.equal((await f.produce('POST','batches/'+r.body.batchId+'/submit',{},1)).status,200);
      const result=await f.produce('POST','batches/'+r.body.batchId+'/decision',{decision:'approve'},2,f.reviewer);
      assert.equal(result.status,200,JSON.stringify(result.body));
    }
    return {targetProposalId:id,targetBatchId:r.body.batchId,targetBatchVersion:apply?3:1};
  }
  return {...f,original,correct,admit,target};
}
