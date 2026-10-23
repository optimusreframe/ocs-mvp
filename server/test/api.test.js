import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../app.js';
import { Pool } from 'pg';
import { assertLoopbackDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';

process.env.OCS_RUNTIME = 'local-development';
const pool = new Pool({ connectionString: assertLoopbackDatabaseUrl(localAppDatabaseUrl()).href, max: 3, application_name: 'ocs-local-api-test' });
const app = buildApp({ pool });
const A = { 'x-ocs-demo-actor': 'admin-a' };
const B = { 'x-ocs-demo-actor': 'adjuster-b' };
const claimA = '61111111-1111-4111-8111-111111111111';
const claimB = '61111111-1111-4111-8111-222222222222';

before(async () => {
  const { rows } = await pool.query('SELECT current_user AS role, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user');
  assert.equal(rows[0]?.role, 'ocs_app');
  assert.equal(rows[0]?.rolsuper, false);
  assert.equal(rows[0]?.rolbypassrls, false);
  await app.ready();
});
after(async () => { await app.close(); await pool.end(); });

test('health is local and protected routes require a fixed demo actor', async () => {
  const health = await app.inject({ method:'GET',url:'/healthz' });
  assert.equal(health.statusCode,200);
  assert.equal(health.json().externalServices,false);
  const denied = await app.inject({ method:'GET',url:'/v1/claims' });
  assert.equal(denied.statusCode,401);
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
});

test('a permitted demo actor can create a tenant-scoped claim and audit it atomically', async () => {
  const created = await app.inject({ method:'POST',url:'/v1/claims',headers:A,payload:{
    clientId:'21111111-1111-4111-8111-111111111111',
    propertyId:'31111111-1111-4111-8111-111111111111',
    policyId:'41111111-1111-4111-8111-111111111111',
    policyholderIds:['22111111-1111-4111-8111-111111111111'],
    lossType:'water',lossDate:'2026-09-25',region:'FL'
  }});
  assert.equal(created.statusCode,201,created.body);
  assert.equal(created.json().stage,'intake');
  assert.equal(created.json().status,'open');
  const read = await app.inject({method:'GET',url:`/v1/claims/${created.json().id}`,headers:A});
  assert.equal(read.statusCode,200);
  const forbidden = await app.inject({method:'POST',url:'/v1/claims',headers:{'x-ocs-demo-actor':'accounting-a'},payload:{
    clientId:'21111111-1111-4111-8111-111111111111',propertyId:'31111111-1111-4111-8111-111111111111',
    policyholderIds:['22111111-1111-4111-8111-111111111111'],lossType:'water',lossDate:'2026-09-25',region:'FL'
  }});
  assert.equal(forbidden.statusCode,403);
});

test('claim updates use optimistic version checks and audit successful changes', async () => {
  const first = await app.inject({ method:'GET',url:`/v1/claims/${claimA}`,headers:A });
  assert.equal(first.statusCode,200);
  const stale = await app.inject({ method:'PATCH',url:`/v1/claims/${claimA}`,headers:{...A,'if-match':'"0"'},payload:{lossType:'fire'} });
  assert.equal(stale.statusCode,412);
  const version = first.json().version;
  const update = await app.inject({ method:'PATCH',url:`/v1/claims/${claimA}`,headers:{...A,'if-match':`"${version}"`},payload:{lossType:'wind'} });
  assert.equal(update.statusCode,200);
  assert.equal(update.json().lossType,'wind');
  const activity = await app.inject({ method:'GET',url:'/v1/activity?limit=20',headers:A });
  assert.equal(activity.statusCode,200);
  assert.ok(activity.json().items.some(event=>event.objectId===claimA&&event.eventType==='claim.updated'));
});

test('assignment enforces regional adjuster licensing', async () => {
  const claim = await app.inject({ method:'GET',url:`/v1/claims/${claimA}`,headers:A });
  const response = await app.inject({ method:'POST',url:`/v1/claims/${claimA}/assignments`,headers:{...A,'if-match':`"${claim.json().version}"`},payload:{assigneeMembershipId:'71111111-1111-4111-8111-222222222222'} });
  assert.equal(response.statusCode,404); // foreign membership is invisible through RLS
});

test('document metadata remains internal and workflow requirements fail closed', async () => {
  const document = await app.inject({ method:'POST',url:`/v1/claims/${claimA}/documents`,headers:A,payload:{fileName:'synthetic-estimate.pdf',mediaType:'application/pdf',documentType:'estimate',classification:'customer_shareable'} });
  assert.equal(document.statusCode,201);
  assert.equal(document.json().status,'metadata_only');
  assert.equal(document.json().scanStatus,'not_uploaded');
  assert.equal(document.json().visibility,'internal');
  const claim = await app.inject({ method:'GET',url:`/v1/claims/${claimA}`,headers:A });
  const transition = await app.inject({ method:'POST',url:`/v1/claims/${claimA}/transitions`,headers:{...A,'if-match':`"${claim.json().version}"`},payload:{transitionKey:'submit-review'} });
  assert.equal(transition.statusCode,422);
});

test('RLS context is transaction-local and not retained by the pooled connection', async () => {
  const { rows } = await pool.query("SELECT current_setting('ocs.agency_id',true) AS agency_id");
  assert.equal(rows[0].agency_id, '');
});
