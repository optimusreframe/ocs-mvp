import {randomUUID,createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {importReadFixture,syntheticImportRows} from './staff-import-center-api-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {seedClaimWizardSummaries} from './claimwizard-proposal-summary-fixture.js';

export async function providerExceptionFixture(t) {
  const f=await importReadFixture(t,{recordCount:0,draftCount:0});
  const {worker}=await seedClaimWizardSummaries(admin,f.h.agency,f.requester.id,2);
  const rows=syntheticImportRows(randomUUID(),4);
  rows[0].lossDate='';
  rows[1].claimNumber=rows[2].claimNumber;
  const proposalId=randomUUID(),items=JSON.stringify(rows);
  await admin.query(`INSERT INTO provider_import_review_proposals
    (agency_id,id,source,page_key,checkpoint_version,snapshot_generation,worker_runtime_id,items,item_count,payload_hash)
    VALUES($1,$2,'ClaimWizard',$3,3,2,$4,$5,4,$6)`,[f.h.agency,proposalId,createHash('sha256').update(proposalId).digest('hex'),worker,items,
    createHash('sha256').update(items).digest()]);
  const path='/v1/import-center/provider-sync-proposals/'+proposalId;
  const decision={snapshotGeneration:2,checkpointVersion:3,mappingVersion:1,classification:'invalid'};
  async function send(method,ordinal,body,actor=f.requester) {
    f.h.setActor(actor);
    return f.h.app.inject({method,url:path+(ordinal==null?'/exceptions':'/rows/'+ordinal+'/exception'),payload:body});
  }
  async function convert(){
    const r=await f.produce('POST','provider-sync-proposals/'+proposalId+'/convert-reviewed',{snapshotGeneration:2,checkpointVersion:3,
      mappingVersion:1,rows:[{rowNumber:4,clientDecision:'create_new'}]},3);
    assert.equal(r.status,201,JSON.stringify(r.body));
    return r.body;
  }
  return {...f,rows,proposalId,path,decision,send,convert};
}
