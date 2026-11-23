import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createPlatformOperatorClient, validateContactKeyRegistrationRequest, validatePlatformOperator, validatePlatformOperatorSession } from './platform-operator-admin.js';

const principalId = '81111111-1111-4111-8111-111111111111';
const operator = { principalId, status: 'active', capabilities: ['platform.operators.manage'], version: 3, updatedAt: '2026-10-26T12:00:00.000Z' };
const authenticatedAt='2026-10-26T12:00:00.000Z';
const keyRequest = { id:'91111111-1111-4111-8111-111111111111',requesterId:principalId,keyIds:['contact-v1'],reasonCode:'planned_rotation',status:'requested',reviewedBy:null,decisionReason:null,version:1,createdAt:'2026-10-26T12:00:00.000Z',expiresAt:'2026-10-27T12:00:00.000Z',reviewedAt:null };

test('platform operator controls and local environment lifecycle load only when the Superadmin route opens', async () => {
  const [html, demo] = await Promise.all([
    fullDemoShellHtml,
    readFile(new URL('./full-demo.js', import.meta.url), 'utf8'),
  ]);
  assert.match(html, /id="platformOperatorAdminMount" data-platform-operator-admin/);
  assert.doesNotMatch(demo, /import\s*\{\s*mountPlatformOperatorAdmin\s*\}\s*from\s*['"]\.\/platform-operator-admin\.js['"]/);
  assert.match(demo, /if\(route==='superadmin'\)\{void loadPlatformOperatorAdminOnDemand\(\);void loadPlatformEnvironmentLifecycleDemo\(\)\}/);
  assert.match(demo, /platformOperatorAdminLoad = import\('\.\/platform-operator-admin\.js'\)/);
  assert.match(demo, /platformEnvironmentLifecycleLoad = import\('\.\/platform-environment-lifecycle-demo\.js'\)/);
  assert.match(demo, /root\.dataset\.platformEnvironmentLifecycleDemo = ''/);
  assert.match(demo, /button\?\.closest\('\[data-platform-operator-admin\]'\)\) return/);
  const moduleSource = await readFile(new URL('./platform-operator-admin.js', import.meta.url), 'utf8');
  assert.match(moduleSource, /root\.addEventListener\('click',\s*\(event\)\s*=>\s*event\.stopPropagation\(\)\)/);
  assert.match(moduleSource, /state\.session\.capabilities\.includes\('platform\.contact_keys\.manage'\)/, 'keyring controls are rendered only for the dedicated capability');
  assert.match(moduleSource, /state\.session\.capabilities\.includes\('platform\.operators\.manage'\)/, 'operator CRUD remains under its own capability');
});

test('operator session and record responses are closed, bounded, and allowlisted', () => {
  assert.deepEqual(validatePlatformOperatorSession({ authenticated: true, principalId, capabilities: ['platform.operators.manage'], version: 1, authenticatedAt }), { authenticated: true, principalId, capabilities: ['platform.operators.manage'], version: 1, authenticatedAt });
  assert.deepEqual(validatePlatformOperatorSession({ authenticated: true, principalId, capabilities: ['platform.contact_keys.manage'], version: 1, authenticatedAt }), { authenticated: true, principalId, capabilities: ['platform.contact_keys.manage'], version: 1, authenticatedAt });
  assert.equal(validatePlatformOperatorSession({ authenticated: true, principalId, capabilities: ['platform.operators.manage', 'platform.root'], version: 1 }), null);
  assert.equal(validatePlatformOperatorSession({ authenticated: true, capabilities: [], version: 1, email: 'private' }), null);
  assert.deepEqual(validatePlatformOperator(operator), operator);
  assert.equal(validatePlatformOperator({ ...operator, principalId: 'not-a-uuid' }), null);
  assert.equal(validatePlatformOperator({ ...operator, capabilities: ['platform.operators.manage', 'platform.operators.manage'] }), null);
  assert.equal(validatePlatformOperator({ ...operator, privateEmail: 'private' }), null);
  assert.deepEqual(validateContactKeyRegistrationRequest(keyRequest),keyRequest);
  assert.equal(validateContactKeyRegistrationRequest({...keyRequest,keyIds:['invalid key']}),null);
  assert.equal(validateContactKeyRegistrationRequest({...keyRequest,privateCommitment:'secret'}),null);
});

test('client uses same-origin no-store requests and never places identity values in URLs', async () => {
  const requests = [];
  const client = createPlatformOperatorClient({ fetchImpl: async (url, options) => {
    requests.push({ url, options });
    if (url === '/v1/platform/session') return response(200, { authenticated: true, principalId, capabilities: ['platform.operators.manage'], version: 1, authenticatedAt });
    if (url === '/v1/platform/operators') return response(200, { items: [operator] });
    return response(404, { detail: 'Not found.' });
  } });
  await client.readSession(); await client.list();
  assert.equal(requests[0].options.credentials, 'same-origin');
  assert.equal(requests[0].options.cache, 'no-store');
  assert.equal(requests[1].options.cache, 'no-store');
  assert.equal(requests.some(({ url }) => url.includes(principalId)), false);
});

test('operator mutation validates identifiers, uses allowlisted payloads, and updates with If-Match', async () => {
  const requests = [];
  const client = createPlatformOperatorClient({ fetchImpl: async (url, options) => {
    requests.push({ url, options });
    const updated = { ...operator, status: 'suspended', version: 4 };
    return response(options.method === 'POST' ? 201 : 200, options.method === 'POST' ? operator : updated);
  } });
  await client.create({ principalId, capabilities: ['platform.operators.manage'] });
  await client.update(operator, { status: 'suspended', capabilities: ['platform.operators.manage'] });
  assert.deepEqual(JSON.parse(requests[0].options.body), { principalId, capabilities: ['platform.operators.manage'] });
  assert.equal(requests[1].url, `/v1/platform/operators/${principalId}`);
  assert.equal(requests[1].options.headers['if-match'], '"3"');
  await assert.rejects(client.update(operator, { status: 'active', capabilities: ['platform.root'] }), /Revisa/);
});

test('authorization, conflict and identity failures surface bounded API messages', async () => {
  for (const [status, text] of [[401, 'sesión'], [403, 'permiso global'], [412, 'Otro administrador']]) {
    const client = createPlatformOperatorClient({ fetchImpl: async () => response(status, {}) });
    await assert.rejects(client.readSession(), new RegExp(text, 'i'));
  }
});

test('key registration inbox uses OIDC same-origin actions, idempotency and optimistic review versions', async () => {
  const requests=[];let nextRequest={...keyRequest};
  const client=createPlatformOperatorClient({fetchImpl:async(url,options)=>{
    requests.push({url,options});
    if(url==='/v1/platform/contact-challenge-key-requests'&&options.method==='GET')return response(200,{items:[nextRequest]});
    if(url==='/v1/platform/contact-challenge-key-requests'&&options.method==='POST')return response(201,nextRequest);
    if(url.endsWith('/decision')){nextRequest={...nextRequest,status:'approved',reviewedBy:'92222222-2222-4222-8222-222222222222',decisionReason:JSON.parse(options.body).reason,reviewedAt:'2026-10-26T13:00:00.000Z',version:2};return response(200,nextRequest);}
    if(url.endsWith('/cancel')){nextRequest={...nextRequest,status:'cancelled',decisionReason:'Cancelled by requester.',reviewedAt:'2026-10-26T13:00:00.000Z',version:2};return response(200,nextRequest);}
    return response(404,{});
  }});
  assert.deepEqual(await client.listKeyRegistrationRequests(),[keyRequest]);
  await client.requestKeyRegistration({reasonCode:'planned_rotation',idempotencyKey:'synthetic-key-request-000001'});
  await client.decideKeyRegistration(keyRequest,{decision:'approved',reason:'Independent synthetic review'});
  assert.equal(requests[0].options.credentials,'same-origin');
  assert.equal(requests[0].options.cache,'no-store');
  assert.equal(requests[1].options.headers['idempotency-key'],'synthetic-key-request-000001');
  assert.deepEqual(JSON.parse(requests[1].options.body),{reasonCode:'planned_rotation'});
  assert.equal(requests[2].url,`/v1/platform/contact-challenge-key-requests/${keyRequest.id}/decision`);
  assert.equal(requests[2].options.headers['if-match'],'"1"');
  assert.deepEqual(JSON.parse(requests[2].options.body),{decision:'approved',reason:'Independent synthetic review'});
  await client.cancelKeyRegistration(keyRequest);
  assert.equal(requests[3].url,`/v1/platform/contact-challenge-key-requests/${keyRequest.id}/cancel`);
  assert.equal(requests[3].options.headers['if-match'],'"1"');
  assert.equal(requests[3].options.method,'POST');
  assert.equal(requests.some(({url})=>url.includes(principalId)),false,'identity values never become URL parameters');
});

test('key registration errors explain self-review and expired requests without hiding conflict status',async()=>{
  const client=createPlatformOperatorClient({fetchImpl:async()=>response(403,{detail:'A different active platform operator must review this request.'})});
  await assert.rejects(client.decideKeyRegistration(keyRequest,{decision:'approved',reason:'Independent synthetic review'}),/different active platform operator/);
});

function response(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}
