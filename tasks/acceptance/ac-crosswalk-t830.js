import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const statuses = new Set(['local_covered', 'partial', 'not_verified', 'staging_only']);
const criteria = [
  ['AC-01','Cadena válida de claim','local_covered','server/test/api.test.js','customer, property, policy, mortgage, and claim form one relationship-safe journey','roles completos y E2E staff en staging'],
  ['AC-02','Relación cruzada no válida','local_covered','server/test/api.test.js','claim creation rejects cross-tenant client, property, policy, and policyholder links without partial writes','aislamiento independiente en despliegue dedicado'],
  ['AC-03','Tenant derivado del actor','local_covered','server/test/api.test.js','agency scope fields are rejected in body, query, and patch while tenant headers require a verified membership','IdP, memberships y tenant binding productivos'],
  ['AC-04','Acceso de rol insuficiente','local_covered','server/test/api.test.js','delegated document publication and client write capabilities are enforced at the API boundary','política aprobada y sesión productiva por rol'],
  ['AC-05','Transición permitida','local_covered','server/test/api.test.js','workflow readiness requires an available clean document visible to the actor','journey visual y workflow aprobado por agencia'],
  ['AC-06','Transición no permitida o precondición faltante','local_covered','server/test/api.test.js','workflow readiness requires an available clean document visible to the actor','matriz de transiciones aprobada y E2E staging'],
  ['AC-07','Edición obsoleta','local_covered','server/test/api.test.js','claim updates use optimistic version checks and audit successful changes','coordinación multiinstancia del runtime dedicado'],
  ['AC-08','Repetición idempotente','local_covered','server/test/api.test.js','a permitted demo actor can create a tenant-scoped claim and audit it atomically','replays a través del ingress/réplicas de staging'],
  ['AC-09','Registro privado por defecto','local_covered','server/test/api.test.js','document metadata remains internal and workflow requirements fail closed','revisión de CDN, URL, email y headers del despliegue'],
  ['AC-10','Publicación al policyholder vinculado','local_covered','server/test/api.test.js','portal claims require a verified adapter identity and return only linked claims plus explicitly published documents','E2E con staff y policyholder en sesiones separadas'],
  ['AC-11','Policyholder ajeno o publicación revocada','local_covered','server/test/api.test.js','policyholder portal access and customer documents follow the versioned claim relationship','enlaces/cache/descarga en entorno staging'],
  ['AC-12','Integridad de archivo','partial','server/test/scanner.test.js','scanner never reports clean without an explicit signature freshness policy','firmas oficiales vigentes, operación y recuperación'],
  ['AC-13','Auditoría minimizada','partial','server/test/audit-changes.test.js','claim transition audit records whether a human reopening reason was supplied without storing its text','retention, operational observability and staging verification'],
  ['AC-14','Error no filtra objeto inaccesible','partial','server/test/api.test.js','inaccessible client and claim IDs have the same observable 404 shape as unknown IDs','rutas/canales restantes, análisis temporal y validación en staging'],
  ['AC-15','Fuente contable inmutable','local_covered','server/test/api.test.js','accounting source mirror is immutable and reconciliation annotations are tenant-scoped and versioned','conector autorizado a fuente en solo lectura y prueba de egress en staging'],
  ['AC-16','Entorno sin efecto externo','partial','server/test/api.test.js','approving every external-action proposal type changes only its local approval record','política de egress, escaneo de secretos y composición staging'],
  ['AC-17','Crear claim no amplía el scope del cliente','local_covered','server/test/api.test.js','assistant can read and update clients it creates while remaining isolated from unassigned agency clients','scope configurable aprobado y E2E staging'],
  ['AC-18','Mortgage oculto y policy source','partial','server/test/api.test.js','mortgage-hidden roles cannot register, receive, or replay policy-source documents','verificación de scan y aceptación independiente en staging'],
  ['AC-19','Login portal y step-up','partial','server/test/api.test.js','portal login reveals only verified masked channels after the first factor and revalidates the choice','IdP/canal real, pruebas distribuidas de abuso y E2E staging'],
].map(([id, title, localStatus, file, evidenceTest, stagingEvidence]) => ({
  id,
  title,
  localStatus,
  evidence: { file, testName: evidenceTest },
  remaining: [
    { status: 'staging_only', scope: stagingEvidence },
    ...(id === 'AC-12' ? [{ status: 'not_verified', scope: 'database ClamAV oficial main/daily/bytecode no disponible en este entorno' }] : []),
  ],
}));

const supplementalEvidence = new Map([
  ['AC-12', [
    { file: 'server/test/clamav-local-smoke.js', testName: 'local ClamAV scans quarantined synthetic bytes and fails closed without trusted signatures' },
    { file: 'server/test/api.test.js', testName: 'local ClamAV policy source scan keeps marked bytes quarantined and enables extraction only after a clean worker transition' },
    { file: 'server/test/api.test.js', testName: 'generated claim template stays private in quarantine until the local ClamAV worker records a clean scan' },
  ]],
  ['AC-13', [
    { file: 'server/test/retention-worker-observation.test.js', testName: 'every configured tenant retention process uses the bounded structured observer' },
    { file: 'server/test/api.test.js', testName: 'local ClamAV policy source scan keeps marked bytes quarantined and enables extraction only after a clean worker transition' },
    { file: 'server/test/api.test.js', testName: 'audit retention inventory reports only tenant age and result aggregates for Admin' },
    { file: 'server/test/api.test.js', testName: 'platform-scoped retention classes cannot be held through the agency API or database function' },
    { file: 'server/test/audit-changes.test.js', testName: 'PostgreSQL minimizes configurable claim creation and transition audit values' },
    { file: 'server/test/audit-changes.test.js', testName: 'client, claim, policy, property, mortgage, task, and calendar events use exact operational shapes' },
    { file: 'src/agency-audit-log.test.js', testName: 'agency audit screen uses the global audit permission and keeps event payloads out of the view' },
    { file: 'src/audit-retention-inventory-view.test.js', testName: 'audit inventory accepts only complete non-negative aggregate counts and preview-only flags' },
    { file: 'src/audit-retention-inventory-view.test.js', testName: 'aggregate inventory is bilingual, visibly loading, and never renders invalid or event-level details' },
    { file: 'packages/ocs-domain/test/retention-hold.test.js', testName: 'agency retention holds exclude data classes explicitly marked as not tenant-scoped' },
    { file: 'server/test/api.test.js', testName: 'global audit pagination is stable, tenant scoped, and bound to the active admin identity' },
    { file: 'server/test/retention-consumer-inventory.test.js', testName: 'Admin hold enforcement inventory names only reviewed tenant deletion and cleanup consumers' },
    { file: 'src/retention-hold-enforcement-view.test.js', testName: 'retention hold enforcement view reports known consumers and unknown classes in both languages' },
    { file: 'server/test/api.test.js', testName: 'synthetic import proposals require independent review and apply tenant-scoped records atomically' },
    { file: 'server/test/api.test.js', testName: 'document blob lease serializes with releasing an active retention hold' },
    { file: 'server/test/api.test.js', testName: 'client soft deletion serializes with active retention holds while restore remains available' },
    { file: 'server/test/api.test.js', testName: 'policyholder, property, policy, and mortgage deletion respect their active retention holds' },
    { file: 'server/test/api.test.js', testName: 'accounting source mirror is immutable and reconciliation annotations are tenant-scoped and versioned' },
    { file: 'server/test/api.test.js', testName: 'claim edits reconcile policyholder links across client and claim views without orphaning portal requests' },
  ]],
  ['AC-14', [
    { file: 'server/test/api.test.js', testName: 'revoking notes.read hides note projections and blocks edits that would return hidden content' },
    { file: 'server/test/api.test.js', testName: 'activity projections refresh notes.read after a concurrent capability revocation' },
    { file: 'server/test/api.test.js', testName: 'retention hold history and release hide foreign tenant IDs exactly like unknown IDs' },
    { file: 'server/test/api.test.js', testName: 'task activity is minimized, paginated, permission checked, and actor scoped' },
    { file: 'server/test/api.test.js', testName: 'claim relationship history hides foreign tenant rows and restore probes' },
    { file: 'server/test/api.test.js', testName: 'agency admins can manage only existing tenant memberships with versioning, audit, and lockout protection' },
    { file: 'server/test/api.test.js', testName: 'adjuster license child actions hide foreign tenant IDs under a local membership' },
    { file: 'server/test/api.test.js', testName: 'row-level security isolates claim lists and hides cross-agency IDs' },
    { file: 'server/test/api.test.js', testName: 'AC-14 portal login timing diagnostic compares both foreign credential methods to unknown values' },
    { file: 'server/test/api.test.js', testName: 'AC-14 claim and client denial timing diagnostic interleaves foreign and unknown identifiers' },
    { file: 'server/test/api.test.js', testName: 'contact challenge verification hides foreign challenges behind the same tenant-scoped 404 as unknown challenges' },
    { file: 'server/test/api.test.js', testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs' },
    { file: 'server/test/api.test.js', testName: 'document template reads, edits, previews, and PDF generation hide a foreign agency draft like an unknown ID' },
    { file: 'server/test/api.test.js', testName: 'OIDC staff authorization-code flow verifies synthetic tokens, creates a revocable session, and ignores demo actor headers' },
    { file: 'server/test/api.test.js', testName: 'scheduling a portal appointment hides a foreign request and creates no local calendar state' },
    { file: 'server/test/api.test.js', testName: 'policyholder portal access and customer documents follow the versioned claim relationship' },
    { file: 'server/test/api.test.js', testName: 'claim document extraction is tenant-scoped, versioned, independently reviewed, and never auto-applies candidates' },
    { file: 'server/test/api.test.js', testName: 'approved Assistant document proposals scan to internal availability without exposing the file to the client portal' },
  ]],
  ['AC-16', [
    { file: 'server/test/api.test.js', testName: 'portal delivery outbox permits payload-free local simulation and rejects malformed provider intents' },
    { file: 'server/test/network-egress-inventory.test.js', testName: 'server outbound HTTP is limited to explicitly configured OIDC, Gmail/Sheets read-only and portal-delivery endpoints' },
    { file: 'server/test/network-egress-inventory.test.js', testName: 'application source does not introduce unmanaged HTTP, socket, beacon, or HTTP-client egress' },
    { file: 'server/test/network-egress-inventory.test.js', testName: 'Gmail/Sheets read-only and Vonage send adapters stay dormant outside reviewed production composition' },
    { file: 'server/test/network-egress-inventory.test.js', testName: 'approval routes only apply local intake or explicitly approved internal tasks' },
    { file: 'server/test/network-egress-inventory.test.js', testName: 'HTML and CSS do not load unmanaged remote assets' },
    { file: 'server/test/network-egress-inventory.test.js', testName: 'frontend network primitives remain on relative OCS API paths, never absolute service URLs' },
  ]],
  ['AC-18', [
    { file: 'server/test/api.test.js', testName: 'policy bytes uploaded through the API are scanned and downloaded through the same synthetic private storage adapter' },
  ]],
  ['AC-19', [
    { file: 'server/test/api.test.js', testName: 'provider-mode portal login queues an encrypted challenge and never returns its code' },
    { file: 'server/test/api.test.js', testName: 'portal login throttles a normalized credential across distinct client addresses' },
    { file: 'server/test/api.test.js', testName: 'portal step-up route throttles repeated anonymous verification attempts' },
    { file: 'server/test/api.test.js', testName: 'portal step-up anonymous abuse limit is shared across API instances' },
  ]],
]);

const root = process.cwd();
const appSource = await readFile(path.join(root, 'server/app.js'), 'utf8');
const registeredApiOperationCount = new Set([...appSource.matchAll(/app\.(get|post|patch|put|delete)\(\s*(['"])(\/[^'"]+)\2/gi)]
  .map(([, method, , route]) => `${method.toUpperCase()} ${route.replace(/^\/v1/, '').replace(/:([A-Za-z0-9_]+)/g, '{$1}')}`)).size;
const routeInventory = JSON.parse(await readFile(path.join(root, 'tasks/acceptance/AC14_ROUTE_INVENTORY_2026-11-08.json'), 'utf8'));
const directRequestMappings = routeInventory.routes.filter(route => route.requestEvidence === 'method-and-route-shape').length;
assert.equal(routeInventory.routes.length, routeInventory.routeCount, 'generated AC-14 inventory count matches its route entries');
assert.equal(routeInventory.routes.filter(route => route.evidenceKind === 'unmapped').length, 0,
  'all dynamic routes retain at least a candidate or reviewed reference');
const pathShapeCandidates = routeInventory.evidenceCounts['path-shape-match'] ?? 0;
assert.equal((routeInventory.evidenceCounts['manual-review'] ?? 0) + pathShapeCandidates, routeInventory.routeCount,
  'generated AC-14 evidence counts reconcile to the dynamic route inventory');
const acceptance = await readFile(path.join(root, 'tasks/acceptance/core-vertical-slice.md'), 'utf8');
const approvedDecisionsReference = await readFile(path.join(root, 'docs/references/approved-production-decisions.md'), 'utf8');
const traceability = await readFile(path.join(root, 'tasks/acceptance/ac-traceability.md'), 'utf8');
const counts = { local_covered: 0, partial: 0, not_verified: 0, staging_only: 0 };
assert.deepEqual(criteria.map(item => item.id), Array.from({ length: 19 }, (_, index) => `AC-${String(index + 1).padStart(2, '0')}`), 'AC-01–AC-19 must appear once and in order');
const ac18 = traceability.match(/^\| AC-18 ·[^\n]+$/m)?.[0] ?? '';
assert.match(approvedDecisionsReference, /Mortgage\/D13:[^\n]*documents\.write[^\n]*Admin[^\n]*Mortgage/,
  'the human-approved D13 rule remains recorded');
assert.match(ac18, /D13 aprobado; falta staging/,
  'AC-18 remains partial for staging without reopening the approved human decision');
assert.doesNotMatch(ac18, /D13[^|]*(?:pendiente|falta aprobación)/i,
  'AC-18 traceability must not mark the approved D13 decision as pending');

const approvedDecisions = approvedDecisionsReference.match(/## Decisiones aprobadas\n([\s\S]*?)(?=\n## |$)/)?.[1] ?? '';
assert.match(approvedDecisions, /Entorno dedicado por agencia/i,
  'the user-approved dedicated-agency topology must remain recorded');
assert.match(approvedDecisions, /elige entre canales verificados disponibles/i,
  'the user-approved portal channel-selection behavior must remain recorded');
assert.match(approvedDecisions, /Mortgage\/D13:[^\n]*documents\.write[^\n]*Admin[^\n]*visibilidad Mortgage/i,
  'the user-approved Mortgage visibility rule must remain recorded');
assert.match(approvedDecisions, /Gate 1 \(tres propuestas\) fue aprobado/i,
  'the three user-approved Gate 1 proposals must remain recorded');
assert.doesNotMatch(approvedDecisions, /(?:pendiente|por aprobar|falta aprobación)/i,
  'an already approved human decision must not be presented as pending');

for (const item of criteria) {
  assert.ok(statuses.has(item.localStatus), `${item.id} has a recognized local status`);
  assert.ok(acceptance.includes(`### ${item.id} ·`), `${item.id} still exists in the authoritative acceptance pack`);
  const evidencePath = path.join(root, item.evidence.file);
  const source = await readFile(evidencePath, 'utf8');
  assert.ok(source.includes(`test('${item.evidence.testName}'`) || source.includes(`test(\"${item.evidence.testName}\"`), `${item.id} evidence test exists in ${item.evidence.file}`);
  for (const supplemental of supplementalEvidence.get(item.id) ?? []) {
    const supplementalSource = await readFile(path.join(root, supplemental.file), 'utf8');
    assert.ok(supplementalSource.includes(`test('${supplemental.testName}'`) || supplementalSource.includes(`test(\"${supplemental.testName}\"`), `${item.id} supplemental evidence test exists in ${supplemental.file}`);
  }
  counts[item.localStatus] += 1;
  for (const remaining of item.remaining) {
    assert.ok(statuses.has(remaining.status), `${item.id} remaining evidence has a recognized status`);
    assert.ok(remaining.scope.length > 12, `${item.id} remaining evidence has a concrete scope`);
    counts[remaining.status] += 1;
  }
}

assert.equal(counts.local_covered, 13);
assert.equal(counts.partial, 6);
assert.equal(counts.not_verified, 1, 'the declared remaining-reference list retains one ClamAV entry; this list is not exhaustive');
assert.equal(counts.staging_only, 19);
// These checks inspect references and declared metadata. They execute no cited tests.
const result = {
  status: 'REFERENCE_VALIDATION_PASS',
  validationKind: 'static-reference-validation',
  executedTests: 0,
  executionLogsInspected: false,
  evidenceFreshnessVerified: false,
  acceptanceClosed: false,
  productionReady: false,
  criterionStatusCounts: { local_covered: counts.local_covered, partial: counts.partial },
  remainingEvidenceCounts: { not_verified: counts.not_verified, staging_only: counts.staging_only },
  remainingCountsAreExhaustive: false,
  criteria: criteria.map(item => ({ ...item, supplementalReferences: supplementalEvidence.get(item.id) ?? [] })),
  routeReferenceInventory: {
    dynamicRoutes: routeInventory.routeCount,
    manualReviewLabels: routeInventory.evidenceCounts['manual-review'] ?? 0,
    pathShapeCandidates,
    methodAndRouteMappings: directRequestMappings,
    registeredOperationReferences: registeredApiOperationCount,
    provesRuntimeConformanceOrIsolation: false,
  },
  approvedHumanDecisionsPreserved: true,
  limitations: [
    'Declared local_covered/partial values are metadata, not newly executed acceptance results.',
    'Test-name presence and route candidates do not prove assertion completeness, execution, freshness or tenant isolation.',
    'The one not_verified entry is a declared ClamAV dependency, not an exhaustive inventory of unverified behavior.',
    'Browser, staging, production, external egress and independent T24 review require separate evidence.',
  ],
};
if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(result, null, 2) + '\n');
else process.stdout.write(`Acceptance reference validation PASS: ${criteria.length}/19 criteria; executedTests=0. Declared criterion metadata: ${counts.local_covered} local_covered, ${counts.partial} partial. Declared remaining references: ${counts.not_verified} not_verified, ${counts.staging_only} staging_only (not exhaustive). No execution, freshness, runtime isolation, phase closure or production readiness is established. Use --json for provenance and referenced tests. Approved human decisions preserved.\n`);
