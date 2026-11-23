import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = path.resolve(serverRoot, '..');
const clientRoot = path.join(repositoryRoot, 'src');
const managedApplicationRoots = [
  serverRoot,
  path.join(repositoryRoot, 'packages'),
  path.join(repositoryRoot, 'scripts'),
];

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : sourceFiles(absolute);
    return entry.isFile() && entry.name.endsWith('.js') && !entry.name.endsWith('.test.js')
      ? [absolute]
      : [];
  });
}

test('server outbound HTTP is limited to explicitly configured OIDC, Gmail/Sheets read-only and portal-delivery endpoints', () => {
  const calls = sourceFiles(serverRoot).flatMap((absolute) => {
    const relative = path.relative(serverRoot, absolute).replaceAll(path.sep, '/');
    return readFileSync(absolute, 'utf8').split('\n').flatMap((line, index) =>
      /\bfetchImpl\s*\(/.test(line) ? [{ relative, line: index + 1, source: line.trim() }] : []);
  });

  assert.deepEqual(calls.map(({ relative }) => relative).sort(), [
    'auth/oidc-code-exchange.js',
    'auth/oidc-id-token.js',
    'imports/gmail-readonly-provider.js',
    'imports/google-sheets-readonly-provider.js',
    'notifications/gmail-oauth-access-token-provider.js',
    'notifications/gmail-portal-delivery-provider.js',
    'notifications/vonage-portal-delivery-provider.js',
  ]);
  assert.match(calls.find(({ relative }) => relative.endsWith('oidc-code-exchange.js')).source, /fetchImpl\(endpoint/);
  assert.match(calls.find(({ relative }) => relative.endsWith('oidc-id-token.js')).source, /fetchImpl\(jwksUri/);

  const codeExchange = readFileSync(path.join(serverRoot, 'auth/oidc-code-exchange.js'), 'utf8');
  const idToken = readFileSync(path.join(serverRoot, 'auth/oidc-id-token.js'), 'utf8');
  assert.match(codeExchange, /requireHttps\(tokenEndpoint\)/);
  assert.match(codeExchange, /redirect:\s*'error'/);
  assert.match(codeExchange, /AbortSignal\.timeout\(requestTimeoutMs\)/);
  assert.match(idToken, /jwksUrl\.protocol\s*!==\s*'https:'/);
  assert.match(idToken, /redirect:\s*'error'/);
  assert.match(idToken, /AbortSignal\.timeout\(requestTimeoutMs\)/);
  const gmail = readFileSync(path.join(serverRoot, 'notifications/gmail-portal-delivery-provider.js'), 'utf8');
  const gmailOAuth = readFileSync(path.join(serverRoot, 'notifications/gmail-oauth-access-token-provider.js'), 'utf8');
  const gmailReadOnly = readFileSync(path.join(serverRoot, 'imports/gmail-readonly-provider.js'), 'utf8');
  const sheetsReadOnly = readFileSync(path.join(serverRoot, 'imports/google-sheets-readonly-provider.js'), 'utf8');
  const vonage = readFileSync(path.join(serverRoot, 'notifications/vonage-portal-delivery-provider.js'), 'utf8');
  assert.match(gmailOAuth, /https:\/\/oauth2\.googleapis\.com\/token/);
  assert.match(gmailOAuth, /fetchImpl\(GOOGLE_OAUTH_TOKEN_ENDPOINT/);
  assert.match(gmailOAuth, /redirect:\s*'error'/);
  assert.match(gmailOAuth, /createBoundedProviderSignal/);
  assert.match(gmail, /https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages\/send/);
  assert.match(gmail, /redirect:\s*'error'/);
  assert.match(gmail, /createBoundedProviderSignal/);
  assert.match(vonage, /https:\/\/api\.nexmo\.com\/v1\/messages/);
  assert.match(vonage, /redirect:\s*'error'/);
  assert.match(vonage, /createBoundedProviderSignal/);
  assert.match(gmailReadOnly, /GMAIL_READONLY_SCOPE = 'https:\/\/www\.googleapis\.com\/auth\/gmail\.readonly'/);
  assert.match(gmailReadOnly, /GMAIL_READONLY_API_ROOT = 'https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me'/);
  assert.match(gmailReadOnly, /method: 'GET'/);
  assert.doesNotMatch(gmailReadOnly, /method: '(?:POST|PUT|PATCH|DELETE)'/);
  assert.match(sheetsReadOnly, /GOOGLE_SHEETS_READONLY_SCOPE = 'https:\/\/www\.googleapis\.com\/auth\/spreadsheets\.readonly'/);
  assert.match(sheetsReadOnly, /GOOGLE_SHEETS_READONLY_API_ROOT = 'https:\/\/sheets\.googleapis\.com\/v4\/spreadsheets'/);
  assert.match(sheetsReadOnly, /method: 'GET'/);
  assert.doesNotMatch(sheetsReadOnly, /method: '(?:POST|PUT|PATCH|DELETE)'/);
});

test('application source does not introduce unmanaged HTTP, socket, beacon, or HTTP-client egress', () => {
  const unmanagedPrimitives = /\bfetch\s*\(|\bhttps?\.(?:request|get)\s*\(|\b(?:net\.(?:connect|createConnection)|tls\.connect|dns\.(?:lookup|resolve))\s*\(|\bnew\s+(?:WebSocket|EventSource|XMLHttpRequest)\s*\(|\bsendBeacon\s*\(/;
  const unmanagedImports = /(?:from\s*|import\s*\(|require\s*\()\s*['"](?:axios|got|gaxios|undici|superagent|node-fetch|ws)['"]/;
  for (const example of ['net.connect(443)', 'net.createConnection({port:443})', 'tls.connect(443)', 'dns.lookup("example.invalid")', 'dns.resolve("example.invalid")']) {
    assert.match(example, unmanagedPrimitives, `direct network sink is rejected: ${example}`);
  }
  assert.doesNotMatch("import { isIP } from 'node:net';", unmanagedPrimitives, 'IP parsing is not outbound network access');
  const violations = managedApplicationRoots.flatMap((root) => sourceFiles(root)).flatMap((absolute) => {
    const source = readFileSync(absolute, 'utf8');
    const relative = path.relative(repositoryRoot, absolute).replaceAll(path.sep, '/');
    if(relative==='server/db/backup-import-batch-creation-fixture.js'){
      assert.match(source,/app\.listen\(\{host:'127\.0\.0\.1',port:0\}\)/,'restore fixture binds its own loopback listener');
      const sink="fetch(origin+'/v1/import-center/'+path";
      assert.equal(source.split(sink).length-1,1,'exactly one reviewed loopback restore transport');
      assert.equal(unmanagedPrimitives.test(source.replace(sink,'reviewedLocalRestoreTransport(')),false,'no additional network primitive in the fixture');
      assert.equal(unmanagedImports.test(source),false);
      const importers=managedApplicationRoots.flatMap(root=>sourceFiles(root)).filter(file=>/from ['"][^'"]*backup-import-batch-creation-fixture\.js['"]/.test(readFileSync(file,'utf8'))).map(file=>path.relative(repositoryRoot,file).replaceAll(path.sep,'/'));
      assert.deepEqual(importers,['server/db/backup-rehearsal.js'],'loopback helper is reachable only from the local restore CLI');
      assert.equal(managedApplicationRoots.flatMap(root=>sourceFiles(root)).some(file=>/from ['"][^'"]*backup-rehearsal\.js['"]/.test(readFileSync(file,'utf8'))),false,'the restore CLI is not imported by an application module');
      return [];
    }
    return [...(unmanagedPrimitives.test(source) ? [`${relative}: unmanaged network primitive`] : []),
      ...(unmanagedImports.test(source) ? [`${relative}: unmanaged HTTP client import`] : [])];
  });
  assert.deepEqual(violations, []);
});

test('Gmail/Sheets read-only and Vonage send adapters stay dormant outside reviewed production composition', () => {
  const appSource = readFileSync(path.join(serverRoot, 'app.js'), 'utf8');
  const entrypoint = readFileSync(path.join(serverRoot, 'index.js'), 'utf8');
  const composition = readFileSync(path.join(serverRoot, 'production-runtime-static-registry.js'), 'utf8');
  const deliveryWorker = readFileSync(path.join(serverRoot, 'notifications/portal-delivery-worker.js'), 'utf8');
  const providerImports = /(?:from\s*|import\s*\()\s*['"][^'"]*(?:gmail|vonage)-portal-delivery-provider\.js['"]/i;

  assert.doesNotMatch(appSource, providerImports);
  assert.doesNotMatch(entrypoint, providerImports);
  assert.doesNotMatch(composition, providerImports);
  assert.doesNotMatch(deliveryWorker, providerImports, 'delivery requires an explicitly supplied adapter');
  assert.match(composition, /createProductionRuntimeRegistry\(\{\}\)/, 'production remains uncomposed until reviewed');
  assert.doesNotMatch(`${appSource}\n${entrypoint}`, /createPortalDeliveryWorker\s*\(/, 'API startup does not run a delivery worker');
  const readOnlyGmailImport = /(?:from\s*|import\s*\()\s*['"][^'"]*gmail-readonly-provider\.js['"]/i;
  assert.doesNotMatch(appSource, readOnlyGmailImport, 'inbound Gmail stays dormant until a reviewed tenant sync composition is registered');
  assert.doesNotMatch(entrypoint, readOnlyGmailImport);
  assert.doesNotMatch(composition, readOnlyGmailImport);
  const readOnlySheetsImport = /(?:from\s*|import\s*\()\s*['"][^'"]*google-sheets-readonly-provider\.js['"]/i;
  assert.doesNotMatch(appSource, readOnlySheetsImport, 'Sheets reads stay dormant until a reviewed tenant sync composition is registered');
  assert.doesNotMatch(entrypoint, readOnlySheetsImport);
  assert.doesNotMatch(composition, readOnlySheetsImport);
  const providerSyncRegistry = readFileSync(path.join(serverRoot, 'imports/provider-sync-worker-production-registry.js'), 'utf8');
  assert.match(providerSyncRegistry, /createProductionWorkerRegistry\(\{ workerKind: 'provider-sync' \}\)/,
    'Gmail read-only cannot run until an explicitly reviewed provider-sync composition is registered');
});

test('approval routes only apply local intake or explicitly approved internal tasks', () => {
  const appSource = readFileSync(path.join(serverRoot, 'app.js'), 'utf8');
  const approvalRoutes = [...appSource.matchAll(/app\.(?:post|patch|put|delete)\('([^']+)'/g)]
    .map((match) => match[1])
    .filter((route) => route.startsWith('/v1/approvals/'));
  const applyRoutes = approvalRoutes.filter((route) => route.includes('/apply'));

  assert.deepEqual(applyRoutes.sort(), [
    '/v1/approvals/:approvalId/apply-client-claim-intake',
    '/v1/approvals/:approvalId/apply-internal-task',
    '/v1/approvals/:approvalId/apply-signature-packet',
  ]);

  const decisionStart = appSource.indexOf("app.post('/v1/approvals/:approvalId/decision'");
  const internalTaskStart = appSource.indexOf("app.post('/v1/approvals/:approvalId/apply-internal-task'");
  const intakeApplyStart = appSource.indexOf("app.post('/v1/approvals/:approvalId/apply-client-claim-intake'");
  assert.ok(decisionStart >= 0 && internalTaskStart > decisionStart, 'approval decision route is present');
  const decisionRoute = appSource.slice(decisionStart, internalTaskStart);
  assert.match(decisionRoute, /item\.actionType==='email_classification'/, 'the only approved action with an applied side effect is the local email-to-claim association');
  assert.doesNotMatch(decisionRoute, /gmail-portal-delivery-provider|vonage-portal-delivery-provider|fetchImpl\s*\(/);
  assert.doesNotMatch(decisionRoute, /payment_proposal|signature_packet\)\s*\{/,
    'payment and signature approvals remain status decisions, not execution branches');

  const cancelStart = appSource.indexOf("app.post('/v1/approvals/:approvalId/cancel'");
  assert.ok(internalTaskStart >= 0 && cancelStart > internalTaskStart, 'internal task apply route is present');
  const internalTaskRoute = appSource.slice(internalTaskStart, cancelStart);
  assert.match(internalTaskRoute, /item\.status!=='approved'\|\|item\.actionType!=='ai_proposal'\|\|item\.preview\?\.actionScope!=='internalTask'/,
    'AI apply is restricted to the internal-task proposal scope');
  assert.match(internalTaskRoute, /externalServices:false/);
  assert.match(appSource.slice(intakeApplyStart, internalTaskStart), /runtime!=='local-development'/,
    'synthetic intake application is limited to local development');
  assert.match(appSource.slice(intakeApplyStart, internalTaskStart), /externalServices:false/);
  const packetStart = appSource.indexOf("app.post('/v1/approvals/:approvalId/apply-signature-packet'");
  const packetEnd = appSource.indexOf('const clientClaimIntakeApplyResponseSchema', packetStart);
  const packetRoute = appSource.slice(packetStart, packetEnd);
  assert.ok(packetStart >= 0 && packetEnd > packetStart);
  assert.match(packetRoute, /resolveSignaturePacketPreview/);
  assert.match(packetRoute, /signature_packets/);
  assert.doesNotMatch(packetRoute, /fetchImpl\s*\(|gmail-portal-delivery-provider|vonage-portal-delivery-provider|portal_delivery_outbox/,
    'signature packet preparation stores internal metadata and has no delivery path');
});

test('HTML and CSS do not load unmanaged remote assets', () => {
  const staticFiles = ['index.html', 'src/full-demo.css'];
  const remoteResourceAttributes = /\b(?:src|href|data)\s*=\s*(['"])(?:https?:)?\/\//i;
  const remoteCssImports = /@import\s+(?:url\(\s*)?['"]?(?:https?:)?\/\//i;
  const remoteCssUrls = /url\(\s*['"]?(?:https?:)?\/\//i;
  const violations = staticFiles.flatMap((relative) => {
    const source = readFileSync(path.join(repositoryRoot, relative), 'utf8');
    const issues = [];
    if (remoteResourceAttributes.test(source)) issues.push('remote HTML resource attribute');
    if (remoteCssImports.test(source)) issues.push('remote CSS import');
    if (remoteCssUrls.test(source)) issues.push('remote CSS URL');
    return issues.map((issue) => `${relative}: ${issue}`);
  });
  assert.deepEqual(violations, []);
});

test('frontend network primitives remain on relative OCS API paths, never absolute service URLs', () => {
  const violations = sourceFiles(clientRoot).flatMap((absolute) => {
    const source = readFileSync(absolute, 'utf8');
    const relative = path.relative(repositoryRoot, absolute).replaceAll(path.sep, '/');
    const issues = [];
    if (/\bfetch\s*\(\s*(?:['"`]https?:\/\/|new\s+URL\s*\(\s*['"`]https?:\/\/)/.test(source)) issues.push('absolute fetch URL');
    if (/\b(?:https?\.(?:request|get)|new\s+(?:WebSocket|EventSource|XMLHttpRequest)|sendBeacon)\s*\(/.test(source)) issues.push('non-fetch network primitive');
    return issues.map((issue) => `${relative}: ${issue}`);
  });
  assert.deepEqual(violations, []);
});
