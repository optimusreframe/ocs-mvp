import {config,bundle,migrationNames,verifiedTenantDeployment,fakePool,productionAppOptions} from './production-database-pool-fixture.js';
import assert from 'node:assert/strict';
import { connect as connectTcp } from 'node:net';
import {request as httpRequest} from 'node:http';
import test from 'node:test';
import { createProductionDatabasePool, isVerifiedProductionDatabasePool, PRODUCTION_DATABASE_STATEMENT_TIMEOUT_MS } from '../production-database-pool.js';
import { buildApp, buildProductionApp, OCS_HTTP_CONNECTIONS_CHECKING_INTERVAL_MS, OCS_HTTP_CONNECTION_TIMEOUT_MS, OCS_HTTP_HEADERS_TIMEOUT_MS, OCS_HTTP_KEEP_ALIVE_TIMEOUT_MS, OCS_HTTP_MAX_REQUESTS_PER_SOCKET, OCS_HTTP_REQUEST_TIMEOUT_MS } from '../app.js';

async function captureProcessStdout(operation) {
  const chunks = [];
  const originalWrite = process.stdout.write;
  process.stdout.write = function write(chunk, encoding, callback) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    const done = typeof encoding === 'function' ? encoding : callback;
    if (typeof done === 'function') done();
    return true;
  };
  try { return { value: await operation(), output: chunks.join('') }; }
  finally { process.stdout.write = originalWrite; }
}

test('production pool attaches the password only in memory, verifies the role, and builds a shared rate-limit store', async t => {
  let fixture;
  const poolErrors = [];
  class PoolFixture extends fakePool() {
    constructor(options) { super(options); fixture = this; }
  }
  const result = await createProductionDatabasePool({
    config: config(), secretBundle: bundle(), PoolClass: PoolFixture,
    tenantDeployment: verifiedTenantDeployment(),
    onPoolError: (event) => poolErrors.push(event),
  });
  assert.equal(fixture.options.connectionTimeoutMillis, 10_000, 'production database connection attempts are bounded');
  assert.equal(fixture.options.statement_timeout, PRODUCTION_DATABASE_STATEMENT_TIMEOUT_MS, 'PostgreSQL cancels an in-flight startup or runtime statement after its server-side deadline');
  assert.equal(fixture.options.max, 20);
  assert.equal(fixture.options.application_name, 'ocs-production-app');
  assert.equal(fixture.listenerCount('error'), 1, 'idle-client errors have a process-safe handler');
  fixture.emit('error', Object.assign(new Error('synthetic secret-bearing database message'), { code: '08006' }));
  fixture.emit('error', Object.assign(new Error('unexpected sensitive error'), { code: 'contains-sensitive-data' }));
  fixture.emit('error', Object.assign(new Error('synthetic non-allowlisted SQLSTATE-looking code'), { code: 'A1B2C' }));
  assert.deepEqual(poolErrors, [{ code: '08006' }, { code: 'unknown' }, { code: 'unknown' }], 'only reviewed operational codes reach reporting');
  const url = new URL(fixture.options.connectionString);
  assert.equal(url.password, 'synthetic-pg-password');
  assert.equal(url.username, 'ocs_app_v2');
  assert.equal(url.searchParams.get('options'), '-c role=ocs_app');
  assert.deepEqual(result.databaseLoginEvidence, { loginRole: 'ocs_app_v2', effectiveRole: 'ocs_app' });
  assert.deepEqual(result.schema, { status: 'current', migrationCount: migrationNames.length });
  assert.deepEqual(result.agencyBinding, { agencyId: config().agencyId, databaseResourceId: 'db:unit-test', status: 'active' });
  assert.equal(result.rateLimitKeyMode, 'overlap');
  assert.equal(typeof result.rateLimitStoreClass, 'function');
  assert.equal(isVerifiedProductionDatabasePool(result), true);
  assert.equal(isVerifiedProductionDatabasePool({ ...result }), false, 'a copied preflight result cannot forge the database gate');
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'production';
  let app;
  let productionStorageWrites = 0;
  try {
    app = await buildProductionApp(productionAppOptions(result,{onStorageWrite:()=>{productionStorageWrites += 1;}}));
  } finally {
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
  t.after(()=>app.close());
  assert.equal(typeof app.inject, 'function', 'verified production dependencies construct a non-listening API');
  assert.equal(app.server.requestTimeout, OCS_HTTP_REQUEST_TIMEOUT_MS, 'the HTTP server bounds time spent receiving complete requests');
  assert.equal(app.server.headersTimeout, OCS_HTTP_HEADERS_TIMEOUT_MS, 'the HTTP parser bounds header receipt');
  assert.equal(app.server.connectionsCheckingInterval, OCS_HTTP_CONNECTIONS_CHECKING_INTERVAL_MS, 'incomplete request deadlines are checked at a bounded cadence');
  assert.equal(app.server.timeout, OCS_HTTP_CONNECTION_TIMEOUT_MS, 'inactive connections have a bounded socket timeout');
  assert.equal(app.server.keepAliveTimeout, OCS_HTTP_KEEP_ALIVE_TIMEOUT_MS, 'keep-alive sockets are retired promptly');
  assert.equal(app.server.maxRequestsPerSocket, OCS_HTTP_MAX_REQUESTS_PER_SOCKET, 'one keep-alive socket cannot be held indefinitely across requests');
  const { value: responses, output: processLogs } = await captureProcessStdout(async () => {
  const configurationQueriesStart=fixture.queryCalls.length;
  const publicConfiguration=await app.inject({method:'GET',url:'/v1/auth/portal/configuration',headers:{host:'ocs.example.invalid','x-ocs-agency-id':'22222222-2222-4222-8222-222222222222','x-ocs-demo-actor':'admin-b','x-forwarded-host':'foreign.example.invalid',cookie:'__Host-ocs_portal_session=invalid; __Host-ocs_session=invalid'}});
  assert.equal(publicConfiguration.statusCode,200,'Public Portal configuration requires only the pinned public Host');
  assert.deepEqual(publicConfiguration.json(),{agencyId:config().agencyId});assert.notEqual(config().agencyId,'11111111-1111-4111-8111-111111111111','non-demo fixture detects a hardcoded demo fallback');
  assert.match(publicConfiguration.headers['cache-control']??'',/no-store/);assert.equal(publicConfiguration.headers['referrer-policy'],'no-referrer');assert.equal(publicConfiguration.headers['set-cookie'],undefined);
  assert.ok(fixture.queryCalls.slice(configurationQueriesStart).every(({sql})=>sql.includes('WITH clock AS')),'configuration may use global rate limit but must not resolve cookies, members or customer data');
  const foreignConfiguration=await app.inject({method:'GET',url:'/v1/auth/portal/configuration',headers:{host:'foreign.example.invalid','x-forwarded-host':'ocs.example.invalid','x-forwarded-proto':'https'}});assert.equal(foreignConfiguration.statusCode,404);
  const selectedConfiguration=await app.inject({method:'GET',url:'/v1/auth/portal/configuration?agencyId=22222222-2222-4222-8222-222222222222',headers:{host:'ocs.example.invalid'}});assert.equal(selectedConfiguration.statusCode,400);assert.equal(selectedConfiguration.headers['set-cookie'],undefined);
  for(const [path,payload,expected]of [['/v1/auth/portal/step-up',{code:'000000'},401],['/v1/auth/portal/logout',undefined,204],['/v1/auth/portal/login/'+config().agencyId,{method:'claim_zip',claimNumber:'SYNTHETIC-T2310-UNKNOWN',zipCode:'32801'},503]]){
    const legit=await app.inject({method:'POST',url:path,headers:{host:'ocs.example.invalid',origin:'https://ocs.example.invalid','x-forwarded-proto':'http','x-forwarded-host':'foreign.example.invalid'},...(payload?{payload}:{})});
    assert.equal(legit.statusCode,expected,'Portal public HTTPS origin must be accepted over the internal HTTP transport without trusting forwarded headers: '+path);
    if(expected===204){assert.equal(legit.headers['set-cookie'].length,2);for(const cookie of legit.headers['set-cookie'])assert.match(cookie,/Max-Age=0; HttpOnly; Secure; SameSite=Strict/);}
    for(const origin of [undefined,'null','http://ocs.example.invalid','https://foreign.example.invalid','https://ocs.example.invalid:444','https://ocs.example.invalid.foreign.invalid']){
      const denied=await app.inject({method:'POST',url:path,headers:{host:'ocs.example.invalid',...(origin!==undefined?{origin}:{}),'x-forwarded-proto':'https','x-forwarded-host':'ocs.example.invalid'},...(payload?{payload}:{})});
      assert.equal(denied.statusCode,403,'Untrusted/downgraded/absent origin must fail before Portal credentials or delivery availability: '+path);
      assert.equal(denied.headers['set-cookie'],undefined);
    }
    const wrongHost=await app.inject({method:'POST',url:path,headers:{host:'foreign.example.invalid',origin:'https://ocs.example.invalid','x-forwarded-host':'ocs.example.invalid','x-forwarded-proto':'https'},...(payload?{payload}:{})});assert.equal(wrongHost.statusCode,404);
  }
  const crossTenantStaff = await app.inject({
    method: 'GET', url: '/v1/claims',
    headers: { host: 'ocs.example.invalid', cookie: '__Host-ocs_session=' + 's'.repeat(43), 'x-ocs-agency-id': '22222222-2222-4222-8222-222222222222' },
  });
  assert.equal(crossTenantStaff.statusCode, 404, 'a production agency runtime rejects a foreign selected-agency header');
  const crossTenantPortal = await app.inject({ method: 'GET', url: '/v1/portal/claims', headers: { host: 'ocs.example.invalid' } });
  assert.equal(crossTenantPortal.statusCode, 401, 'portal reads without an OCS-issued session are rejected before tenant resolution');
  const controlPlane = await app.inject({ method: 'GET', url: '/v1/platform/session', headers: { host: 'ocs.example.invalid' } });
  assert.equal(controlPlane.statusCode, 404, 'global platform operations stay outside the agency data plane');
  const wrongOrigin = await app.inject({ method: 'GET', url: '/v1/claims', headers: { host: 'other.example.invalid', 'x-forwarded-host': 'ocs.example.invalid', 'x-ocs-agency-id': config().agencyId } });
  assert.equal(wrongOrigin.statusCode, 404, 'a tenant runtime rejects requests routed through another public origin');
  const wrongOriginOnboarding = await app.inject({
    method: 'POST', url: '/v1/auth/agencies', headers: { host: 'other.example.invalid', origin: 'https://ocs.example.invalid' },
    payload: { displayName: 'Synthetic Wrong Origin', profile: { legalName: 'Synthetic LLC', contactEmail: 'origin@example.invalid', phone: '', city: '', website: '', licensedStates: ['FL'], brandColor: '#3056d3' } },
  });
  assert.equal(wrongOriginOnboarding.statusCode, 404, 'auth and onboarding routes are fenced by the dedicated public origin too');
  const healthThroughInternalHost = await app.inject({ method: 'GET', url: '/livez', headers: { host: 'internal-health.invalid' } });
  assert.equal(healthThroughInternalHost.statusCode, 200, 'liveness checks remain available to an internal probe host');
  const provisioned = await app.inject({
    method: 'POST', url: '/v1/auth/agencies',
    headers: { host: 'ocs.example.invalid', cookie: '__Host-ocs_session=' + 's'.repeat(43), origin: 'https://ocs.example.invalid' },
    payload: {
      displayName: 'Synthetic Agency',
      profile: { legalName: 'Synthetic Adjusting LLC', contactEmail: 'agency@example.invalid', phone: '', city: '', website: '', licensedStates: ['FL'], brandColor: '#3056d3' },
    },
  });
  return [crossTenantStaff, crossTenantPortal, controlPlane, wrongOrigin, wrongOriginOnboarding, healthThroughInternalHost, provisioned];
  });
  const [crossTenantStaff, crossTenantPortal, controlPlane, wrongOrigin, wrongOriginOnboarding, healthThroughInternalHost, provisioned] = responses;
  assert.ok(processLogs.length > 0, 'production app emitted default access observations to stdout');
  for (const response of responses) {
    const requestId = response.json()?.traceId;
    if (requestId) assert.equal(processLogs.includes(requestId), false, 'default process logs cannot be joined to an audit row by request ID');
  }
  assert.equal(provisioned.statusCode, 201, provisioned.body);
  const provisionCall = fixture.queryCalls.find(({ sql }) => sql.includes('app_provision_first_agency_with_profile'));
  assert.equal(provisionCall?.values[1], config().agencyId, 'first-agency onboarding creates the prebound tenant UUID');
  app.server.headersTimeout = 50;
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const publicConfigurationHttp=await new Promise((resolve,reject)=>{const request=httpRequest(new URL('/v1/auth/portal/configuration',address),{headers:{host:'ocs.example.invalid','x-ocs-agency-id':'22222222-2222-4222-8222-222222222222',connection:'close'}},response=>{const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,body:JSON.parse(Buffer.concat(chunks).toString())}));response.on('error',reject)});request.on('error',reject);request.end();});
  assert.equal(publicConfigurationHttp.status,200);assert.deepEqual(publicConfigurationHttp.body,{agencyId:config().agencyId});assert.equal(publicConfigurationHttp.headers['set-cookie'],undefined);
  const publicOriginLogout=await new Promise((resolve,reject)=>{const request=httpRequest(new URL('/v1/auth/portal/logout',address),{method:'POST',headers:{host:'ocs.example.invalid',origin:'https://ocs.example.invalid','x-forwarded-proto':'http',connection:'close'}},response=>{response.resume();response.on('end',()=>resolve(response));response.on('error',reject)});request.on('error',reject);request.end();});
  assert.equal(publicOriginLogout.statusCode,204,'Real HTTP backend must honor its pinned public HTTPS origin');
  assert.equal(publicOriginLogout.headers['set-cookie'].length,2);
  const queryCountBeforeSlowHeaders = fixture.queryCalls.length;
  let socket;
  let timeoutResponseLine;
  try {
    timeoutResponseLine = await new Promise((resolve, reject) => {
      const serverAddress = new URL(address);
      socket = connectTcp(Number(serverAddress.port), '127.0.0.1');
      let response = '';
      const timer = setTimeout(() => { socket.destroy(); reject(new Error('HTTP incomplete-request timeout did not fire')); }, 4000);
      socket.once('connect', () => socket.write('POST /v1/claims HTTP/1.1\r\nHost: ocs.example.invalid\r\nContent-Length: 1000'));
      socket.on('data', (chunk) => {
        response += chunk.toString('latin1');
        const statusLine = response.match(/^HTTP\/1\.[01] \d{3}[^\r\n]*/m)?.[0];
        if (statusLine) { clearTimeout(timer); resolve(statusLine); }
      });
      socket.once('error', (error) => { clearTimeout(timer); reject(error); });
    });
  } finally {
    socket?.destroy();
  }
  assert.match(timeoutResponseLine, /^HTTP\/1\.[01] 408\b/, 'the HTTP server rejects incomplete headers before the route handler runs');
  assert.equal(fixture.queryCalls.length, queryCountBeforeSlowHeaders, 'the incomplete request never reaches API middleware or queries the database');
  assert.equal(productionStorageWrites, 0, 'the incomplete request cannot create partial private document bytes');
  await app.close();
  const previousRuntimeForMismatch = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'production';
  try {
    assert.throws(() => buildProductionApp({
      config: {
        runtime: 'production', agencyId: '22222222-2222-4222-8222-222222222222', deploymentGeneration: 1, publicOrigin: 'https://ocs.example.invalid',
        documentRoot: '/tmp/ocs-production-agency-mismatch-test', oidc: { issuer: 'https://identity.example.invalid' },
      },
      secretBundle: {}, databasePreflight: result, privateStorageAdapter: {},
      resolvePortalIdentity: async () => null, resolveMitigationIdentity: async () => null,
    }), /required configuration and database gates/);
  } finally {
    if (previousRuntimeForMismatch === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntimeForMismatch;
  }
  await result.database.end();
});

test('production app builder accepts only explicit production configuration and verified dependencies', () => {
  assert.throws(() => buildProductionApp(), /requires production configuration/);
  assert.throws(() => buildProductionApp({ config: { runtime: 'local-development' } }), /requires production configuration/);
  assert.throws(() => buildProductionApp({
    config: { runtime: 'production', oidc: {}, documentRoot: '/tmp/ocs' },
    secretBundle: {},
    databasePreflight: { database: { query: async () => ({ rows: [] }) }, rateLimitStoreClass() {} },
    resolveMitigationIdentity: async () => null,
  }), /have not passed their required/);
});

test('HTTP body deadline rejects a partial policy upload before database or storage work', async () => {
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'local-development';
  const key = Buffer.alloc(32, 17).toString('base64url');
  let databaseCalls = 0;
  let storageWrites = 0;
  let app;
  try {
    app = await buildApp({
      pool: { async query() { databaseCalls += 1; throw new Error('unexpected query before complete upload body'); } },
      contactChallengeKeyRing: JSON.stringify({ activeKeyId: 'synthetic', keys: { synthetic: key } }),
      httpRequestTimeoutMs: 50,
      documentRoot: '/tmp/ocs-partial-policy-upload-test',
      privateStorageAdapter: {
        kind: 'synthetic-private-object-store',
        async write() { storageWrites += 1; }, async read() { return Buffer.alloc(0); }, async remove() {},
      },
    });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    let socket;
    let statusLine;
    try {
      statusLine = await new Promise((resolve, reject) => {
        const serverAddress = new URL(address);
        socket = connectTcp(Number(serverAddress.port), '127.0.0.1');
        let response = '';
        const timer = setTimeout(() => { socket.destroy(); reject(new Error('partial upload did not reach the request deadline')); }, 4000);
        socket.once('connect', () => socket.write([
          'POST /v1/clients/12111111-1111-4111-8111-111111111111/policy-documents/upload HTTP/1.1',
          'Host: 127.0.0.1', 'X-OCS-Demo-Actor: admin-a', 'Content-Type: application/octet-stream',
          'X-OCS-File-Media-Type: application/pdf', 'X-OCS-File-Name: synthetic-policy.pdf',
          'Content-Length: 1000', '', '',
        ].join('\r\n') + '%PDF-synthetic-partial'));
        socket.on('data', (chunk) => {
          response += chunk.toString('latin1');
          const line = response.match(/^HTTP\/1\.[01] \d{3}[^\r\n]*/m)?.[0];
          if (line) { clearTimeout(timer); resolve(line); }
        });
        socket.once('error', (error) => { clearTimeout(timer); reject(error); });
      });
    } finally {
      socket?.destroy();
      await app.close();
      app = null;
    }
    assert.match(statusLine, /^HTTP\/1\.[01] 408\b/);
    assert.equal(databaseCalls, 0, 'an incomplete request does not reach the local API database adapter');
    assert.equal(storageWrites, 0, 'an incomplete request cannot write partial policy bytes');
  } finally {
    if (app) await app.close().catch(() => {});
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
});

test('API construction closes a partially registered Fastify app after route setup fails', async () => {
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'local-development';
  let appClosed = false;
  const key = Buffer.alloc(32, 9).toString('base64url');
  try {
    await assert.rejects(buildApp({
      pool: { async query() { return { rows: [] }; } },
      contactChallengeKeyRing: JSON.stringify({ activeKeyId: 'synthetic', keys: { synthetic: key } }),
      privateStorageAdapter: {
        kind: 'synthetic-private-object-store',
        async write() {}, async read() { return Buffer.alloc(0); }, async remove() {},
      },
      documentRoot: '/tmp/ocs-app-build-failure-test-documents',
      observeRoute: function failRouteRegistration() {
        this.addHook('onClose', async () => { appClosed = true; });
        throw new Error('synthetic route registration failure');
      },
    }), /synthetic route registration failure/);
    assert.equal(appClosed, true, 'the partially constructed Fastify app runs its close hooks');
  } finally {
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
});

test('production pool refuses unretired legacy removal and closes after failed identity verification', async () => {
  let fixture;
  class ActiveLegacyPool extends fakePool() {
    constructor(options) { super(options); fixture = this; }
  }
  await assert.rejects(createProductionDatabasePool({
    config: config(),
    tenantDeployment: verifiedTenantDeployment(),
    secretBundle: bundle('ocs_app_v2', false),
    PoolClass: ActiveLegacyPool,
  }), /could not be safely configured or verified/);
  assert.equal(fixture.ended, true, 'a failed retirement gate closes the pool');

  let rejected;
  class WrongRolePool extends fakePool('ocs_admin') {
    constructor(options) { super(options); rejected = this; }
  }
  await assert.rejects(createProductionDatabasePool({ config: config(), tenantDeployment: verifiedTenantDeployment(), secretBundle: bundle(), PoolClass: WrongRolePool }), /could not be safely configured or verified/);
  assert.equal(rejected.ended, true, 'failed identity verification closes the pool');
});

test('production pool sanitizes a synchronous cleanup failure after failed preflight', async () => {
  class CleanupFailurePool extends fakePool('ocs_admin') {
    end() { throw new Error('synthetic-secret-bearing pool cleanup detail'); }
  }
  await assert.rejects(createProductionDatabasePool({
    config: config(), tenantDeployment: verifiedTenantDeployment(), secretBundle: bundle(), PoolClass: CleanupFailurePool,
  }), (error) => {
    assert.equal(error.message, 'Production database pool could not be safely configured or verified.');
    assert.doesNotMatch(error.message, /synthetic-secret-bearing|password|socket/i);
    return true;
  });
});

test('production pool fails closed when cleanup exceeds its deadline', async () => {
  let cleanupTimeoutObserved = false;
  class HangingCleanupPool extends fakePool('ocs_admin') {
    end() { return new Promise(() => {}); }
  }
  await assert.rejects(createProductionDatabasePool({
    config: config(), tenantDeployment: verifiedTenantDeployment(), secretBundle: bundle(), PoolClass: HangingCleanupPool,
    cleanupTimeoutMs: 10,
    onCleanupTimeout() { cleanupTimeoutObserved = true; },
  }), /could not be safely configured or verified/);
  assert.equal(cleanupTimeoutObserved, true, 'a production caller can terminate rather than release its lease around a still-open pool');
});

test('production pool refuses schema drift and closes the connection pool', async () => {
  let fixture;
  class OutdatedSchemaPool extends fakePool('ocs_app', false, false) {
    constructor(options) { super(options); fixture = this; }
  }
  await assert.rejects(createProductionDatabasePool({ config: config(), tenantDeployment: verifiedTenantDeployment(), secretBundle: bundle(), PoolClass: OutdatedSchemaPool }), /could not be safely configured or verified/);
  assert.equal(fixture.ended, true);
});

test('production pool refuses a database marker that differs from the signed manifest binding', async () => {
  let fixture;
  class WrongDatabasePool extends fakePool('ocs_app', true, true, 'db:another-agency') {
    constructor(options) { super(options); fixture = this; }
  }
  await assert.rejects(createProductionDatabasePool({
    config: config(), tenantDeployment: verifiedTenantDeployment(), secretBundle: bundle(), PoolClass: WrongDatabasePool,
  }), /could not be safely configured or verified/);
  assert.equal(fixture.ended, true, 'mismatched resource binding closes the candidate database pool');
});

test('production pool rejects credential routing overrides before constructing a pool', async () => {
  let constructed = false;
  class ShouldNotConstruct { constructor() { constructed = true; } }
  for (const parameter of ['host=attacker.example', 'user=ocs_admin', 'password=leak', 'dbname=unapproved']) {
    await assert.rejects(createProductionDatabasePool({
      config: { ...config(), databaseUrl: `${config().databaseUrl}&${parameter}` },
      tenantDeployment: verifiedTenantDeployment(),
      secretBundle: bundle(),
      PoolClass: ShouldNotConstruct,
    }), /could not be safely configured or verified/);
  }
  assert.equal(constructed, false);
});
