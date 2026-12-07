import assert from 'node:assert/strict';
import { createPortalProductionClient } from '../../src/portal-production-client.js';

export async function openPortalDocumentProbe({staffPage,fixture,agencyId,claimId,documentId}) {
  const origin=new URL(staffPage.url()).origin;
  const context=await staffPage.context().browser().newContext({ignoreHTTPSErrors:true});
  const page=await context.newPage();
  const external=[];
  const anchor=origin+'/__test_portal_session__';
  const client=createPortalProductionClient({origin,fetchImpl:async(url,options)=>{
    const out=await page.evaluate(async({url,options})=>{
      const r=await fetch(url,options);
      return {status:r.status,type:r.headers.get('content-type'),body:await r.text()};
    },{url,options});
    return new Response(out.status===204?null:out.body,{status:out.status,headers:{'content-type':out.type??''}});
  }});
  try {
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin){external.push(url.origin);return route.abort();}
      if(url.href===anchor)return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Portal test session</title>'});
      return route.continue();
    });
    await page.goto(anchor);
    assert.equal((await context.cookies()).length,0);
    await client.initialize();
    assert.equal(client.snapshot.status,'anonymous');
    assert.equal(client.snapshot.agencyId,agencyId);
    await client.chooseChannels({method:'claim_zip',claimNumber:'OCS-26-01482',zipCode:'32801'});
    assert.deepEqual(client.snapshot.channels.map(x=>x.channel),['email']);
    await client.sendCode('email');
    assert.equal(fixture.providerCalls,0);
    assert.equal((await fixture.worker.processOne()).status,'delivered');
    assert.equal(fixture.providerCalls,1);
    await client.verify(fixture.takeCode());
    assert.equal(client.snapshot.status,'authenticated');
    const cookies=await context.cookies();
    assert.ok(cookies.some(c=>c.name==='__Host-ocs_portal_session' && c.secure && c.httpOnly && c.sameSite==='Strict'));
    assert.ok(!cookies.some(c=>c.name==='__Host-ocs_session'));
  } catch(error) {await context.close();throw error;}
  async function inspect(id) {
    return page.evaluate(async({claimId,id})=>{
      const options={credentials:'same-origin',cache:'no-store',redirect:'error'};
      const list=await fetch('/v1/portal/claims',options);
      const claim=(await list.json()).items.find(item=>item.id===claimId);
      const response=await fetch('/v1/portal/claims/'+claimId+'/documents/'+id+'/content',options);
      const bytes=await response.arrayBuffer();
      const digest=await crypto.subtle.digest('SHA-256',bytes);
      return {listStatus:list.status,claimVisible:Boolean(claim),listed:claim?.documents.some(d=>d.id===id),
        status:response.status,type:response.headers.get('content-type'),attachment:response.headers.get('content-disposition'),
        size:bytes.byteLength,hash:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')};
    },{claimId,id});
  }
  async function check(id,published,reference) {
    assert.match(reference.content_sha256,/^[a-f0-9]{64}$/);
    const fact=await inspect(id);
    assert.equal(fact.listStatus,200);
    assert.equal(fact.claimVisible,true);
    assert.equal(fact.listed,published);
    if(published){
      assert.equal(fact.status,200);
      assert.equal(fact.size,reference.byte_size);
      assert.equal(fact.hash,reference.content_sha256);
    } else {
      assert.equal(fact.status,404);
      assert.match(fact.type,/^application\/(?:problem\+)?json/);
      assert.equal(fact.attachment,null);
      assert.notEqual(fact.hash,reference.content_sha256);
    }
  }
  return {
    checkDocument:check,
    checkSeed:(published,reference)=>check(documentId,published,reference),
    checkPrivate:(id,reference)=>check(id,false,reference),
    async close(){try {await client.logout();assert.deepEqual(external,[]);}finally{client.dispose();await context.close();}},
  };
}
