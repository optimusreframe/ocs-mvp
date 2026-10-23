import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse as parseYaml } from 'yaml';
import { buildApp } from '../app.js';
import { Pool } from 'pg';
import { assertLoopbackDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';

process.env.OCS_RUNTIME = 'local-development';
const pool = new Pool({ connectionString: assertLoopbackDatabaseUrl(localAppDatabaseUrl()).href, max: 3, application_name: 'ocs-local-api-test' });
const app = buildApp({ pool });
const A = { 'x-ocs-demo-actor': 'admin-a' };
const B = { 'x-ocs-demo-actor': 'adjuster-b' };
const withKey=(headers,key=randomUUID())=>({...headers,'idempotency-key':key});
const claimA = '61111111-1111-4111-8111-111111111111';
const claimB = '61111111-1111-4111-8111-222222222222';
const openApi=parseYaml(readFileSync(new URL('../../tasks/contracts/ocs-core-api-draft.yaml',import.meta.url),'utf8'));
const contractAjv=new Ajv2020({strict:false,allErrors:true});
addFormats(contractAjv);
contractAjv.addSchema({$id:'urn:ocs:openapi',components:{schemas:openApi.components.schemas}});
const assertOpenApiSchema=(name,value)=>{
  const validate=contractAjv.getSchema(`urn:ocs:openapi#/components/schemas/${name}`);
  assert.ok(validate,`OpenAPI schema ${name} is defined`);
  assert.equal(validate(value),true,`${name} response violates OpenAPI schema: ${JSON.stringify(validate.errors)}`);
};

before(async () => {
  const { rows } = await pool.query('SELECT current_user AS role, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user');
  assert.equal(rows[0]?.role, 'ocs_app');
  assert.equal(rows[0]?.rolsuper, false);
  assert.equal(rows[0]?.rolbypassrls, false);
  await app.ready();
});
after(async () => { await app.close(); await pool.end(); });

test('OpenAPI parses and gives each operation a unique ID', () => {
  assert.equal(openApi.openapi,'3.1.0');
  const operationIds=[];
  for(const pathItem of Object.values(openApi.paths)){
    for(const [method,operation] of Object.entries(pathItem)){
      if(['get','post','put','patch','delete'].includes(method)){
        assert.equal(typeof operation.operationId,'string');
        operationIds.push(operation.operationId);
      }
    }
  }
  assert.equal(new Set(operationIds).size,operationIds.length);
  assert.equal(openApi.paths['/claims/{claimId}/documents'].get.operationId,'listClaimDocumentMetadata');
  assert.equal(openApi.paths['/claims/{claimId}/activity'].get.operationId,'listClaimActivity');
  assert.equal(openApi.paths['/activity'].get.operationId,'listActivity');
});

test('health is local and protected routes require a fixed demo actor', async () => {
  const health = await app.inject({ method:'GET',url:'/healthz' });
  assert.equal(health.statusCode,200);
  assert.equal(health.json().externalServices,false);
  const denied = await app.inject({ method:'GET',url:'/v1/claims' });
  assert.equal(denied.statusCode,401);
  assert.equal(denied.headers['content-type'].startsWith('application/problem+json'),true);
  assert.equal(denied.json().status,401);
  assert.equal(typeof denied.json().traceId,'string');
  const unknown = await app.inject({ method:'GET',url:'/v1/claims',headers:{'x-ocs-demo-actor':'somebody'} });
  assert.equal(unknown.statusCode,401);
});

test('row-level security isolates claim lists and hides cross-agency IDs', async () => {
  const forA = await app.inject({ method:'GET',url:'/v1/claims',headers:A });
  const forB = await app.inject({ method:'GET',url:'/v1/claims',headers:B });
  assert.equal(forA.statusCode,200);
  assert.equal(forB.statusCode,200);
  assert.ok(forA.json().items.some(item=>item.id===claimA));
  assert.ok(!forA.json().items.some(item=>item.id===claimB));
  assert.ok(forB.json().items.some(item=>item.id===claimB));
  const hidden = await app.inject({ method:'GET',url:`/v1/claims/${claimB}`,headers:A });
  assert.equal(hidden.statusCode,404);
  const badCursor = await app.inject({ method:'GET',url:'/v1/claims?cursor=not-a-cursor',headers:A });
  assert.equal(badCursor.statusCode,400);
  assert.equal(badCursor.json().title,'Bad Request');
});

test('a permitted demo actor can create a tenant-scoped claim and audit it atomically', async () => {
  const claimKey=randomUUID();
  const claimPayload={
    clientId:'21111111-1111-4111-8111-111111111111',
    propertyId:'31111111-1111-4111-8111-111111111111',
    policyId:'41111111-1111-4111-8111-111111111111',
    policyholderIds:['22111111-1111-4111-8111-111111111111'],
    lossType:'water',lossDate:'2026-09-25',region:'FL'
  };
  const [created,replayed]=await Promise.all([
    app.inject({ method:'POST',url:'/v1/claims',headers:withKey(A,claimKey),payload:claimPayload }),
    app.inject({ method:'POST',url:'/v1/claims',headers:withKey(A,claimKey),payload:claimPayload }),
  ]);
  assert.equal(created.statusCode,201,created.body);
  assert.equal(replayed.statusCode,201,replayed.body);
  assert.equal(replayed.json().id,created.json().id);
  assert.equal(created.json().stage,'intake');
  assert.equal(created.json().status,'open');
  assert.deepEqual(created.json().policyholderIds,claimPayload.policyholderIds);
  const activity=await app.inject({method:'GET',url:'/v1/activity?limit=100',headers:A});
  assert.equal(activity.json().items.filter(event=>event.objectId===created.json().id&&event.eventType==='claim.created').length,1);
  const read = await app.inject({method:'GET',url:`/v1/claims/${created.json().id}`,headers:A});
  assert.equal(read.statusCode,200);
  const firstPage = await app.inject({ method:'GET',url:'/v1/claims?limit=1',headers:A });
  assert.equal(firstPage.statusCode,200);
  assert.equal(firstPage.json().items.length,1);
  assert.ok(firstPage.json().nextCursor);
  assert.match(JSON.parse(Buffer.from(firstPage.json().nextCursor,'base64url').toString('utf8')).updatedAt,/\.\d{6}Z$/);
  const secondPage = await app.inject({ method:'GET',url:`/v1/claims?limit=1&cursor=${encodeURIComponent(firstPage.json().nextCursor)}`,headers:A });
  assert.equal(secondPage.statusCode,200);
  assert.equal(secondPage.json().items.length,1);
  assert.notEqual(firstPage.json().items[0].id,secondPage.json().items[0].id);
  const forbidden = await app.inject({method:'POST',url:'/v1/claims',headers:withKey({'x-ocs-demo-actor':'accounting-a'}),payload:{
    clientId:'21111111-1111-4111-8111-111111111111',propertyId:'31111111-1111-4111-8111-111111111111',
    policyholderIds:['22111111-1111-4111-8111-111111111111'],lossType:'water',lossDate:'2026-09-25',region:'FL'
  }});
  assert.equal(forbidden.statusCode,403);
});

test('global audit summaries are admin-only and omit change payloads', async () => {
  const admin=await app.inject({method:'GET',url:'/v1/activity?limit=10',headers:A});
  assert.equal(admin.statusCode,200,admin.body);
  assertOpenApiSchema('AuditPage',admin.json());
  assert.ok(admin.json().items.length>0);
  assert.ok(admin.json().items.some(event=>event.eventType==='claim.created'));
  for(const event of admin.json().items){
    assert.equal(Object.hasOwn(event,'changes'),false);
    assert.equal(Object.hasOwn(event,'actorId'),false);
    assert.equal(typeof event.eventType,'string');
  }
  const adjuster=await app.inject({method:'GET',url:'/v1/activity',headers:{'x-ocs-demo-actor':'adjuster-a'}});
  assert.equal(adjuster.statusCode,403);
  const accounting=await app.inject({method:'GET',url:'/v1/activity',headers:{'x-ocs-demo-actor':'accounting-a'}});
  assert.equal(accounting.statusCode,403);
  const accountingClaims=await app.inject({method:'GET',url:'/v1/claims',headers:{'x-ocs-demo-actor':'accounting-a'}});
  assert.equal(accountingClaims.statusCode,403);
});

test('client CRUD is tenant-scoped, versioned, audited, and soft deletion is hidden', async () => {
  const createKey=randomUUID();
  const createPayload={displayName:'Synthetic CRUD Client · TEST'};
  const [created,replayed]=await Promise.all([
    app.inject({method:'POST',url:'/v1/clients',headers:withKey(A,createKey),payload:createPayload}),
    app.inject({method:'POST',url:'/v1/clients',headers:withKey(A,createKey),payload:createPayload}),
  ]);
  assert.equal(created.statusCode,201,created.body);
  assert.equal(replayed.statusCode,201,replayed.body);
  assert.equal(replayed.json().id,created.json().id);
  const id=created.json().id;
  const changedBody=await app.inject({method:'POST',url:'/v1/clients',headers:withKey(A,createKey),payload:{displayName:'Different intent'}});
  assert.equal(changedBody.statusCode,409);
  const property=await app.inject({method:'POST',url:'/v1/properties',headers:withKey(A),payload:{clientId:id,addressLine1:'500 Synthetic Demo Road',city:'Orlando',region:'FL',postalCode:'32801'}});
  assert.equal(property.statusCode,201,property.body);
  const policy=await app.inject({method:'POST',url:'/v1/policies',headers:withKey(A),payload:{clientId:id,propertyId:property.json().id,carrierName:'Synthetic Carrier',policyNumber:'TEST-ONLY-001',effectiveDate:'2026-01-01'}});
  assert.equal(policy.statusCode,201,policy.body);
  assert.equal(Object.hasOwn(policy.json(),'policyNumber'),false);
  assert.equal(policy.json().version,1);
  const read=await app.inject({method:'GET',url:`/v1/clients/${id}`,headers:A});
  assert.equal(read.statusCode,200);
  assert.equal(read.headers.etag,'"1"');
  const page=await app.inject({method:'GET',url:'/v1/clients?limit=1',headers:A});
  assert.equal(page.statusCode,200);
  assert.equal(page.json().items.length,1);
  assert.ok(page.json().nextCursor);
  const update=await app.inject({method:'PATCH',url:`/v1/clients/${id}`,headers:{...withKey(A),'if-match':'"1"'},payload:{displayName:'Synthetic CRUD Client Updated · TEST'}});
  assert.equal(update.statusCode,200);
  assert.equal(update.json().displayName,'Synthetic CRUD Client Updated · TEST');
  const stale=await app.inject({method:'PATCH',url:`/v1/clients/${id}`,headers:{...withKey(A),'if-match':'"1"'},payload:{phone:'+10000000000'}});
  assert.equal(stale.statusCode,412);
  const foreign=await app.inject({method:'GET',url:`/v1/clients/${id}`,headers:B});
  assert.equal(foreign.statusCode,404);
  const del=await app.inject({method:'DELETE',url:`/v1/clients/${id}`,headers:{...A,'if-match':'"2"'}});
  assert.equal(del.statusCode,200);
  assert.equal(del.json().status,'deleted');
  const after=await app.inject({method:'GET',url:`/v1/clients/${id}`,headers:A});
  assert.equal(after.statusCode,404);
  const claimForDeletedClient=await app.inject({method:'POST',url:'/v1/claims',headers:withKey(A),payload:{clientId:id,propertyId:property.json().id,policyId:policy.json().id,policyholderIds:[id],lossType:'wind',lossDate:'2026-09-25',region:'FL'}});
  assert.equal(claimForDeletedClient.statusCode,404);
  const invalid=await app.inject({method:'POST',url:'/v1/clients',headers:A,payload:{displayName:''}});
  assert.equal(invalid.statusCode,400);
  assert.equal(invalid.json().status,400);
  const missingKey=await app.inject({method:'POST',url:'/v1/clients',headers:A,payload:{displayName:'Synthetic missing key'}});
  assert.equal(missingKey.statusCode,400);
  assert.match(missingKey.json().detail,/Idempotency-Key/);
});

test('properties are tenant-scoped, searchable, cursor-paginated, and versioned', async () => {
  const clientId='21111111-1111-4111-8111-111111111111';
  const queryTerm=`Synthetic Property Cursor ${randomUUID()}`;
  const create=async suffix=>app.inject({method:'POST',url:'/v1/properties',headers:withKey(A),payload:{clientId,addressLine1:`${queryTerm} ${suffix}`,city:'Orlando',region:'FL',postalCode:'32801'}});
  const [older,newer]=await Promise.all([create('older'),create('newer')]);
  assert.equal(older.statusCode,201,older.body);
  assert.equal(newer.statusCode,201,newer.body);
  assert.equal(older.json().version,1);
  const query=`clientId=${clientId}&region=FL&status=active&q=${encodeURIComponent(queryTerm)}`;
  const first=await app.inject({method:'GET',url:`/v1/properties?${query}&limit=1`,headers:A});
  assert.equal(first.statusCode,200,first.body);
  assert.equal(first.json().items.length,1);
  assert.ok(first.json().nextCursor);
  const cursorValue=JSON.parse(Buffer.from(first.json().nextCursor,'base64url').toString('utf8'));
  assert.match(cursorValue.updatedAt,/\.\d{6}Z$/);
  const second=await app.inject({method:'GET',url:`/v1/properties?${query}&limit=1&cursor=${encodeURIComponent(first.json().nextCursor)}`,headers:A});
  assert.equal(second.statusCode,200,second.body);
  assert.equal(second.json().items.length,1,JSON.stringify({cursor:first.json().nextCursor,page:second.json()}));
  assert.notEqual(first.json().items[0].id,second.json().items[0].id);
  const id=newer.json().id;
  const detail=await app.inject({method:'GET',url:`/v1/properties/${id}`,headers:A});
  assert.equal(detail.statusCode,200);
  assert.equal(detail.headers.etag,'"1"');
  const hidden=await app.inject({method:'GET',url:`/v1/properties/${id}`,headers:B});
  assert.equal(hidden.statusCode,404);
  const key=randomUUID();
  const patchBody={region:'GA',status:'archived'};
  const patchHeaders={...withKey(A,key),'if-match':'"1"','content-type':'application/merge-patch+json'};
  const [archived,replayed]=await Promise.all([
    app.inject({method:'PATCH',url:`/v1/properties/${id}`,headers:patchHeaders,payload:JSON.stringify(patchBody)}),
    app.inject({method:'PATCH',url:`/v1/properties/${id}`,headers:patchHeaders,payload:JSON.stringify(patchBody)}),
  ]);
  assert.equal(archived.statusCode,200,archived.body);
  assert.equal(replayed.statusCode,200,replayed.body);
  assert.equal(archived.json().status,'archived');
  assert.equal(archived.json().region,'GA');
  assert.equal(archived.headers.etag,'"2"');
  const stale=await app.inject({method:'PATCH',url:`/v1/properties/${id}`,headers:{...withKey(A),'if-match':'"1"'},payload:{city:'Stale City'}});
  assert.equal(stale.statusCode,412);
  const restore=await app.inject({method:'PATCH',url:`/v1/properties/${id}`,headers:{...withKey(A),'if-match':'"2"'},payload:{status:'active'}});
  assert.equal(restore.statusCode,200);
  assert.equal(restore.json().status,'active');
  const activity=await app.inject({method:'GET',url:'/v1/activity?limit=100',headers:A});
  assert.equal(activity.json().items.filter(event=>event.objectId===id&&event.eventType==='property.archived').length,1);
});

test('policies are tenant-scoped, cursor-paginated, versioned, and never return policy numbers', async () => {
  const clientId='21111111-1111-4111-8111-111111111111';
  const propertyId='31111111-1111-4111-8111-111111111111';
  const carrier=`Synthetic Policy Carrier ${randomUUID()}`;
  const create=async suffix=>app.inject({method:'POST',url:'/v1/policies',headers:withKey(A),payload:{clientId,propertyId,carrierName:`${carrier} ${suffix}`,policyNumber:`SECRET-${randomUUID()}`,effectiveDate:'2026-01-01',expirationDate:'2026-12-31'}});
  const [older,newer]=await Promise.all([create('older'),create('newer')]);
  assert.equal(older.statusCode,201,older.body);
  assert.equal(newer.statusCode,201,newer.body);
  assert.equal(older.json().version,1);
  assert.equal(Object.hasOwn(older.json(),'policyNumber'),false);
  const query=`clientId=${clientId}&propertyId=${propertyId}&status=active&q=${encodeURIComponent(carrier)}`;
  const first=await app.inject({method:'GET',url:`/v1/policies?${query}&limit=1`,headers:A});
  assert.equal(first.statusCode,200,first.body);
  assert.equal(first.json().items.length,1);
  assert.ok(first.json().nextCursor);
  assert.equal(Object.hasOwn(first.json().items[0],'policyNumber'),false);
  assert.match(JSON.parse(Buffer.from(first.json().nextCursor,'base64url').toString('utf8')).updatedAt,/\.\d{6}Z$/);
  const second=await app.inject({method:'GET',url:`/v1/policies?${query}&limit=1&cursor=${encodeURIComponent(first.json().nextCursor)}`,headers:A});
  assert.equal(second.statusCode,200,second.body);
  assert.equal(second.json().items.length,1);
  assert.notEqual(first.json().items[0].id,second.json().items[0].id);
  const id=newer.json().id;
  const detail=await app.inject({method:'GET',url:`/v1/policies/${id}`,headers:A});
  assert.equal(detail.statusCode,200);
  assert.equal(detail.headers.etag,'"1"');
  assert.equal(Object.hasOwn(detail.json(),'policyNumber'),false);
  const hidden=await app.inject({method:'GET',url:`/v1/policies/${id}`,headers:B});
  assert.equal(hidden.statusCode,404);
  const secret=`SYNTHETIC-SECRET-${randomUUID()}`;
  const key=randomUUID();
  const patchBody={carrierName:`${carrier} updated`,policyNumber:secret,status:'archived'};
  const patchHeaders={...withKey(A,key),'if-match':'"1"','content-type':'application/merge-patch+json'};
  const [archived,replayed]=await Promise.all([
    app.inject({method:'PATCH',url:`/v1/policies/${id}`,headers:patchHeaders,payload:JSON.stringify(patchBody)}),
    app.inject({method:'PATCH',url:`/v1/policies/${id}`,headers:patchHeaders,payload:JSON.stringify(patchBody)}),
  ]);
  assert.equal(archived.statusCode,200,archived.body);
  assert.equal(replayed.statusCode,200,replayed.body);
  assert.equal(archived.json().status,'archived');
  assert.equal(archived.headers.etag,'"2"');
  assert.equal(Object.hasOwn(archived.json(),'policyNumber'),false);
  assert.equal(JSON.stringify(archived.json()).includes(secret),false);
  const stale=await app.inject({method:'PATCH',url:`/v1/policies/${id}`,headers:{...withKey(A),'if-match':'"1"'},payload:{carrierName:'Stale Carrier'}});
  assert.equal(stale.statusCode,412);
  const active=await app.inject({method:'PATCH',url:`/v1/policies/${id}`,headers:{...withKey(A),'if-match':'"2"'},payload:{status:'active'}});
  assert.equal(active.statusCode,200);
  const invalidDate=await app.inject({method:'PATCH',url:`/v1/policies/${id}`,headers:{...withKey(A),'if-match':'"3"'},payload:{effectiveDate:'2027-01-01'}});
  assert.equal(invalidDate.statusCode,422);
  const activity=await app.inject({method:'GET',url:'/v1/activity?limit=100',headers:A});
  assert.equal(activity.json().items.filter(event=>event.objectId===id&&event.eventType==='policy.archived').length,1);
  assert.equal(JSON.stringify(activity.json()).includes(secret),false);
});

test('claim updates use optimistic version checks and audit successful changes', async () => {
  const first = await app.inject({ method:'GET',url:`/v1/claims/${claimA}`,headers:A });
  assert.equal(first.statusCode,200);
  const stale = await app.inject({ method:'PATCH',url:`/v1/claims/${claimA}`,headers:{...withKey(A),'if-match':'"0"'},payload:{lossType:'fire'} });
  assert.equal(stale.statusCode,412);
  const version = first.json().version;
  const update = await app.inject({ method:'PATCH',url:`/v1/claims/${claimA}`,headers:{...withKey(A),'if-match':`"${version}"`},payload:{lossType:'wind'} });
  assert.equal(update.statusCode,200);
  assert.equal(update.json().lossType,'wind');
  const activity = await app.inject({ method:'GET',url:'/v1/activity?limit=20',headers:A });
  assert.equal(activity.statusCode,200);
  assert.ok(activity.json().items.some(event=>event.objectId===claimA&&event.eventType==='claim.updated'));
});

test('assignment enforces regional adjuster licensing', async () => {
  const claim = await app.inject({ method:'GET',url:`/v1/claims/${claimA}`,headers:A });
  const response = await app.inject({ method:'POST',url:`/v1/claims/${claimA}/assignments`,headers:{...withKey(A),'if-match':`"${claim.json().version}"`},payload:{assigneeMembershipId:'71111111-1111-4111-8111-222222222222'} });
  assert.equal(response.statusCode,404); // foreign membership is invisible through RLS
});

test('task update uses ETags, idempotent writes, allowed states, and audit', async () => {
  const outOfScopeCreate=await app.inject({method:'POST',url:'/v1/tasks',headers:withKey({'x-ocs-demo-actor':'assistant-a'}),payload:{claimId:claimA,title:'Out of scope task',assigneeMembershipId:'71111111-1111-4111-8111-aaaaaaaaaaaa',priority:'normal'}});
  assert.equal(outOfScopeCreate.statusCode,404);
  const created=await app.inject({method:'POST',url:'/v1/tasks',headers:withKey(A),payload:{claimId:claimA,title:'Synthetic follow-up',assigneeMembershipId:'71111111-1111-4111-8111-aaaaaaaaaaaa',priority:'normal'}});
  assert.equal(created.statusCode,201,created.body);
  assert.equal(created.json().status,'open');
  assert.equal(created.json().version,1);
  assert.equal(typeof created.json().createdAt,'string');
  const read=await app.inject({method:'GET',url:`/v1/tasks/${created.json().id}`,headers:A});
  assert.equal(read.statusCode,200,read.body);
  assert.equal(read.headers.etag,'"1"');
  const assigneeRead=await app.inject({method:'GET',url:`/v1/tasks/${created.json().id}`,headers:{'x-ocs-demo-actor':'adjuster-a'}});
  assert.equal(assigneeRead.statusCode,200);
  const outOfScopeRead=await app.inject({method:'GET',url:`/v1/tasks/${created.json().id}`,headers:{'x-ocs-demo-actor':'assistant-a'}});
  assert.equal(outOfScopeRead.statusCode,404);
  const outOfScope=await app.inject({method:'PATCH',url:`/v1/tasks/${created.json().id}`,headers:{...withKey({'x-ocs-demo-actor':'assistant-a'}),'if-match':'"1"'},payload:{title:'Out of scope edit'}});
  assert.equal(outOfScope.statusCode,404);
  const key=randomUUID();
  const patchBody={title:'Synthetic follow-up updated',status:'blocked'};
  const patchHeaders={...withKey(A,key),'if-match':'"1"','content-type':'application/merge-patch+json'};
  const [updated,replayed]=await Promise.all([
    app.inject({method:'PATCH',url:`/v1/tasks/${created.json().id}`,headers:patchHeaders,payload:JSON.stringify(patchBody)}),
    app.inject({method:'PATCH',url:`/v1/tasks/${created.json().id}`,headers:patchHeaders,payload:JSON.stringify(patchBody)}),
  ]);
  assert.equal(updated.statusCode,200,updated.body);
  assert.equal(replayed.statusCode,200,replayed.body);
  assert.equal(replayed.json().id,updated.json().id);
  assert.equal(updated.json().status,'blocked');
  assert.equal(updated.headers.etag,'"2"');
  const stale=await app.inject({method:'PATCH',url:`/v1/tasks/${created.json().id}`,headers:{...withKey(A),'if-match':'"1"'},payload:{priority:'high'}});
  assert.equal(stale.statusCode,412);
  const completion=await app.inject({method:'PATCH',url:`/v1/tasks/${created.json().id}`,headers:{...withKey(A),'if-match':'"2"'},payload:{status:'done'}});
  assert.equal(completion.statusCode,422);
  const activity=await app.inject({method:'GET',url:'/v1/activity?limit=100',headers:A});
  assert.equal(activity.json().items.filter(event=>event.objectId===created.json().id&&event.eventType==='task.updated').length,1);
});

test('task list filters, paginates, and enforces actor scope', async () => {
  const taskPayload=(suffix)=>({claimId:claimA,title:`Synthetic task-list-fixture ${suffix}`,assigneeMembershipId:'71111111-1111-4111-8111-aaaaaaaaaaaa',priority:'normal'});
  for(const suffix of ['older','newer']){
    const created=await app.inject({method:'POST',url:'/v1/tasks',headers:withKey(A),payload:taskPayload(suffix)});
    assert.equal(created.statusCode,201,created.body);
  }
  const query='q=Synthetic%20task-list-fixture&status=open&claimId='+claimA+'&assigneeMembershipId=71111111-1111-4111-8111-aaaaaaaaaaaa';
  const first=await app.inject({method:'GET',url:`/v1/tasks?${query}&limit=1`,headers:A});
  assert.equal(first.statusCode,200,first.body);
  assert.equal(first.json().items.length,1);
  assert.ok(first.json().nextCursor);
  assert.match(JSON.parse(Buffer.from(first.json().nextCursor,'base64url').toString('utf8')).updatedAt,/\.\d{6}Z$/);
  const second=await app.inject({method:'GET',url:`/v1/tasks?${query}&limit=1&cursor=${encodeURIComponent(first.json().nextCursor)}`,headers:A});
  assert.equal(second.statusCode,200,second.body);
  assert.equal(second.json().items.length,1);
  assert.notEqual(first.json().items[0].id,second.json().items[0].id);
  const scoped=await app.inject({method:'GET',url:'/v1/tasks?q=Synthetic%20task-list-fixture',headers:{'x-ocs-demo-actor':'assistant-a'}});
  assert.equal(scoped.statusCode,200);
  assert.equal(scoped.json().items.length,0);
  const noPermission=await app.inject({method:'GET',url:'/v1/tasks',headers:{'x-ocs-demo-actor':'accounting-a'}});
  assert.equal(noPermission.statusCode,403);
  const invalidCursor=Buffer.from(JSON.stringify({updatedAt:'bad-date',id:'bad-id'})).toString('base64url');
  const invalid=await app.inject({method:'GET',url:`/v1/tasks?cursor=${invalidCursor}`,headers:A});
  assert.equal(invalid.statusCode,400);
});

test('document metadata remains internal and workflow requirements fail closed', async () => {
  const docSuffix=randomUUID();
  const document = await app.inject({ method:'POST',url:`/v1/claims/${claimA}/documents`,headers:withKey(A),payload:{fileName:`synthetic-estimate-${docSuffix}.pdf`,mediaType:'application/pdf',documentType:'estimate',classification:'customer_shareable'} });
  assert.equal(document.statusCode,201);
  assertOpenApiSchema('Document',document.json());
  assert.equal(document.json().status,'metadata_only');
  assert.equal(document.json().scanStatus,'not_uploaded');
  assert.equal(document.json().visibility,'internal');
  assert.equal(document.json().version,1);
  assert.equal(document.json().visibilityRevision,1);
  const second = await app.inject({ method:'POST',url:`/v1/claims/${claimA}/documents`,headers:withKey(A),payload:{fileName:`synthetic-photo-${docSuffix}.jpg`,mediaType:'image/jpeg',documentType:'photo',classification:'internal'} });
  assert.equal(second.statusCode,201,second.body);
  const firstPage = await app.inject({ method:'GET',url:`/v1/claims/${claimA}/documents?limit=1`,headers:A });
  assert.equal(firstPage.statusCode,200,firstPage.body);
  assertOpenApiSchema('DocumentPage',firstPage.json());
  assert.equal(firstPage.json().items.length,1);
  assert.ok(firstPage.json().nextCursor);
  const nextPage = await app.inject({ method:'GET',url:`/v1/claims/${claimA}/documents?limit=1&cursor=${encodeURIComponent(firstPage.json().nextCursor)}`,headers:A });
  assert.equal(nextPage.statusCode,200,nextPage.body);
  assert.equal(nextPage.json().items.length,1);
  assert.notEqual(nextPage.json().items[0].id,firstPage.json().items[0].id);
  const filtered = await app.inject({ method:'GET',url:`/v1/claims/${claimA}/documents?documentType=estimate&q=${docSuffix}`,headers:A });
  assert.equal(filtered.statusCode,200,filtered.body);
  assert.equal(filtered.json().items.length,1);
  const detail = await app.inject({ method:'GET',url:`/v1/claims/${claimA}/documents/${document.json().id}`,headers:A });
  assert.equal(detail.statusCode,200,detail.body);
  assertOpenApiSchema('Document',detail.json());
  assert.equal(detail.headers.etag,'"1-1"');
  for (const field of ['content','downloadUrl','url','storageKey']) assert.equal(Object.hasOwn(detail.json(),field),false);
  const adjusterRead = await app.inject({ method:'GET',url:`/v1/claims/${claimA}/documents/${document.json().id}`,headers:{'x-ocs-demo-actor':'adjuster-a'} });
  assert.equal(adjusterRead.statusCode,200);
  const assistantOutOfScope = await app.inject({ method:'GET',url:`/v1/claims/${claimA}/documents`,headers:{'x-ocs-demo-actor':'assistant-a'} });
  assert.equal(assistantOutOfScope.statusCode,404);
  const accountingDenied = await app.inject({ method:'GET',url:`/v1/claims/${claimA}/documents`,headers:{'x-ocs-demo-actor':'accounting-a'} });
  assert.equal(accountingDenied.statusCode,403);
  const otherAgency = await app.inject({ method:'GET',url:`/v1/claims/${claimB}/documents`,headers:A });
  assert.equal(otherAgency.statusCode,404);
  const timelinePage = await app.inject({ method:'GET',url:`/v1/claims/${claimA}/activity?limit=1`,headers:A });
  assert.equal(timelinePage.statusCode,200,timelinePage.body);
  assertOpenApiSchema('ClaimActivityPage',timelinePage.json());
  assert.equal(timelinePage.json().items.length,1);
  assert.ok(timelinePage.json().nextCursor);
  assert.match(JSON.parse(Buffer.from(timelinePage.json().nextCursor,'base64url').toString('utf8')).occurredAt,/\.\d{6}Z$/);
  const timelineNext = await app.inject({ method:'GET',url:`/v1/claims/${claimA}/activity?limit=1&cursor=${encodeURIComponent(timelinePage.json().nextCursor)}`,headers:A });
  assert.equal(timelineNext.statusCode,200,timelineNext.body);
  assert.notEqual(timelinePage.json().items[0].id,timelineNext.json().items[0].id);
  const timelineAll = await app.inject({ method:'GET',url:`/v1/claims/${claimA}/activity?limit=100`,headers:A });
  assert.equal(timelineAll.statusCode,200,timelineAll.body);
  assert.ok(timelineAll.json().items.some(event=>event.objectId===document.json().id&&event.eventType==='document.metadata_registered'));
  for(const event of timelineAll.json().items){
    assert.equal(Object.hasOwn(event,'changes'),false);
    assert.equal(Object.hasOwn(event,'actorId'),false);
  }
  const timelineScopeDenied = await app.inject({ method:'GET',url:`/v1/claims/${claimA}/activity`,headers:{'x-ocs-demo-actor':'assistant-a'} });
  assert.equal(timelineScopeDenied.statusCode,404);
  const timelineAgencyDenied = await app.inject({ method:'GET',url:`/v1/claims/${claimB}/activity`,headers:A });
  assert.equal(timelineAgencyDenied.statusCode,404);
  const claim = await app.inject({ method:'GET',url:`/v1/claims/${claimA}`,headers:A });
  const transition = await app.inject({ method:'POST',url:`/v1/claims/${claimA}/transitions`,headers:{...withKey(A),'if-match':`"${claim.json().version}"`},payload:{transitionKey:'submit-review'} });
  assert.equal(transition.statusCode,422);
});

test('RLS context is transaction-local and not retained by the pooled connection', async () => {
  const { rows } = await pool.query("SELECT current_setting('ocs.agency_id',true) AS agency_id");
  assert.equal(rows[0].agency_id, '');
});
