import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { claimCommandFixture } from './claim-command-write-fixture.js';
import { admin } from './staff-shared-view-api-fixture.js';
import { createStaffClaimsWorkspace } from '../../src/staff-claims-workspace.js';

async function setup(t) {
  const {h,claimId} = await claimCommandFixture(t);
  h.setActor(h.actors['admin-a']);
  const origin = 'http://127.0.0.1:'+h.app.server.address().port;
  const client = createStaffClaimsWorkspace({agencyId:h.agency,fetchImpl:(p,o)=>fetch(origin+p,o)});
  const file = new File(['%PDF-1.4\nPrivate synthetic intake\n%%EOF\n'],'synthetic-review.pdf',{type:'application/pdf'});
  const row = await client.createClaimDocument(claimId,{fileName:file.name,mediaType:file.type,byteSize:file.size,
    documentType:'other',classification:'internal'});
  async function send(key, match, value=file) {
    const response = await fetch(origin+'/v1/claims/'+claimId+'/documents/'+row.id+'/content',{method:'POST',
      headers:{'content-type':'application/octet-stream','x-ocs-file-media-type':file.type,'x-ocs-agency-id':h.agency,
        'idempotency-key':key,...(match?{'if-match':match}:{})},body:await value.arrayBuffer()});
    return response.status;
  }
  const captures = async () => (await admin.query('SELECT id FROM document_versions WHERE agency_id=$1 AND document_id=$2',[h.agency,row.id])).rowCount;
  return {client,file,row,send,captures,claimId};
}

test('a reviewed upload fences concurrent metadata changes and declared sizes before storing bytes', async t=>{
  const f = await setup(t);
  const next = await f.client.updateClaimDocument(f.claimId,f.row,{fileName:'changed-then-restored.pdf'});
  const current = await f.client.updateClaimDocument(f.claimId,next,{fileName:f.file.name});
  await assert.rejects(f.client.uploadClaimDocumentContent(f.claimId,f.row.id,f.file,randomUUID(),null,f.row),{status:412});
  const version = '"'+current.version+'-'+current.visibilityRevision+'"';
  assert.equal(await f.send(randomUUID(),version,new File(['%PDF-1.4\nwrong size'],'other.pdf')),412);
  assert.equal(await f.send(randomUUID(),'invalid'),400);
  assert.equal(await f.captures(),0);
  const key = randomUUID();
  const result = await f.client.uploadClaimDocumentContent(f.claimId,f.row.id,f.file,key,null,current);
  assert.equal(result.version,current.version+1);
  assert.equal(result.status,'quarantined');
  const replay = await f.client.uploadClaimDocumentContent(f.claimId,f.row.id,f.file,key,null,current);
  assert.deepEqual(replay,result);
  assert.equal(await f.send(key,'"1-1"'),409);
  assert.equal(await f.captures(),1);
});

test('an existing unguarded upload key keeps its original replay contract', async t=>{
  const f = await setup(t);
  const key = randomUUID();
  assert.equal(await f.send(key),201);
  assert.equal(await f.send(key),201);
  assert.equal(await f.send(key,'"1-1"'),409);
  assert.equal(await f.captures(),1);
});

test('two guarded submissions for the same metadata produce one quarantine object version', async t=>{
  const f=await setup(t);
  const outcomes=await Promise.all([f.send(randomUUID(),'"1-1"'),f.send(randomUUID(),'"1-1"')]);
  assert.deepEqual(outcomes.sort(),[201,409]);
  assert.equal(await f.captures(),1);
});
