import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createServer,request} from 'node:http';
import {claimCommandFixture} from './claim-command-write-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';

const content=Buffer.from('%PDF-1.4\nSynthetic first upload\n%%EOF\n');
const replacement=Buffer.from('%PDF-1.4\nSynthetic replacement\n%%EOF\n');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {resolve,promise};};

async function setup(t,{classification='internal'}={}) {
  const {h,claimId,otherClaimId,http}=await claimCommandFixture(t);
  const actor=h.actors['admin-a'];
  h.setActor(actor);
  const metadata=await http('POST','/v1/claims/'+claimId+'/documents',{body:{
    fileName:'synthetic-first-upload.pdf',documentType:'other',classification,
    mediaType:'application/pdf',byteSize:content.length,
  }});
  assert.equal(metadata.status,201);
  const {id}=metadata.body, url='/v1/claims/'+claimId+'/documents/'+id;
  const origin='http://127.0.0.1:'+h.app.server.address().port;
  const send=(key,{base=origin,path=url+'/content',bytes=content,match='"1-1"'}={})=>fetch(base+path,{
    method:'POST',headers:{'content-type':'application/octet-stream','x-ocs-file-media-type':'application/pdf',
      'idempotency-key':key,...(match===null?{}:{'if-match':match})},body:bytes});
  const intent=(key,{cancel=false,path=url}={})=>http(cancel?'POST':'GET',path+'/content-upload-intent'+(cancel?'/cancel':''),{
    key,...(cancel?{body:{}}:{})});
  const artifacts=async()=>(await admin.query(`SELECT id,blob_ordinal,content_sha256 FROM document_versions
    WHERE agency_id=$1 AND document_id=$2 ORDER BY blob_ordinal`,[h.agency,id])).rows;
  const stored=async(actor,key)=>(await admin.query(`SELECT owner_membership_id,claim_id,document_id,state,artifact_id,request_hash
    FROM claim_document_content_upload_intents WHERE agency_id=$1 AND actor_id=$2 AND key_hash=$3`,
    [h.agency,actor.id,hash(key)])).rows;
  const document=async()=>(await admin.query('SELECT status,content_version,content_sha256 FROM documents WHERE agency_id=$1 AND id=$2',[h.agency,id])).rows[0];
  const audits=async()=>(await admin.query("SELECT event_type FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='document.content_quarantined'",[h.agency,id])).rowCount;
  const adjusterCaps=values=>admin.query("UPDATE agency_role_capabilities SET capabilities=$2,version=version+1 WHERE agency_id=$1 AND role='adjuster'",[h.agency,values]);
  function verify(out,state,artifactId=null) {
    assert.equal(out.status,200,JSON.stringify(out.body));
    assert.match(out.cache,/no-store/);
    assert.deepEqual(out.body,{claimId,documentId:id,state,artifactId});
  }
  return {h,actor,claimId,otherClaimId,id,url,origin,send,intent,artifacts,stored,document,audits,adjusterCaps,verify,http};
}

// The caller sees a real socket disconnect only after Fastify has returned the committed 201.
async function cutCommittedResponse(t,f) {
  const received=deferred();
  const relay=createServer(async(req,res)=>{
    try {
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const upstream=await fetch(f.origin+req.url,{method:req.method,headers:{
        'content-type':req.headers['content-type'],'x-ocs-file-media-type':req.headers['x-ocs-file-media-type'],
        'idempotency-key':req.headers['idempotency-key'],'if-match':req.headers['if-match'],
      },body:Buffer.concat(chunks)});
      await upstream.arrayBuffer();
      received.resolve(upstream.status);
    } catch {received.resolve(0);}
    res.destroy();
  });
  await new Promise(r=>relay.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{relay.closeAllConnections();relay.close(r);}));
  return {origin:'http://127.0.0.1:'+relay.address().port,status:received.promise};
}

test('first upload receipt after a lost HTTP 201 and purged snapshot identifies the exact original after replacement',async t=>{
  const f=await setup(t),key=randomUUID();
  f.verify(await f.intent(key),'unknown');
  assert.deepEqual(await f.stored(f.actor,key),[]);
  const relay=await cutCommittedResponse(t,f);
  await assert.rejects(f.send(key,{base:relay.origin}),e=>e instanceof TypeError && e.cause?.code==='UND_ERR_SOCKET');
  assert.equal(await relay.status,201);
  const [first]=await f.artifacts();
  assert.equal(first.blob_ordinal,1);assert.equal(first.content_sha256,hash(content));
  f.verify(await f.intent(key),'created',first.id);
  const next=await f.send(randomUUID(),{path:f.url+'/versions',bytes:replacement,match:'"2-1"'});
  assert.equal(next.status,201,await next.text());
  const purge=await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND operation='document.content.receive' RETURNING idempotency_key",[f.h.agency]);
  assert.equal(purge.rowCount,1);
  const versions=await f.artifacts();
  assert.equal(versions.length,2);assert.equal(versions[1].content_sha256,hash(replacement));
  assert.notEqual(versions[1].id,first.id);
  const current=await f.document(),priorAuditCount=await f.audits();
  assert.equal(priorAuditCount,2,'Both byte receives have one quarantine audit');
  const durable=await f.stored(f.actor,key);
  assert.equal(durable.length,1);
  const [{request_hash,...identity}]=durable;
  assert.match(request_hash,/^[a-f0-9]{64}$/);
  assert.deepEqual(identity,{owner_membership_id:f.actor.membershipId,claim_id:f.claimId,document_id:f.id,state:'created',artifact_id:first.id});
  for(const cancel of [false,true])f.verify(await f.intent(key,{cancel}),'created',first.id);
  assert.deepEqual(await f.stored(f.actor,key),durable);
  assert.deepEqual(await f.artifacts(),versions);
  assert.deepEqual(await f.document(),current);
  assert.equal(await f.audits(),priorAuditCount);
});

test('the same bytes and nonce presented by another actor cannot prove its own first upload',async t=>{
  const f=await setup(t),key=randomUUID(),otherKey=randomUUID();
  assert.equal((await f.send(key)).status,201);
  const [first]=await f.artifacts();
  await f.adjusterCaps(['claims.read','documents.read','documents.write']);
  f.h.setActor(f.h.actors['adjuster-a']);
  assert.equal((await f.http('GET',f.url)).status,200);
  for(const presented of [key,otherKey]){
    f.verify(await f.intent(presented),'unknown');
    const denied=await f.send(presented);
    assert.ok([409,412].includes(denied.status),'A completed initial upload rejects a new writer');
    f.verify(await f.intent(presented),'unknown');
  }
  f.verify(await f.intent(key,{cancel:true}),'cancelled');
  f.h.setActor(f.actor);
  f.verify(await f.intent(key),'created',first.id);
  assert.equal((await f.artifacts()).length,1);assert.equal(await f.audits(),1);
});

test('a reviewed future fence blocks the late original POST while leaving a fresh nonce free to upload',async t=>{
  const f=await setup(t),key=randomUUID();
  const original=await f.document();
  // The request is already on loopback but its final byte has not reached the body parser.
  const arrived=deferred();
  let lateRequest;
  const lateStatus=new Promise((resolve,reject)=>{
    lateRequest=request(new URL(f.url+'/content',f.origin),{method:'POST',headers:{
      'idempotency-key':key,'content-type':'application/octet-stream','content-length':content.length,
      'x-ocs-file-media-type':'application/pdf','if-match':'"1-1"',
    }},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
    lateRequest.on('error',reject);
    lateRequest.write(content.subarray(0,-1),()=>arrived.resolve());
  });
  t.after(()=>lateRequest.destroy());
  await arrived.promise;
  try{
    f.verify(await f.intent(key),'unknown');
    f.verify(await f.intent(key,{cancel:true}),'cancelled');
    f.verify(await f.intent(key,{cancel:true}),'cancelled');
  } finally {
    lateRequest.end(content.subarray(-1));
    await lateStatus;
  }
  assert.equal(await lateStatus,409);
  f.verify(await f.intent(key),'cancelled');
  assert.deepEqual(await f.stored(f.actor,key),[{owner_membership_id:f.actor.membershipId,claim_id:f.claimId,document_id:f.id,state:'cancelled',artifact_id:null,request_hash:null}]);
  const cancels=await admin.query("SELECT changes FROM audit_events WHERE agency_id=$1 AND event_type='document.content_upload_intent_cancelled'",[f.h.agency]);
  assert.deepEqual(cancels.rows,[{changes:{}}]);
  assert.deepEqual(await f.document(),original);
  assert.deepEqual(await f.artifacts(),[]);assert.equal(await f.audits(),0);
  const fresh=randomUUID();
  assert.equal((await f.send(fresh)).status,201);
  const [first]=await f.artifacts();
  f.verify(await f.intent(fresh),'created',first.id);
  f.verify(await f.intent(key),'cancelled');
});

test('first upload recovery rechecks current read/write, the claim and the historical artifact',async t=>{
  const f=await setup(t,{classification:'restricted'}),key=randomUUID();
  const caps=['claims.read','documents.read','documents.write'];
  await f.adjusterCaps(caps);
  await admin.query("UPDATE agency_access_policies SET document_access='all',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);
  f.h.setActor(f.h.actors['adjuster-a']);
  assert.equal((await f.send(key)).status,201);
  const [first]=await f.artifacts();
  await f.adjusterCaps(['claims.read','documents.read']);
  f.verify(await f.intent(key),'created',first.id);
  assert.equal((await f.intent(key,{cancel:true})).status,403);
  assert.equal((await f.send(key)).status,403);
  for(const insufficient of [['documents.read'],['claims.read']]){
    await f.adjusterCaps(insufficient);
    assert.equal((await f.intent(key)).status,403);
  }
  await f.adjusterCaps(caps);
  const foreign='/v1/claims/'+f.otherClaimId+'/documents/'+f.id;
  assert.equal((await f.intent(key,{path:foreign})).status,404);
  await admin.query("UPDATE documents SET classification='internal' WHERE agency_id=$1 AND id=$2",[f.h.agency,f.id]);
  await admin.query("UPDATE agency_access_policies SET document_access='standard_only',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);
  assert.equal((await f.http('GET',f.url)).status,200);
  for(const cancel of [false,true])assert.equal((await f.intent(key,{cancel})).status,404);
  assert.equal((await f.artifacts()).length,1);assert.equal(await f.audits(),1);
});

test('legacy first-upload metadata and matching artifact bytes cannot adopt an unproven nonce',async t=>{
  const f=await setup(t),key=randomUUID();
  assert.equal((await f.send(key)).status,201);
  const versions=await f.artifacts();
  // The old snapshot stored the response without an artifact or membership reference.
  const legacy=randomUUID();
  // Preserve the original canonical fingerprint before membership-bound first uploads or If-Match.
  const legacyRequestHash=hash(JSON.stringify({body:{byteSize:content.length,mediaType:'application/pdf',sha256:hash(content)},
    ifMatch:null,method:'POST',params:{claimId:f.claimId,documentId:f.id},route:'/v1/claims/:claimId/documents/:documentId/content'}));
  assert.notEqual((await f.stored(f.actor,key))[0].request_hash,legacyRequestHash);
  const copied=await admin.query(`INSERT INTO idempotency_records
    (agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
    SELECT agency_id,actor_id,operation,$2,$3,response_status,response_body,expires_at
    FROM idempotency_records WHERE agency_id=$1 AND operation='document.content.receive'`,[f.h.agency,legacy,legacyRequestHash]);
  assert.equal(copied.rowCount,1);
  for(const cancel of [false,true])assert.equal((await f.intent(legacy,{cancel})).status,409);
  const replay=await f.send(legacy,{match:null});
  assert.equal(replay.status,201);
  assert.equal((await replay.json()).id,f.id);
  assert.equal((await f.send(legacy)).status,409,'Adding a precondition changes the reviewed historical request');
  assert.deepEqual(await f.stored(f.actor,legacy),[]);
  f.verify(await f.intent(key),'created',versions[0].id);
  assert.deepEqual(await f.artifacts(),versions);
  assert.equal(await f.audits(),1);
});

test('a replacement membership of the original principal cannot adopt its retired membership receipt',async t=>{
  const f=await setup(t),key=randomUUID(),newMembership=randomUUID(),retiredUser=randomUUID();
  assert.equal((await f.send(key)).status,201);
  const [first]=await f.artifacts();
  f.verify(await f.intent(key),'created',first.id);
  await admin.query('INSERT INTO auth_principals(id) VALUES($1)',[retiredUser]);
  await admin.query("UPDATE memberships SET user_id=$3,status='revoked' WHERE agency_id=$1 AND id=$2",[f.h.agency,f.actor.membershipId,retiredUser]);
  await admin.query("INSERT INTO memberships(id,agency_id,user_id,role,status) VALUES($1,$2,$3,$4,'active')",[newMembership,f.h.agency,f.actor.id,f.actor.role]);
  f.h.setActor({...f.actor,membershipId:newMembership});
  assert.equal((await f.http('GET',f.url)).status,200);
  for(const cancel of [false,true]){
    const outcome=await f.intent(key,{cancel});
    assert.ok([404,409].includes(outcome.status),'The new membership cannot resolve or cancel the old upload');
    assert.ok(!JSON.stringify(outcome.body).includes(first.id));
  }
  assert.equal((await f.stored(f.actor,key))[0].owner_membership_id,f.actor.membershipId);
  assert.deepEqual(await f.artifacts(),[first]);assert.equal(await f.audits(),1);
});

test('first upload POST retains the existing document-only permission while receipt lookup checks claims.read',async t=>{
  const f=await setup(t),key=randomUUID();
  await f.adjusterCaps(['documents.read','documents.write']);
  f.h.setActor(f.h.actors['adjuster-a']);
  const first=await f.send(key);
  assert.equal(first.status,201);
  assert.equal((await f.send(key)).status,201);
  for(const cancel of [false,true])assert.equal((await f.intent(key,{cancel})).status,403);
  await f.adjusterCaps(['claims.read','documents.read']);
  const versions=await f.artifacts();
  assert.equal(versions.length,1);
  f.verify(await f.intent(key),'created',versions[0].id);
  assert.equal(await f.audits(),1);
});
