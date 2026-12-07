const requestIntentConditionalRoutes=[{"method":"get","path":"/v1/claims/:claimId/mitigation-request-write-intent","condition":"current request read/write capabilities and native Claim/request scope; exact actor/member-owned original nonce/version for recovery; historical requests remain readable after external share revocation, no external grant authority","baselineAccess":"mitigation_requests.read AND mitigation_requests.write AND current Claim read scope","apiTests":["Mitigation request reference binds current tenant Claim request membership original version and command hash","Mitigation request delegated reader and writer retain native Claim scope with current withdrawal and session revocation"]},{"method":"post","path":"/v1/claims/:claimId/mitigation-request-write-intent/cancel","condition":"current request read/write capabilities and native Claim/request scope; exact actor/member-owned original nonce/version for recovery; historical requests remain readable after external share revocation, no external grant authority","baselineAccess":"mitigation_requests.read AND mitigation_requests.write AND current Claim read scope","apiTests":["Mitigation request reference binds current tenant Claim request membership original version and command hash","Mitigation request delegated reader and writer retain native Claim scope with current withdrawal and session revocation"]},{"method":"get","path":"/v1/claims/:claimId/mitigation-requests/:requestId","condition":"current request read capabilities and native Claim/request scope; exact actor/member-owned original nonce/version for recovery; historical requests remain readable after external share revocation, no external grant authority","baselineAccess":"mitigation_requests.read AND current Claim read scope","apiTests":["Mitigation request reference binds current tenant Claim request membership original version and command hash","Mitigation request delegated reader and writer retain native Claim scope with current withdrawal and session revocation"]}];
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { CONFIGURABLE_ROLE_CAPABILITIES, DEFAULT_ROLE_CAPABILITIES } from '../../packages/ocs-domain/src/authorization.js';

const appPath = fileURLToPath(new URL('../app.js', import.meta.url));
const supportReadRoutesPath = fileURLToPath(new URL('../support-read-routes.js', import.meta.url));
const apiTestPath = fileURLToPath(new URL('./api.test.js', import.meta.url));
const openApiPath = fileURLToPath(new URL('../openapi.yaml', import.meta.url));
const routeCapabilityManifestPath = fileURLToPath(new URL('./route-capability-manifest.json', import.meta.url));
const agencyLogoIntakeConditionalRoutes=[{"method":"post","path":"/v1/agency/logo-assets","condition":"current active agency_admin with agency.access.manage; exact actor-owned creation nonce and original source fingerprint; private PNG intake or scan metadata only, never publication","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["agency Admin logo intake routes enforce closed references and current authority"]},{"method":"post","path":"/v1/agency/logo-assets/creation-outcome","condition":"current active agency_admin with agency.access.manage; exact actor-owned creation nonce and original source fingerprint; private PNG intake or scan metadata only, never publication","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["agency Admin logo intake routes enforce closed references and current authority"]},{"method":"post","path":"/v1/agency/logo-assets/creation-cancel","condition":"current active agency_admin with agency.access.manage; exact actor-owned creation nonce and original source fingerprint; private PNG intake or scan metadata only, never publication","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["agency Admin logo intake routes enforce closed references and current authority"]},{"method":"post","path":"/v1/agency/logo-assets/:assetId/scan-lifecycle","condition":"current active agency_admin with agency.access.manage; exact actor-owned creation nonce and original source fingerprint; private PNG intake or scan metadata only, never publication","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["agency Admin logo intake routes enforce closed references and current authority"]}];
const agencyLogoPublicationConditionalRoutes=[{"method":"get","path":"/v1/agency/logo-publication","condition":"current active agency_admin with agency.access.manage; exact actor-owned command nonce/configuration/asset reference; historical outcome separate from current published state, no replay resurrection or automatic retry","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["agency Admin logo publication routes preserve exact command boundaries and current authority"]},{"method":"post","path":"/v1/agency/logo-publication/publish","condition":"current active agency_admin with agency.access.manage; exact actor-owned command nonce/configuration/asset reference; historical outcome separate from current published state, no replay resurrection or automatic retry","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["agency Admin logo publication routes preserve exact command boundaries and current authority"]},{"method":"post","path":"/v1/agency/logo-publication/retire","condition":"current active agency_admin with agency.access.manage; exact actor-owned command nonce/configuration/asset reference; historical outcome separate from current published state, no replay resurrection or automatic retry","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["agency Admin logo publication routes preserve exact command boundaries and current authority"]},{"method":"post","path":"/v1/agency/logo-publication/command-outcome","condition":"current active agency_admin with agency.access.manage; exact actor-owned command nonce/configuration/asset reference; historical outcome separate from current published state, no replay resurrection or automatic retry","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["agency Admin logo publication routes preserve exact command boundaries and current authority"]},{"method":"post","path":"/v1/agency/logo-publication/command-cancel","condition":"current active agency_admin with agency.access.manage; exact actor-owned command nonce/configuration/asset reference; historical outcome separate from current published state, no replay resurrection or automatic retry","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["agency Admin logo publication routes preserve exact command boundaries and current authority"]}];
const shareIntentConditionalRoutes=[{"method":"get","path":"/v1/claims/:claimId/mitigation-share-write-intent","condition":"current mitigation_shares.manage with visible Claim and agency-local Partner; exact actor/member-owned kind nonce claim partner and original version; metadata-only recovery/future fence never re-grants or undoes current access","baselineAccess":"mitigation_shares.manage AND current Claim read scope","apiTests":["Mitigation share current authority tenant parent actor and closed original references govern outcomes and fences"]},{"method":"post","path":"/v1/claims/:claimId/mitigation-share-write-intent/cancel","condition":"current mitigation_shares.manage with visible Claim and agency-local Partner; exact actor/member-owned kind nonce claim partner and original version; metadata-only recovery/future fence never re-grants or undoes current access","baselineAccess":"mitigation_shares.manage AND current Claim read scope","apiTests":["Mitigation share current authority tenant parent actor and closed original references govern outcomes and fences"]},{"method":"get","path":"/v1/claims/:claimId/mitigation-shares/:partnerId","condition":"current mitigation_shares.manage and native Claim read scope; exact agency-local Partner/Claim natural pair, retained inactive Partner readable only for review or revocation; no implicit grant","baselineAccess":"mitigation_shares.manage AND current Claim read scope","apiTests":["Mitigation share current candidate uses the natural pair and native authority without sharing or leaking foreign data"]}];
const partnerIntentConditionalRoutes=[{"method":"get","path":"/v1/agency/mitigation-partners/write-intent","condition":"current active agency_admin with agency.access.manage and locked agency actor membership; original actor-owned create/update nonce and exact target/version; metadata-only outcome or future fence, no business undo","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["Mitigation partner current Admin tenant actor and closed reference control outcome and future fence"]},{"method":"post","path":"/v1/agency/mitigation-partners/write-intent/cancel","condition":"current active agency_admin with agency.access.manage and locked agency actor membership; original actor-owned create/update nonce and exact target/version; metadata-only outcome or future fence, no business undo","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["Mitigation partner current Admin tenant actor and closed reference control outcome and future fence"]},{"method":"get","path":"/v1/agency/mitigation-partners/:partnerId","condition":"current active agency_admin with agency.access.manage and locked agency actor membership; current agency-local UUID record only, retained archived metadata allowed, no share access implied","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["Mitigation Partner current detail SDK enforces identity authority tenant and no-store without writes"]}];
const profileIntentConditionalRoutes=[{"method":"get","path":"/v1/agency/company-profile/write-intent","condition":"current active agency_admin with agency.access.manage and locked principal/membership/agency; owned original nonce and settings version; metadata-only durable profile outcome or future fence, never profile values or mutation replay","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["agency profile intent routes require current Admin capability and preserve private metadata boundaries"]},{"method":"post","path":"/v1/agency/company-profile/write-intent/cancel","condition":"current active agency_admin with agency.access.manage and locked principal/membership/agency; owned original nonce and settings version; metadata-only durable profile outcome or future fence, never profile values or mutation replay","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["agency profile intent routes require current Admin capability and preserve private metadata boundaries"]}];
const logoContextConditionalRoutes=[{"method":"get","path":"/v1/agency/logo-publication/context","condition":"current active agency_admin with agency.access.manage and locked self principal/membership/agency; only own minimal context, never selectors or customer identity","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["logo context is private current Admin self metadata without client identity selectors"]}];
const routePattern = /\bapp\.(?:get|post|put|patch|delete)\s*\(\s*(['"])(\/[^'"]+)\1/g;
const familyReviewConditionalRoutes=[{"method":"get","path":"/v1/agency/documents/:documentId/retention-evidence","condition":"current active agency Admin with agency.access.manage; SQL member/actor admission and independent reviewer on decision; observed metadata only, no policy/clock/effect approval","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types","HTTP current Admin admission, payload bounds and stale evidence prevent disclosure or mutation"]},{"method":"get","path":"/v1/agency/documents/:documentId/retention-evidence/:evidenceId","condition":"current active agency Admin with agency.access.manage; SQL member/actor admission and independent reviewer on decision; observed metadata only, no policy/clock/effect approval","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types","HTTP current Admin admission, payload bounds and stale evidence prevent disclosure or mutation"]},{"method":"get","path":"/v1/agency/documents/:documentId/retention-reviews","condition":"current active agency Admin with agency.access.manage; SQL member/actor admission and independent reviewer on decision; observed metadata only, no policy/clock/effect approval","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types","HTTP current Admin admission, payload bounds and stale evidence prevent disclosure or mutation"]},{"method":"post","path":"/v1/agency/documents/:documentId/retention-reviews","condition":"current active agency Admin with agency.access.manage; SQL member/actor admission and independent reviewer on decision; observed metadata only, no policy/clock/effect approval","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types","HTTP current Admin admission, payload bounds and stale evidence prevent disclosure or mutation"]},{"method":"get","path":"/v1/agency/documents/:documentId/retention-reviews/:requestId","condition":"current active agency Admin with agency.access.manage; SQL member/actor admission and independent reviewer on decision; observed metadata only, no policy/clock/effect approval","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types","HTTP current Admin admission, payload bounds and stale evidence prevent disclosure or mutation"]},{"method":"post","path":"/v1/agency/documents/:documentId/retention-reviews/:requestId/decisions","condition":"current active agency Admin with agency.access.manage; SQL member/actor admission and independent reviewer on decision; observed metadata only, no policy/clock/effect approval","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types","HTTP current Admin admission, payload bounds and stale evidence prevent disclosure or mutation"]},{"method":"get","path":"/v1/agency/documents/:documentId/retention-review-command","condition":"current active agency Admin and agency.access.manage; owned actor/member command identity; durable native fence, committed facts are never retracted","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["HTTP owned review intents reconcile unknown and durable cancellation for request and decision without duplicate audits","HTTP review command admission rejects hidden scope, malformed identity and current authority loss"]},{"method":"post","path":"/v1/agency/documents/:documentId/retention-review-command/cancel","condition":"current active agency Admin and agency.access.manage; owned actor/member command identity; durable native fence, committed facts are never retracted","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["HTTP owned review intents reconcile unknown and durable cancellation for request and decision without duplicate audits","HTTP review command admission rejects hidden scope, malformed identity and current authority loss"]}];
const humanFamilyConditionalRoutes=[{"method":"get","path":"/v1/agency/documents/:documentId/retention-consent-command","condition":"current active agency Admin with agency.access.manage; native membership, actor and tenant; owned actor/member command nonce and exact original identity; durable future fence never retracts committed consent or physical effects","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["unknown request command can be durably fenced before a late HTTP or native POST, with one fence audit","wrong role, revoked principal and foreign/absent targets are denied without leaking a source or inventing fences"]},{"method":"get","path":"/v1/agency/documents/:documentId/retention-consent-preview","condition":"current active agency Admin with agency.access.manage; native membership, actor and tenant; exact plan, policy and archive references; current terms preview remains unverified for clock and physical execution","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["HTTP preview/request/read/independent decision/revocation are closed, no-store, replay-safe and non-executable","wrong role, revoked principal and foreign/absent targets are denied without leaking a source or inventing fences"]},{"method":"get","path":"/v1/agency/documents/:documentId/retention-consents","condition":"current active agency Admin with agency.access.manage; native membership, actor and tenant; authorized document consent history including other administrators; observation is not current effect authority","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["HTTP preview/request/read/independent decision/revocation are closed, no-store, replay-safe and non-executable","wrong role, revoked principal and foreign/absent targets are denied without leaking a source or inventing fences"]},{"method":"get","path":"/v1/agency/documents/:documentId/retention-consents/:requestId","condition":"current active agency Admin with agency.access.manage; native membership, actor and tenant; authorized document consent history including other administrators; observation is not current effect authority","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["HTTP preview/request/read/independent decision/revocation are closed, no-store, replay-safe and non-executable","wrong role, revoked principal and foreign/absent targets are denied without leaking a source or inventing fences"]},{"method":"get","path":"/v1/agency/documents/:documentId/retention-jobs","condition":"current agency Admin, documents.read and agency.access.manage; native current membership/actor/tenant and nondeleted Claim/Client; sanitized historical known-object status only, no execution or retry authority","baselineAccess":"documents.read AND agency.access.manage AND active agency_admin membership","apiTests":["Human status list observes current known family progress without worker/storage internals","Foreign, missing and deleted parent return equivalent 404; roles and current principal are enforced"]},{"method":"get","path":"/v1/agency/documents/:documentId/retention-plans","condition":"current active agency Admin with agency.access.manage; native membership, actor and tenant; observed plan history, exact selectors only when current consent terms are available; no effect authority","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["human plan discovery supplies exact preview references with no private inventory and creates no technical plan","backfilled archive state is disclosed as unverified start and cannot silently become a consent selector"]},{"method":"get","path":"/v1/agency/documents/:documentId/retention-plans/:planId","condition":"current active agency Admin with agency.access.manage; native membership, actor and tenant; observed plan history, exact selectors only when current consent terms are available; no effect authority","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["human plan discovery supplies exact preview references with no private inventory and creates no technical plan","backfilled archive state is disclosed as unverified start and cannot silently become a consent selector"]},{"method":"post","path":"/v1/agency/documents/:documentId/retention-consent-command/cancel","condition":"current active agency Admin with agency.access.manage; native membership, actor and tenant; owned actor/member command nonce and exact original identity; durable future fence never retracts committed consent or physical effects","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["unknown request command can be durably fenced before a late HTTP or native POST, with one fence audit","wrong role, revoked principal and foreign/absent targets are denied without leaking a source or inventing fences"]},{"method":"post","path":"/v1/agency/documents/:documentId/retention-consents","condition":"current active agency Admin with agency.access.manage; native membership, actor and tenant; stable request identity and exact terms fingerprint; human approval remains separate from technical execution","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["HTTP preview/request/read/independent decision/revocation are closed, no-store, replay-safe and non-executable","wrong role, revoked principal and foreign/absent targets are denied without leaking a source or inventing fences"]},{"method":"post","path":"/v1/agency/documents/:documentId/retention-consents/:requestId/decisions","condition":"current active agency Admin with agency.access.manage; native membership, actor and tenant; independent reviewer distinct from requester; stable command ID and current exact terms for approval/rejection; no physical execution","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["HTTP preview/request/read/independent decision/revocation are closed, no-store, replay-safe and non-executable","wrong role, revoked principal and foreign/absent targets are denied without leaking a source or inventing fences"]},{"method":"post","path":"/v1/agency/documents/:documentId/retention-consents/:requestId/revoke","condition":"current active agency Admin with agency.access.manage; native membership, actor and tenant; stable revocation identity; records historical revocation without undoing committed external effects","baselineAccess":"agency.access.manage AND active agency_admin membership","apiTests":["HTTP preview/request/read/independent decision/revocation are closed, no-store, replay-safe and non-executable","wrong role, revoked principal and foreign/absent targets are denied without leaking a source or inventing fences"]}];

test('every idempotent API operation has an explicit response snapshot minimizer', async () => {
  const source = await readFile(appPath, 'utf8');
  const calls = [...source.matchAll(/idempotentTx\(request,\s*(?:'([^']+)'|"([^"]+)"|`([^`]+)`)/g)]
    .map((match) => match[1] ?? match[2] ?? match[3]);
  assert.ok(calls.length > 0, 'the operation inventory must not silently become empty');
  const start = source.indexOf('const storedBody=');
  const end = source.indexOf(':body;', start);
  assert.ok(start >= 0 && end > start, 'the idempotency snapshot minimizer must remain discoverable');
  const minimizer = source.slice(start, end);
  const prefixes = [...minimizer.matchAll(/operation\.startsWith\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
  const unmatched = [...new Set(calls)].filter((rawOperation) => {
    const operation = rawOperation.includes('${') ? rawOperation.slice(0, rawOperation.indexOf('${')) : rawOperation;
    const exactSelector = minimizer.includes(`'${operation}'`) || minimizer.includes(`"${operation}"`);
    return !exactSelector && !prefixes.some((prefix) => operation.startsWith(prefix));
  });
  assert.deepEqual(unmatched, [], 'every new idempotent operation must explicitly select a minimized snapshot shape');
});

const importReadPermissions = ['agency.access.manage','clients.read','claims.read'];
const importCreatePermissions = ['agency.access.manage','clients.write','claims.write'];

async function importLineageProjection(source, route) {
  assert.match(route.block, /if\(!importReadPermitted\(request,reply\)\)return;return readImportRecordPage\(request(?:,true)?\)/);
  const reader = source.slice(source.indexOf('const readImportRecordPage='),source.indexOf('const importRecordQueryProperties='));
  assert.match(reader, /return tx\(request,async db=>\{\s*if\(!await lockCurrentAgencyCapabilities\(db,request.actor,importReaderCapabilities\)\)throw fail\(403/);
  assert.match(reader, /readImportLineageRows\(db,\{actor:request.actor,.*batchId:lineage\?request.query.batchId\?\?null:null,clientScopeSql\}\)/);
  assert.match(source,/import \{[^}]*readImportLineageRows[^}]*\} from '.\/imports\/import-read-model.js'/);
  const model = await readFile(new URL('../imports/import-read-model.js',import.meta.url),'utf8');
  const projection = model.split('export async function readImportLineageRows')[1].split('export async function')[0];
  assert.doesNotMatch(projection,/\b(?:INSERT INTO|UPDATE|DELETE FROM)\b/i);
  return projection;
}

function apiRoutes(source) {
  const matches = [...source.matchAll(routePattern)];
  return matches.map((match, index) => {
    const start = match.index;
    const end = matches[index + 1]?.index ?? source.length;
    const block = source.slice(start, end);
    const permissions = [...new Set([
      ...[...block.matchAll(/requirePermission\(request\s*,\s*reply\s*,\s*['"]([^'"]+)/g)].map((item) => item[1]),
      ...(block.includes('if(!importReadPermitted(request,reply))return;') ? importReadPermissions : []),
      ...(block.includes("if(!['agency.access.manage','clients.read','claims.read'].every(cap=>requirePermission(request,reply,cap)))return;") ? importReadPermissions : []),
      ...(block.includes("if(!importBatchCapabilities('import-batch.create').every(cap=>requirePermission(request,reply,cap)))return;") ? importCreatePermissions : []),
      ...(block.includes('requireAttachmentQuarantineAdmin(request,reply') ? ['agency.access.manage'] : []),
      ...(block.includes('requireIntegrationAdmin(request,reply') ? ['agency.access.manage'] : []),
      ...(block.includes('familyAdmin(request,reply') ? ['agency.access.manage'] : []),
    ])];
    return { method: /^app\.(\w+)/.exec(match[0])?.[1], path: match[2], block, permissions };
  });
}

test('every tenant business route matches its reviewed capability matrix entry', async () => {
  const [source, rawManifest] = await Promise.all([readFile(appPath, 'utf8'), readFile(routeCapabilityManifestPath, 'utf8')]);
  const manifest = JSON.parse(rawManifest);
  assert.equal(manifest.source, 'server/app.js');
  assert.equal(manifest.scope, 'agency business API routes; direct and verified delegated route capability guards');
  assert.equal(manifest.routeCount, 526, 'review the capability inventory when business routes are added or removed');

  assert.ok(source.includes("const importReaderCapabilities=['agency.access.manage','clients.read','claims.read'];"));
  assert.match(source,/const importReadPermitted=\(request,reply\)=>importReaderCapabilities.every\(capability=>requirePermission\(request,reply,capability\)\);/);
  assert.match(source,/const importBatchCapabilities=operation=>operation==='import-batch.create'\|\|operation==='provider-import-review.convert'\?\['agency.access.manage','clients.write','claims.write'\]/);
  const actual = apiRoutes(source)
    .filter(({ path }) => path.startsWith('/v1/')
      && !path.startsWith('/v1/auth/')
      && !path.startsWith('/v1/portal/')
      && !path.startsWith('/v1/mitigation/')
      && !path.startsWith('/v1/platform/')
      && path !== '/v1/agency/my-capabilities')
    .map(({ method, path, permissions }) => ({ method, path, capabilities: [...permissions].sort() }))
    .sort((left, right) => `${left.method} ${left.path}`.localeCompare(`${right.method} ${right.path}`));

  assert.ok(actual.every(({ capabilities }) => capabilities.length > 0), 'every tenant business route must have an explicit capability guard');
  assert.deepEqual(actual, manifest.routes,
    'a route or capability guard change requires an explicit update and review of the route-to-capability matrix');
});

test('default role × route matrix models the conditional routes explicitly', async () => {
  const rawManifest = await readFile(routeCapabilityManifestPath, 'utf8');
  const manifest = JSON.parse(rawManifest);
  const multiCapabilityRoutes = manifest.routes.filter(({ capabilities }) => capabilities.length > 1);
  const conditionalRoutes = manifest.conditionalRoutes ?? [];
  assert.deepEqual(conditionalRoutes, [
{"method":"get","path":"/v1/import-center/claimwizard-export-absences","condition":"Active staff membership and current Mortgage visibility for the active agency. Both terminal manifests and the current head are verified on each page.","baselineAccess":"agency.access.manage AND claims.read AND clients.read AND Mortgage visibility","apiTests":["worker commits the terminal receipt and cursor together and a fresh reader recovers both generations"]},
...logoContextConditionalRoutes,
...partnerIntentConditionalRoutes,
...shareIntentConditionalRoutes,
...requestIntentConditionalRoutes,
...profileIntentConditionalRoutes,
...agencyLogoPublicationConditionalRoutes,
...agencyLogoIntakeConditionalRoutes,
{"method":"post","path":"/v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply","condition":"current clients.read/write, documents.read/review_extraction and Admin or visible Mortgage with current Client/Document/draft/target scope; optional Carrier pair requires approved policy.carrierName and exact active current snapshot for new selections; keep original snapshot or explicit unlink; all changes and durable draft nonce atomic, no approval bypass or name inference","baselineAccess":"clients.read AND clients.write AND documents.read AND documents.review_extraction; current Mortgage visibility for non-Admin; claims.write additionally when applying Claim fields","apiTests":["Approved apply creates a Policy with an explicit Carrier snapshot atomically and a spent draft nonce preserves selection after purge","Approved apply rejects stale, archived, foreign or mismatched Carrier without changing approved fields or earlier Client/Property changes","Approved apply Carrier selection retains current document/Mortgage admission and cannot be authorized by documents.write alone"]},
...[{"method":"get","path":"/v1/policies/:policyId/carrier-link","condition":"current clients.read and active agency/actor/membership; locked visible Client and available Property/Policy; agency-local saved Carrier identity/version/name snapshot and current catalog status/version only; no Claim or policy number access implied","baselineAccess":"clients.read without clients.write, claims.read or activity.read","apiTests":["Policy atomically binds an explicit Carrier identity/version/name without matching legacy text or changing the existing Policy DTO"]},{"method":"post","path":"/v1/policies","condition":"clients.write baseline; non-null explicit carrierId additionally requires current clients.read and active Carrier exact version/name; same transaction and durable Policy nonce; legacy text never auto-matches by name","baselineAccess":"clients.write; explicit Carrier selection also clients.read","apiTests":["Policy Carrier shape, current version/name/status/tenant/capability reject atomically; existing asset nonce receipts preserve the exact selection after purge"]}],
...[{"method":"get","path":"/v1/carrier-write-intent","condition":"current active Staff actor/agency/membership and locked capabilities; agency-owned reference catalog only, stable identity, no Client/Claim grant; mutations require original version and actor-owned durable nonce; outcome lookup is read-only, future fence never undoes a commit; history requires activity.read","baselineAccess":"clients.read","apiTests":["Carrier outcome lookup is read-only after write revocation; an owned future fence cannot reverse a commit"]},{"method":"post","path":"/v1/carrier-write-intent/cancel","condition":"current active Staff actor/agency/membership and locked capabilities; agency-owned reference catalog only, stable identity, no Client/Claim grant; mutations require original version and actor-owned durable nonce; outcome lookup is read-only, future fence never undoes a commit; history requires activity.read","baselineAccess":"clients.read AND clients.write","apiTests":["Carrier outcome lookup is read-only after write revocation; an owned future fence cannot reverse a commit"]},{"method":"get","path":"/v1/carriers","condition":"current active Staff actor/agency/membership and locked capabilities; agency-owned reference catalog only, stable identity, no Client/Claim grant; mutations require original version and actor-owned durable nonce; outcome lookup is read-only, future fence never undoes a commit; history requires activity.read","baselineAccess":"clients.read","apiTests":["Carrier current tenant, membership, cursor/filter and capability boundaries hold without Client or Claim ownership"]},{"method":"get","path":"/v1/carriers/:carrierId","condition":"current active Staff actor/agency/membership and locked capabilities; agency-owned reference catalog only, stable identity, no Client/Claim grant; mutations require original version and actor-owned durable nonce; outcome lookup is read-only, future fence never undoes a commit; history requires activity.read","baselineAccess":"clients.read","apiTests":["Carrier current tenant, membership, cursor/filter and capability boundaries hold without Client or Claim ownership"]},{"method":"post","path":"/v1/carriers","condition":"current active Staff actor/agency/membership and locked capabilities; agency-owned reference catalog only, stable identity, no Client/Claim grant; mutations require original version and actor-owned durable nonce; outcome lookup is read-only, future fence never undoes a commit; history requires activity.read","baselineAccess":"clients.read AND clients.write","apiTests":["Carrier create/edit/archive/restore preserve independent identities, immutable revisions, minimal audit and no policy effects"]},{"method":"patch","path":"/v1/carriers/:carrierId","condition":"current active Staff actor/agency/membership and locked capabilities; agency-owned reference catalog only, stable identity, no Client/Claim grant; mutations require original version and actor-owned durable nonce; outcome lookup is read-only, future fence never undoes a commit; history requires activity.read","baselineAccess":"clients.read AND clients.write","apiTests":["Carrier create/edit/archive/restore preserve independent identities, immutable revisions, minimal audit and no policy effects"]},{"method":"get","path":"/v1/carriers/:carrierId/versions","condition":"current active Staff actor/agency/membership and locked capabilities; agency-owned reference catalog only, stable identity, no Client/Claim grant; mutations require original version and actor-owned durable nonce; outcome lookup is read-only, future fence never undoes a commit; history requires activity.read","baselineAccess":"activity.read AND clients.read","apiTests":["Carrier current tenant, membership, cursor/filter and capability boundaries hold without Client or Claim ownership"]}],
{"method":"get","path":"/v1/clients/:clientId/assets/:entity/:assetId/history","condition":"current clients.read AND activity.read, active agency membership, locked Client scope and current active/archived Property or Policy owned by that Client; minimized object audit metadata only; no Claim or global audit permission implied","baselineAccess":"clients.read AND activity.read without claims.read or audit.read_all","apiTests":["Current asset, Client, tenant, activity capability and membership control history independently of audit.read_all or claims.read"]},
...familyReviewConditionalRoutes,
...humanFamilyConditionalRoutes,
{"method":"get","path":"/v1/claims/:claimId/documents/:documentId/versions/:artifactId/content","condition":"current Claim/Client/Document and historical snapshot classification/Mortgage; internal active parent; exact artifact terminal clean and verified private bytes under class/object locks; never current fallback","baselineAccess":"documents.read without documents.write, claims.read or clients.read","apiTests":["Historical snapshot classification/Mortgage and current parent authority are checked independently with read-only permissions"]},
{"method":"get","path":"/v1/claims/:claimId/documents/:documentId/content-upload-intent","condition":"Current document and historical artifact permissions, same claim, agency, actor and membership as the first upload","baselineAccess":"claims.read AND documents.read","apiTests":["first upload receipt after a lost HTTP 201 and purged snapshot identifies the exact original after replacement"]},
{"method":"post","path":"/v1/claims/:claimId/documents/:documentId/content-upload-intent/cancel","condition":"Current document read and write permissions, the original membership and nonce lock; a prior admitted upload retains its original artifact","baselineAccess":"claims.read AND documents.read AND documents.write","apiTests":["a reviewed future fence blocks the late original POST while leaving a fresh nonce free to upload"]},
{"method":"get","path":"/v1/claims/:claimId/documents/:documentId/version-creation-intent","condition":"current documents.read and visible Claim/Client/Document plus immutable snapshot classification/Mortgage; owned durable version nonce; unknown is not proof of no historical commit","baselineAccess":"documents.read without documents.write, claims.read or clients.read","apiTests":["Read authority survives write revocation for version outcomes while cancel and replay require current writes"]},
{"method":"post","path":"/v1/claims/:claimId/documents/:documentId/version-creation-intent/cancel","condition":"current documents.read/write and visible current parent/snapshot; same nonce lock as writer, committed receipt wins; future barrier never removes bytes or undoes an admitted artifact","baselineAccess":"documents.read AND documents.write without claims.read or clients.read","apiTests":["Unknown version intent is read-only and a durable future fence blocks late byte submission"]},
{"method":"post","path":"/v1/claims/:claimId/documents/:documentId/versions","condition":"current documents.read/write and visible Claim/Client/Document classification/Mortgage; internal prior bytes and exact If-Match; explicit publication revocation and archive restore; fresh artifact quarantine and durable actor nonce","baselineAccess":"documents.read AND documents.write without claims.read or clients.read","apiTests":["Document-only scoped capabilities allow version intake while foreign and unknown parent probes stay hidden"]},
{"method":"post","path":"/v1/support-tickets/:ticketId/update-write-intent/cancel","condition":"support.tickets.read and support.tickets.write always; reference assign true additionally requires current support.tickets.assign; committed result never undoes ticket","baselineAccess":"support.tickets.read AND support.tickets.write","apiTests":["Support fresh role/capability authority denies write replay/cancel but permits authorized read-only recovery"]},
{"method":"get","path":"/v1/claims/:claimId/command-write-record/:kind","condition":"current active actor agency and owner membership; claims.read plus claims.assign for assign or claims.write for transition and claims.reopen when original reopen flag is true; current Claim/Client scope, exact target parent version authority flag and actor operation nonce; future fence never applies or undoes a command","baselineAccess":"claims.read AND current kind-specific write capability; claims.reopen additionally for reopen=true","apiTests":["Claim command outcome future fence and current record expose reviewed minimal contracts"]},
{"method":"get","path":"/v1/claims/:claimId/command-write-intents/:kind","condition":"current active actor agency and owner membership; claims.read plus claims.assign for assign or claims.write for transition and claims.reopen when original reopen flag is true; current Claim/Client scope, exact target parent version authority flag and actor operation nonce; future fence never applies or undoes a command","baselineAccess":"claims.read AND current kind-specific write capability; claims.reopen additionally for reopen=true","apiTests":["Claim command outcome future fence and current record expose reviewed minimal contracts"]},
{"method":"post","path":"/v1/claims/:claimId/command-write-intents/:kind/cancel","condition":"current active actor agency and owner membership; claims.read plus claims.assign for assign or claims.write for transition and claims.reopen when original reopen flag is true; current Claim/Client scope, exact target parent version authority flag and actor operation nonce; future fence never applies or undoes a command","baselineAccess":"claims.read AND current kind-specific write capability; claims.reopen additionally for reopen=true","apiTests":["Claim command outcome future fence and current record expose reviewed minimal contracts"]},
{"method":"get","path":"/v1/agency/members/:membershipId/label-restore-intent","condition":"current active Admin principal, agency and owner membership; exact target/current/history versions and original actor nonce; future fence never restores or undoes a membership label","baselineAccess":"agency_admin only","apiTests":["membership label restore intent lookup and fence expose only owned minimal outcomes"]},
{"method":"post","path":"/v1/agency/members/:membershipId/label-restore-intent/cancel","condition":"current active Admin principal, agency and owner membership; exact target/current/history versions and original actor nonce; future fence never restores or undoes a membership label","baselineAccess":"agency_admin only","apiTests":["membership label restore intent lookup and fence expose only owned minimal outcomes"]},
{"method":"post","path":"/v1/tasks/:taskId/write-intent/cancel","condition":"current tasks.read and tasks.write; tasks.reopen additionally for reopen; existing current Task/Claim/Client scope and checklist item binding; original actor operation nonce lock and exact version; future fence never reverts a commit","baselineAccess":"tasks.read AND tasks.write; tasks.reopen additionally only for reopen; direct Client retains existing clients.read","apiTests":["Task reopen fence requires its current extra capability while read-only outcome does not","Task intent rejects mismatched version target item and another readable Task without consuming the nonce"]},
{"method":"get","path":"/v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/write-intent","condition":"current clients.read and documents.read plus documents.extract for update/submit or documents.review_extraction for review/apply and clients.write for apply; current clean source, Mortgage and Client/Document scope, original author for update/submit and independent reviewer; original actor command nonce lock, version and minimal outcome/future fence; apply Claim reference also requires current claims.write","baselineAccess":"read scope AND command-specific current capabilities; default route baseline only, not kind-specific authorization","apiTests":["Submit outcome survives downstream review without confusing current status with historical result","Write ledger forces actor RLS and append-only grants, closed apply refs, empty cancellation audit and parent-erasure survival"]},
{"method":"post","path":"/v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/write-intent/cancel","condition":"current clients.read and documents.read plus documents.extract for update/submit or documents.review_extraction for review/apply and clients.write for apply; current clean source, Mortgage and Client/Document scope, original author for update/submit and independent reviewer; original actor command nonce lock, version and minimal outcome/future fence; apply Claim reference also requires current claims.write","baselineAccess":"read scope AND command-specific current capabilities; default route baseline only, not kind-specific authorization","apiTests":["Submit outcome survives downstream review without confusing current status with historical result","Write ledger forces actor RLS and append-only grants, closed apply refs, empty cancellation audit and parent-erasure survival"]},
{"method":"get","path":"/v1/clients/:clientId/policy-documents/:documentId/extraction-draft-intent","condition":"current clients.read, documents.read and documents.extract; current Client and visible internal clean policy_source; agency/actor nonce and original policy.extraction.create lock; read-only identity lookup or durable future fence that never deletes a committed Draft","baselineAccess":"clients.read AND documents.read AND documents.extract AND current Mortgage/Client/Document authority","apiTests":["Manual draft lookup is read-only unknown and returns only the current authorized creation identity after snapshot purge","Manual draft future fence is durable/idempotent and blocks a late original creation without candidates"]},
{"method":"post","path":"/v1/clients/:clientId/policy-documents/:documentId/extraction-draft-intent/cancel","condition":"current clients.read, documents.read and documents.extract; current Client and visible internal clean policy_source; agency/actor nonce and original policy.extraction.create lock; read-only identity lookup or durable future fence that never deletes a committed Draft","baselineAccess":"clients.read AND documents.read AND documents.extract AND current Mortgage/Client/Document authority","apiTests":["Manual draft lookup is read-only unknown and returns only the current authorized creation identity after snapshot purge","Manual draft future fence is durable/idempotent and blocks a late original creation without candidates"]},
{"method":"get","path":"/v1/clients/:clientId/policy-upload-intent","condition":"current documents.read and documents.write plus Admin or visible Mortgage and current Client/Document scope; own agency/actor nonce and same policy.document.upload lock; read-only minimal outcome or durable future fence, never deleting a committed Document","baselineAccess":"documents.read AND documents.write AND current Mortgage/Client/Document authority","apiTests":["Policy upload intent unknown lookup is minimal, authenticated with original replay capabilities and read-only","Policy upload future fence blocks a late original writer without a Document or receipt"]},
{"method":"post","path":"/v1/clients/:clientId/policy-upload-intent/cancel","condition":"current documents.read and documents.write plus Admin or visible Mortgage and current Client/Document scope; own agency/actor nonce and same policy.document.upload lock; read-only minimal outcome or durable future fence, never deleting a committed Document","baselineAccess":"documents.read AND documents.write AND current Mortgage/Client/Document authority","apiTests":["Policy upload intent unknown lookup is minimal, authenticated with original replay capabilities and read-only","Policy upload future fence blocks a late original writer without a Document or receipt"]},
{"method":"get","path":"/v1/clients/:clientId/policyholders","condition":"active and archived retain clients.read plus claims.write; deleted additionally requires clients.write under the current role and Client lock; cursor remains bound to Client and status","baselineAccess":"clients.read AND claims.write for active/archived; clients.write additionally for deleted","apiTests":["Deleted Policyholder discovery requires editor authority while active lists and original writer replay rules remain unchanged"]},
{"method":"get","path":"/v1/clients/:clientId/policyholders/:policyholderId","condition":"current Client scope and editor capabilities; exact Policyholder including restorable soft-deleted state for singleton; actor nonce operation binding; durable current outcome or future fence, no name in ledger or lookup","baselineAccess":"claims.write AND clients.read AND clients.write","apiTests":["Policyholder editor singleton and durable write intents retain exact parent and minimal owned outcomes"]},
{"method":"get","path":"/v1/clients/:clientId/policyholder-write-intent","condition":"current Client scope and editor capabilities; exact Policyholder including restorable soft-deleted state for singleton; actor nonce operation binding; durable current outcome or future fence, no name in ledger or lookup","baselineAccess":"claims.write AND clients.read AND clients.write","apiTests":["Policyholder editor singleton and durable write intents retain exact parent and minimal owned outcomes"]},
{"method":"post","path":"/v1/clients/:clientId/policyholder-write-intent/cancel","condition":"current Client scope and editor capabilities; exact Policyholder including restorable soft-deleted state for singleton; actor nonce operation binding; durable current outcome or future fence, no name in ledger or lookup","baselineAccess":"claims.write AND clients.read AND clients.write","apiTests":["Policyholder editor singleton and durable write intents retain exact parent and minimal owned outcomes"]},
{"method":"get","path":"/v1/clients/:clientId/task-creation-intent","condition":"current direct Client and Task scope; actor/agency nonce; same task.create lock; minimal created or unknown outcome; durable future fence never cancels an existing Task","baselineAccess":"clients.read AND tasks.read","apiTests":["Direct Client task creation intents expose owned minimal outcome and a future fence without a Claim"]},
{"method":"post","path":"/v1/clients/:clientId/task-creation-intent/cancel","condition":"current direct Client and Task scope; actor/agency nonce; same task.create lock; minimal created or unknown outcome; durable future fence never cancels an existing Task","baselineAccess":"clients.read AND tasks.read AND tasks.write","apiTests":["Direct Client task creation intents expose owned minimal outcome and a future fence without a Claim"]},
{"method":"get","path":"/v1/properties/:propertyId/mortgage-write-intent","condition":"current Client Property and Mortgage visibility/Admin; actor nonce lock; original parent/target/version; minimal durable outcome or future fence; documents.write grants no Mortgage visibility","baselineAccess":"clients.read AND clients.write AND current Client/Property scope AND Mortgage visibility or Admin","apiTests":["Mortgage write intents expose minimal owned outcome and a future fence under current visibility"]},
{"method":"post","path":"/v1/properties/:propertyId/mortgage-write-intent/cancel","condition":"current Client Property and Mortgage visibility/Admin; actor nonce lock; original parent/target/version; minimal durable outcome or future fence; documents.write grants no Mortgage visibility","baselineAccess":"clients.read AND clients.write AND current Client/Property scope AND Mortgage visibility or Admin","apiTests":["Mortgage write intents expose minimal owned outcome and a future fence under current visibility"]},
{"method":"get","path":"/v1/clients/:clientId/asset-write-intent","condition":"current Client and Property/Policy scope; actor nonce lock; original entity/kind/target/version; minimal durable outcome or future fence; unknown is not no-commit","baselineAccess":"clients.read AND clients.write AND current Client/asset scope","apiTests":["Client asset write intents expose minimal owned outcome and a future fence"]},
{"method":"post","path":"/v1/clients/:clientId/asset-write-intent/cancel","condition":"current Client and Property/Policy scope; actor nonce lock; original entity/kind/target/version; minimal durable outcome or future fence; unknown is not no-commit","baselineAccess":"clients.read AND clients.write AND current Client/asset scope","apiTests":["Client asset write intents expose minimal owned outcome and a future fence"]},
{"method":"get","path":"/v1/claims/:claimId/portal-requests/:requestId/write-intent","condition":"current Staff Claim and Portal read/write scope; schedule additionally calendar.write; actor nonce lock, original Claim/Request/version, minimal durable outcome or future fence; unknown is not no-commit","baselineAccess":"claims.read AND portal_requests.read AND portal_requests.write; schedule also calendar.write","apiTests":["Portal request write intents expose minimal scoped outcome and future fencing without payload persistence"]},
{"method":"post","path":"/v1/claims/:claimId/portal-requests/:requestId/write-intent/cancel","condition":"current Staff Claim and Portal read/write scope; schedule additionally calendar.write; actor nonce lock, original Claim/Request/version, minimal durable outcome or future fence; unknown is not no-commit","baselineAccess":"claims.read AND portal_requests.read AND portal_requests.write; schedule also calendar.write","apiTests":["Portal request write intents expose minimal scoped outcome and future fencing without payload persistence"]},
{"method":"patch","path":"/v1/shared-claim-views/:viewId","condition":"current Staff owner and claims.read; current identity/member/cap locks; version precondition for mutation; content hold protects edit/erase; parent-bound durable grant intent, no reactivation or row permissions","baselineAccess":"claims.read AND current publication owner","apiTests":["Shared content API replaces and tombstones only owned current configuration without erasing grant history","Shared mutations enforce own authority closed payloads current version and hold while allowing metadata grants and revocation"]},
{"method":"delete","path":"/v1/shared-claim-views/:viewId","condition":"current Staff owner and claims.read; current identity/member/cap locks; version precondition for mutation; content hold protects edit/erase; parent-bound durable grant intent, no reactivation or row permissions","baselineAccess":"claims.read AND current publication owner","apiTests":["Shared content API replaces and tombstones only owned current configuration without erasing grant history","Shared mutations enforce own authority closed payloads current version and hold while allowing metadata grants and revocation"]},
{"method":"post","path":"/v1/shared-claim-views/:viewId/grants","condition":"current Staff owner and claims.read; current identity/member/cap locks; version precondition for mutation; content hold protects edit/erase; parent-bound durable grant intent, no reactivation or row permissions","baselineAccess":"claims.read AND current publication owner","apiTests":["Shared regrant API uses a new terminal-history row and durable parent-bound receipt without restoring a revoked grant","Shared regrant recipient quota serializes API contenders at the last available slot"]},
{"method":"get","path":"/v1/shared-claim-views/:viewId/grants/creation-intent","condition":"current Staff owner and claims.read; current identity/member/cap locks; version precondition for mutation; content hold protects edit/erase; parent-bound durable grant intent, no reactivation or row permissions","baselineAccess":"claims.read AND current publication owner","apiTests":["Shared grant intent is write-free on lookup and cancels late regrant without consuming another parent or entity nonce","Shared grant create and cancel serialize with one durable winner in both observed queued orders"]},
{"method":"post","path":"/v1/shared-claim-views/:viewId/grants/creation-intent/cancel","condition":"current Staff owner and claims.read; current identity/member/cap locks; version precondition for mutation; content hold protects edit/erase; parent-bound durable grant intent, no reactivation or row permissions","baselineAccess":"claims.read AND current publication owner","apiTests":["Shared grant intent is write-free on lookup and cancels late regrant without consuming another parent or entity nonce","Shared grant create and cancel serialize with one durable winner in both observed queued orders"]},
{"method":"patch","path":"/v1/shared-client-views/:viewId","condition":"current Staff owner and clients.read; current identity/member/cap locks; version precondition for mutation; content hold protects edit/erase; parent-bound durable grant intent, no reactivation or row permissions","baselineAccess":"clients.read AND current publication owner","apiTests":["Shared content API replaces and tombstones only owned current configuration without erasing grant history","Shared mutations enforce own authority closed payloads current version and hold while allowing metadata grants and revocation"]},
{"method":"delete","path":"/v1/shared-client-views/:viewId","condition":"current Staff owner and clients.read; current identity/member/cap locks; version precondition for mutation; content hold protects edit/erase; parent-bound durable grant intent, no reactivation or row permissions","baselineAccess":"clients.read AND current publication owner","apiTests":["Shared content API replaces and tombstones only owned current configuration without erasing grant history","Shared mutations enforce own authority closed payloads current version and hold while allowing metadata grants and revocation"]},
{"method":"post","path":"/v1/shared-client-views/:viewId/grants","condition":"current Staff owner and clients.read; current identity/member/cap locks; version precondition for mutation; content hold protects edit/erase; parent-bound durable grant intent, no reactivation or row permissions","baselineAccess":"clients.read AND current publication owner","apiTests":["Shared regrant API uses a new terminal-history row and durable parent-bound receipt without restoring a revoked grant","Shared regrant recipient quota serializes API contenders at the last available slot"]},
{"method":"get","path":"/v1/shared-client-views/:viewId/grants/creation-intent","condition":"current Staff owner and clients.read; current identity/member/cap locks; version precondition for mutation; content hold protects edit/erase; parent-bound durable grant intent, no reactivation or row permissions","baselineAccess":"clients.read AND current publication owner","apiTests":["Shared grant intent is write-free on lookup and cancels late regrant without consuming another parent or entity nonce","Shared grant create and cancel serialize with one durable winner in both observed queued orders"]},
{"method":"post","path":"/v1/shared-client-views/:viewId/grants/creation-intent/cancel","condition":"current Staff owner and clients.read; current identity/member/cap locks; version precondition for mutation; content hold protects edit/erase; parent-bound durable grant intent, no reactivation or row permissions","baselineAccess":"clients.read AND current publication owner","apiTests":["Shared grant intent is write-free on lookup and cancels late regrant without consuming another parent or entity nonce","Shared grant create and cancel serialize with one durable winner in both observed queued orders"]},
{"method":"delete","path":"/v1/shared-claim-views/:viewId/grants/:grantId","condition":"active Staff principal/session/membership and current claims.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"claims.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared grant revocation API waits for an authorized read and its audit failure rolls back the terminal change and snapshot","Shared creation replay survives snapshot purge without regranting a revoked recipient or resurrecting a tombstone"]},
{"method":"delete","path":"/v1/shared-client-views/:viewId/grants/:grantId","condition":"active Staff principal/session/membership and current clients.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"clients.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared grant revocation API waits for an authorized read and its audit failure rolls back the terminal change and snapshot","Shared creation replay survives snapshot purge without regranting a revoked recipient or resurrecting a tombstone"]},
{"method":"get","path":"/v1/shared-claim-views/:viewId/grants","condition":"active Staff principal/session/membership and current claims.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"claims.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared recipient and grant lists paginate only minimal current eligible metadata, with parent-bound cursors and no delegation"]},
{"method":"get","path":"/v1/shared-claim-views/creation-intent","condition":"active Staff principal/session/membership and current claims.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"claims.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared publication creates one owner configuration and selected grants atomically with minimal audit and snapshot","Shared creation fence is durable and entity scoped while committed cancellation does not revoke grants"]},
{"method":"get","path":"/v1/shared-claim-views/recipients","condition":"active Staff principal/session/membership and current claims.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"claims.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared recipient and grant lists paginate only minimal current eligible metadata, with parent-bound cursors and no delegation"]},
{"method":"get","path":"/v1/shared-client-views/:viewId/grants","condition":"active Staff principal/session/membership and current clients.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"clients.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared recipient and grant lists paginate only minimal current eligible metadata, with parent-bound cursors and no delegation"]},
{"method":"get","path":"/v1/shared-client-views/creation-intent","condition":"active Staff principal/session/membership and current clients.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"clients.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared publication creates one owner configuration and selected grants atomically with minimal audit and snapshot","Shared creation fence is durable and entity scoped while committed cancellation does not revoke grants"]},
{"method":"get","path":"/v1/shared-client-views/recipients","condition":"active Staff principal/session/membership and current clients.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"clients.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared recipient and grant lists paginate only minimal current eligible metadata, with parent-bound cursors and no delegation"]},
{"method":"post","path":"/v1/shared-claim-views","condition":"active Staff principal/session/membership and current claims.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"claims.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared publication creates one owner configuration and selected grants atomically with minimal audit and snapshot","Shared creation fence is durable and entity scoped while committed cancellation does not revoke grants"]},
{"method":"post","path":"/v1/shared-claim-views/creation-intent/cancel","condition":"active Staff principal/session/membership and current claims.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"claims.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared publication creates one owner configuration and selected grants atomically with minimal audit and snapshot","Shared creation fence is durable and entity scoped while committed cancellation does not revoke grants"]},
{"method":"post","path":"/v1/shared-client-views","condition":"active Staff principal/session/membership and current clients.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"clients.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared publication creates one owner configuration and selected grants atomically with minimal audit and snapshot","Shared creation fence is durable and entity scoped while committed cancellation does not revoke grants"]},
{"method":"post","path":"/v1/shared-client-views/creation-intent/cancel","condition":"active Staff principal/session/membership and current clients.read; publication owner only for grants, eligible same-agency recipients for publication; own actor/member/entity intent; current authority on replay; configuration and grant metadata only","baselineAccess":"clients.read AND current Staff ownership or eligible recipient selection","apiTests":["Shared publication creates one owner configuration and selected grants atomically with minimal audit and snapshot","Shared creation fence is durable and entity scoped while committed cancellation does not revoke grants"]},
{"method": "get", "path": "/v1/shared-claim-views", "condition": "active Staff principal/session/membership and current claims.read; current owner or active recipient grant; owner remains active and authorized; configuration only, no row/field grants", "baselineAccess": "claims.read AND current ownership or recipient grant", "apiTests": ["Shared readers return minimal authorized DTOs and owned/received keyset pages without row, ACL or private preference authority", "Shared read queued after an uncommitted grant revocation observes the committed denial rather than old configuration"]},{"method": "get", "path": "/v1/shared-claim-views/:viewId", "condition": "active Staff principal/session/membership and current claims.read; current owner or active recipient grant; owner remains active and authorized; configuration only, no row/field grants", "baselineAccess": "claims.read AND current ownership or recipient grant", "apiTests": ["Shared readers return minimal authorized DTOs and owned/received keyset pages without row, ACL or private preference authority", "Shared read queued after an uncommitted grant revocation observes the committed denial rather than old configuration"]},{"method": "get", "path": "/v1/shared-client-views", "condition": "active Staff principal/session/membership and current clients.read; current owner or active recipient grant; owner remains active and authorized; configuration only, no row/field grants", "baselineAccess": "clients.read AND current ownership or recipient grant", "apiTests": ["Shared readers return minimal authorized DTOs and owned/received keyset pages without row, ACL or private preference authority", "Shared read queued after an uncommitted grant revocation observes the committed denial rather than old configuration"]},{"method": "get", "path": "/v1/shared-client-views/:viewId", "condition": "active Staff principal/session/membership and current clients.read; current owner or active recipient grant; owner remains active and authorized; configuration only, no row/field grants", "baselineAccess": "clients.read AND current ownership or recipient grant", "apiTests": ["Shared readers return minimal authorized DTOs and owned/received keyset pages without row, ACL or private preference authority", "Shared read queued after an uncommitted grant revocation observes the committed denial rather than old configuration"]},
    {"method": "get", "path": "/v1/calendar/creation-intent", "condition": "current Calendar read/write and Claim read scope; own actor/agency nonce; original/current parent binding; GET never writes; unknown does not prove absence", "baselineAccess": "calendar.read AND calendar.write AND claims.read", "apiTests": ["Calendar creation intent cancellation fences late requests and validates authority key and parent", "Calendar creation intent enforces current capabilities and original parent after commit"]},
    {"method": "post", "path": "/v1/calendar/creation-intent/cancel", "condition": "same create nonce lock and current Calendar read/write and Claim read scope; committed event resolves unchanged; otherwise durable fence rejects late creation", "baselineAccess": "calendar.read AND calendar.write AND claims.read", "apiTests": ["Calendar creation intent cancellation fences late requests and validates authority key and parent", "Calendar creation intent enforces current capabilities and original parent after commit"]},

    {"method": "get", "path": "/v1/tasks/:taskId/checklist-creation-intent", "condition": "current Task and parent read scope; own actor/agency nonce; GET never writes and unknown is not absence of historical commit", "baselineAccess": "tasks.read", "apiTests": ["Checklist creation intent resolution and cancellation fence committed and late requests under current scope"]},
    {"method": "post", "path": "/v1/tasks/:taskId/checklist-creation-intent/cancel", "condition": "current Task and parent read/write scope; same creation lock; committed item resolves unchanged; unknown nonce durably fences late creation", "baselineAccess": "tasks.read AND tasks.write", "apiTests": ["Checklist creation intent resolution and cancellation fence committed and late requests under current scope"]},
    {"method": "get", "path": "/v1/tasks/creation-intent", "condition": "current Claim and Task read scope; nonce belongs to current actor and agency; unknown never confirms no commit", "baselineAccess": "claims.read AND tasks.read", "apiTests": ["Claim Task creation intent resolution and cancellation fence committed and late requests under current scope"]},
    {"method": "post", "path": "/v1/tasks/creation-intent/cancel", "condition": "current Claim and Task read/write scope; committed creation resolves without Task cancellation; unknown nonce is durably fenced against late submission", "baselineAccess": "claims.read AND tasks.read AND tasks.write", "apiTests": ["Claim Task creation intent resolution and cancellation fence committed and late requests under current scope"]},
    {"method":"post","path":"/v1/clients/create-attempt/cancel","condition":"current clients.read and clients.write; same Client creation nonce lock; a committed result is reauthorized and otherwise a durable payload-free fence blocks late creation","baselineAccess":"clients.read AND clients.write","apiTests":["Client unknown cancellation is durable/idempotent and late creation is fenced without business writes","Client creation and cancellation serialize to one durable winner in both queued lock orders"]},
    {
      method: 'get',
      path: '/v1/clients/create-attempt',
      condition: 'clients.read and clients.write are revalidated under the creation nonce lock; durable receipt or present legacy snapshot returns only its current authorized client ID; unknown never proves no historical creation',
      baselineAccess: 'clients.read AND clients.write',
      apiTests: ['assistant can read and update clients it creates while remaining isolated from unassigned agency clients'],
    },
    {
      method: 'get',
      path: '/v1/claims/:claimId/signature-assignees',
      condition: 'approvals.write, claims.read, and documents.read are required; only active agency admins and adjusters with a current license for the claim region are returned under the actor claim scope',
      baselineAccess: 'agency_admin or adjuster with all three capabilities and an eligible claim scope',
      apiTests: ['signature proposals bind a clean claim document version and active linked signers without contact or delivery content'],
    },
    {
      method: 'get',
      path: '/v1/signature-packets/:packetId',
      condition: 'approvals.read, claims.read, and documents.read are required; packet reads are revalidated through the linked approved proposal and claim scope',
      baselineAccess: 'agency_admin or proposal creator with all three capabilities and linked claim access',
      apiTests: ['signature proposal approval prepares one immutable internal packet and never creates a legal signature or outbound action'],
    },
    {
      method: 'post',
      path: '/v1/approvals/:approvalId/apply-signature-packet',
      condition: 'approvals.read, approvals.decide, approvals.write, claims.read, and documents.read are required; only an independently approved signature proposal may prepare a packet after the source document and signer eligibility are revalidated under lock',
      baselineAccess: 'agency_admin or proposal creator with all five capabilities and linked claim access',
      apiTests: ['signature proposal approval prepares one immutable internal packet and never creates a legal signature or outbound action'],
    },
    {
      method: 'get',
      path: '/v1/agency/custom-fields',
      condition: 'entityType=client requires clients.read; entityType=claim requires claims.read; status=archived additionally requires agency.access.manage',
      baselineAccess: 'clients.read OR claims.read for active definitions',
      apiTests: ['custom field definitions are tenant scoped, typed, role filtered, versioned, and audited'],
    },
      {
        method: 'get',
        path: '/v1/agency/custom-fields/:fieldId',
        condition: 'entityType=client requires clients.read; entityType=claim requires claims.read; status=archived additionally requires agency.access.manage; definitions hidden by role projection return 404',
        baselineAccess: 'clients.read OR claims.read for active definitions visible to the requesting role',
        apiTests: ['custom field definitions are tenant scoped, typed, role filtered, versioned, and audited'],
      },
    {
      method: 'get',
      path: '/v1/agency/provider-import-mappings',
      condition: 'agency.access.manage and an active agency_admin role are required; configuration is tenant-scoped and no provider connection or external read occurs',
      baselineAccess: 'agency_admin only',
      apiTests: ['agency Admin manages versioned provider field mappings under tenant RLS and safe audit'],
    },
    {
      method: 'put',
      path: '/v1/agency/provider-import-mappings',
      condition: 'agency.access.manage and an active agency_admin role are required; configuration is tenant-scoped and no provider connection or external read occurs',
      baselineAccess: 'agency_admin only',
      apiTests: ['agency Admin manages versioned provider field mappings under tenant RLS and safe audit'],
    },
    {
      method: 'patch',
      path: '/v1/support-tickets/:ticketId',
      condition: 'support.tickets.read and support.tickets.write are always required; including ownerMembershipId additionally requires support.tickets.assign',
      baselineAccess: 'support.tickets.read AND support.tickets.write',
      apiTests: [
        'internal support tickets are tenant scoped, versioned, paginated, and role gated',
        'revoking support.tickets.assign blocks reassignment without changing ticket state',
      ],
    },
    {
      method: 'post',
      path: '/v1/support-tickets',
      condition: 'support.tickets.write is always required; including ownerMembershipId additionally requires support.tickets.assign',
      baselineAccess: 'support.tickets.write',
      apiTests: ['granting support.tickets.write to Accounting permits only a local synthetic ticket'],
    },
    {
      method: 'post',
      path: '/v1/claims',
      condition: 'claims.write is always required; including assigneeMembershipId additionally requires claims.assign',
      baselineAccess: 'claims.write',
      apiTests: ['customer, property, policy, mortgage, and claim form one relationship-safe journey'],
    },
    {
      method: 'post',
      path: '/v1/claims/:claimId/document-extraction-drafts/:draftId/apply',
      condition: 'claims.read, documents.read, documents.review_extraction, and claims.write are all required; the source must be clean, visible, approved, and linked to the same open claim with matching versions',
      baselineAccess: 'claims.read AND documents.read AND documents.review_extraction AND claims.write',
      apiTests: ['claim document extraction is tenant-scoped, versioned, independently reviewed, and never auto-applies candidates'],
    },
    {
      method: 'get',
      path: '/v1/portal-delivery/key-history',
      condition: 'approvals.read and an active agency_admin role are both required; this is not a configurable cross-role capability',
      baselineAccess: 'agency_admin only',
      apiTests: ['portal delivery key lifecycle changes require a distinct agency reviewer and apply atomically with a minimized ledger'],
    },
    {
      method: 'get',
      path: '/v1/portal-delivery/key-ids',
      condition: 'approvals.read and an active agency_admin role are both required; this is not a configurable cross-role capability',
      baselineAccess: 'agency_admin only',
      apiTests: ['portal delivery key lifecycle changes require a distinct agency reviewer and apply atomically with a minimized ledger'],
    },
    {
      method: 'get',
      path: '/v1/portal-delivery/key-registrations',
      condition: 'approvals.read and an active agency_admin role are both required; this is not a configurable cross-role capability',
      baselineAccess: 'agency_admin only',
      apiTests: ['portal delivery first-key registration requires a distinct administrator and an unchanged configured key commitment'],
    },
    {
      method: 'get',
      path: '/v1/portal-delivery/provider-credentials',
      condition: 'approvals.read and an active agency_admin role are required; responses omit secret references and values',
      baselineAccess: 'agency_admin only',
      apiTests: ['portal provider credential review stays inactive until a tenant-bound worker records fresh verification evidence'],
    },
    {
      method: 'get',
      path: '/v1/portal-delivery/provider-credentials/verification-history',
      condition: 'approvals.read and an active agency_admin role are required; projection omits credential versions, secret references, worker identifiers, and adapter details',
      baselineAccess: 'agency_admin only',
      apiTests: ['portal provider credential review stays inactive until a tenant-bound worker records fresh verification evidence'],
    },
    {
      method: 'post',
      path: '/v1/portal-delivery/key-registrations',
      condition: 'approvals.read, approvals.write, and an active agency_admin role are required; key ID must exist in the injected keyring',
      baselineAccess: 'agency_admin only',
      apiTests: ['portal delivery first-key registration requires a distinct administrator and an unchanged configured key commitment'],
    },
    {
      method: 'post',
      path: '/v1/portal-delivery/key-registrations/:requestId/decision',
      condition: 'approvals.read, approvals.decide, and an active agency_admin role are required; reviewer differs from requester',
      baselineAccess: 'agency_admin only',
      apiTests: ['portal delivery first-key registration requires a distinct administrator and an unchanged configured key commitment'],
    },
    {
      method: 'post',
      path: '/v1/portal-delivery/provider-credentials',
      condition: 'approvals.read, approvals.write, and an active agency_admin role are required; secret references must be tenant-bound logical locators',
      baselineAccess: 'agency_admin only',
      apiTests: ['portal provider credential review stays inactive until a tenant-bound worker records fresh verification evidence'],
    },
    {
      method: 'post',
      path: '/v1/portal-delivery/provider-credentials/:requestId/decision',
      condition: 'approvals.read, approvals.decide, and an active agency_admin role are required; reviewer differs from requester',
      baselineAccess: 'agency_admin only',
      apiTests: ['portal provider credential review stays inactive until a tenant-bound worker records fresh verification evidence'],
    },
    ...[
      ['get', '/v1/agency/integration-connections'],
      ['post', '/v1/agency/integration-connections'],
      ['post', '/v1/agency/integration-connections/:connectionId/demo-events'],
      ['get', '/v1/agency/integration-inbox'],
      ['post', '/v1/agency/integration-inbox/:eventId/triage'],
      ['post', '/v1/agency/integration-inbox/:eventId/resolve'],
      ['get', '/v1/agency/integration-inbox/drafts'],
      ['post', '/v1/agency/integration-inbox/drafts/:draftId/reject'],
    ].map(([method, path]) => ({
      method,
      path,
      condition: 'agency.access.manage is required; synthetic event ingest is local-runtime only; candidate claim IDs are revalidated in the agency before a versioned human resolution',
      baselineAccess: 'agency_admin only',
      apiTests: ['integration inbox API persists metadata-only synthetic events with role and tenant checks'],
    })),
    ...[
      ['get', '/v1/agency/invitation-drafts'],
      ['post', '/v1/agency/invitation-drafts'],
      ['patch', '/v1/agency/invitation-drafts/:draftId'],
      ['delete', '/v1/agency/invitation-drafts/:draftId'],
    ].map(([method, path]) => ({
      method,
      path,
      condition: 'agency.access.manage and an active agency_admin role are required; a draft never creates a membership or contacts an email/identity provider',
      baselineAccess: 'agency_admin only',
      apiTests: ['agency invitation drafts support Admin CRUD without external delivery and stay tenant scoped'],
    })),
    {"method":"get","path":"/v1/tasks/agency-creation-intent","condition":"current actor and agency nonce; current Tasks read scope; only parentless Task proofs; unknown never confirms no historical commit","baselineAccess":"tasks.read without claims.read or clients.read","apiTests":["Agency Task creation outcomes and fences use only current Tasks capabilities"]},
    {"method":"post","path":"/v1/tasks/agency-creation-intent/cancel","condition":"current actor and agency nonce; current Tasks read/write; parentless committed receipt is not cancelled; unknown future submission is durably fenced","baselineAccess":"tasks.read AND tasks.write without claims.read or clients.read","apiTests":["Agency Task creation outcomes and fences use only current Tasks capabilities"]},
  ].sort((left, right) => `${left.method} ${left.path}`.localeCompare(`${right.method} ${right.path}`)), 'document each route-level conditional guard and the least-privileged baseline request variant');
  assert.equal(multiCapabilityRoutes.length, 195, 'review all multi-guard routes when the direct guard inventory changes');

  const roleNames = ['agency_admin', 'adjuster', 'assistant', 'accounting'];
  const matrix = Object.fromEntries(roleNames.map((role) => [
    role,
    manifest.routes
      .filter((route) => {
        const key = `${route.method} ${route.path}`;
        const capabilities = DEFAULT_ROLE_CAPABILITIES[role];
        if (key === 'get /v1/clients/:clientId/policyholders') return capabilities.includes('clients.read') && capabilities.includes('claims.write');
        if (key === 'post /v1/support-tickets') return capabilities.includes('support.tickets.write');
        if (key === 'get /v1/agency/custom-fields') return capabilities.includes('clients.read') || capabilities.includes('claims.read');
        if (key === 'get /v1/agency/custom-fields/:fieldId') return capabilities.includes('clients.read') || capabilities.includes('claims.read');
        if (key === 'patch /v1/support-tickets/:ticketId') return capabilities.includes('support.tickets.read') && capabilities.includes('support.tickets.write');
        if (key === 'post /v1/claims') return capabilities.includes('claims.write');
        if (key.startsWith('get /v1/portal-delivery/key-') || key.startsWith('post /v1/portal-delivery/key-registrations') || key.startsWith('get /v1/portal-delivery/provider-credentials') || key.startsWith('post /v1/portal-delivery/provider-credentials')) return role === 'agency_admin';
        return route.capabilities.every((capability) => capabilities.includes(capability));
      })
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`)
      .sort(),
  ]));

  assert.deepEqual(Object.fromEntries(Object.entries(matrix).map(([role, routes]) => [role, routes.length])), {
    agency_admin: 526,
    adjuster: 250,
    assistant: 235,
    accounting: 45,
  }, 'review default route access whenever a route or baseline capability changes');
  assert.deepEqual(matrix.accounting, [
    'GET /v1/policies/:policyId/carrier-link',
    'GET /v1/carriers',
    'GET /v1/carriers/:carrierId',
    'GET /v1/carrier-write-intent',
    'PATCH /v1/shared-client-views/:viewId',
    'DELETE /v1/shared-client-views/:viewId',
    'POST /v1/shared-client-views/:viewId/grants',
    'GET /v1/shared-client-views/:viewId/grants/creation-intent',
    'POST /v1/shared-client-views/:viewId/grants/creation-intent/cancel',
    'DELETE /v1/shared-client-views/:viewId/grants/:grantId',
    'DELETE /v1/client-views/:viewId',
    'DELETE /v1/finance/source-rows/:sourceRowId/annotation',
    'GET /v1/agency',
    'GET /v1/agency/custom-fields',
    'GET /v1/agency/custom-fields/:fieldId',
    'GET /v1/agency/theme.css',
    'GET /v1/client-views',
    'GET /v1/client-views/:viewId',
    'GET /v1/client-views/creation-intent',
    'GET /v1/clients',
    'GET /v1/clients/:clientId',
    'GET /v1/clients/:clientId/update-intent',
    'GET /v1/clients/:clientId/custom-fields',
    'GET /v1/clients/:clientId/mortgages',
    'GET /v1/finance/claim-options',
    'GET /v1/finance/source-rows',
    'GET /v1/finance/source-rows/:sourceRowId/annotation-write-intents/:kind',
    'POST /v1/finance/source-rows/:sourceRowId/annotation-write-intents/:kind/cancel',
    'GET /v1/policies',
    'GET /v1/policies/:policyId',
    'GET /v1/properties',
    'GET /v1/properties/:propertyId',
    'GET /v1/properties/:propertyId/mortgages',
    'GET /v1/properties/:propertyId/mortgages/:mortgageId',
    'GET /v1/shared-client-views',
    'GET /v1/shared-client-views/:viewId',
    'GET /v1/shared-client-views/:viewId/grants',
    'GET /v1/shared-client-views/creation-intent',
    'GET /v1/shared-client-views/recipients',
    'PATCH /v1/client-views/:viewId',
    'POST /v1/shared-client-views',
    'POST /v1/shared-client-views/creation-intent/cancel',
    'POST /v1/client-views',
    'POST /v1/client-views/creation-intent/cancel',
    'PUT /v1/finance/source-rows/:sourceRowId/annotation',
  ].sort(), 'Accounting retains client/property reads, own personal Client preferences, and local Finance mirror annotations');
  assert.deepEqual(matrix.agency_admin.filter((route) => route.includes('/finance/')), [
    'DELETE /v1/finance/source-rows/:sourceRowId/annotation',
    'GET /v1/finance/claim-options',
    'GET /v1/finance/source-rows',
    'GET /v1/finance/source-rows/:sourceRowId/annotation-write-intents/:kind',
    'POST /v1/finance/source-rows/:sourceRowId/annotation-write-intents/:kind/cancel',
    'PUT /v1/finance/source-rows/:sourceRowId/annotation',
  ]);
  assert.equal(matrix.adjuster.some((route) => route.includes('/finance/')), false);
  assert.equal(matrix.assistant.some((route) => route.includes('/finance/')), false);

  // Conditional Client recovery evidence is a focused API file, executed by the same isolated runner.
  const [source, apiTestSource] = await Promise.all([readFile(appPath, 'utf8'), Promise.all([readFile(apiTestPath, 'utf8'),readFile(new URL('./claimwizard-export-end-worker.test.js',import.meta.url),'utf8'),readFile(new URL('./claim-document-content-upload-intent-http.test.js',import.meta.url),'utf8'),readFile(new URL('./mitigation-request-write-intent-http.test.js',import.meta.url),'utf8'),readFile(new URL('./mitigation-partner-write-intent-http.test.js',import.meta.url),'utf8'),readFile(new URL('./mitigation-share-write-intent-http.test.js',import.meta.url),'utf8'),readFile(new URL('./mitigation-share-admission-http.test.js',import.meta.url),'utf8'),readFile(new URL('./staff-mitigation-directory-http.test.js',import.meta.url),'utf8'),readFile(new URL('./policy-apply-carrier-selection-http.test.js',import.meta.url),'utf8'),readFile(new URL('./policy-carrier-binding-http.test.js',import.meta.url),'utf8'),readFile(new URL('./carrier-catalog-http.test.js',import.meta.url),'utf8'),readFile(new URL('./document-family-review-http.test.js',import.meta.url),'utf8'),readFile(new URL('./document-family-consent-http.test.js',import.meta.url),'utf8'),readFile(new URL('./document-family-discovery.test.js',import.meta.url),'utf8'),readFile(new URL('./document-family-job-status.test.js',import.meta.url),'utf8'), readFile(new URL('./document-version-content-http.test.js', import.meta.url),'utf8'), readFile(new URL('./document-version-intent-http.test.js', import.meta.url),'utf8'), readFile(new URL('./document-version-intake-http.test.js', import.meta.url),'utf8'), readFile(new URL('./support-update-durability-http.test.js', import.meta.url), 'utf8'), readFile(new URL('./agency-task-creation-recovery-http.test.js', import.meta.url), 'utf8'), readFile(new URL('./task-write-intent-http.test.js', import.meta.url), 'utf8'), readFile(new URL('./policy-draft-write-intent-http.test.js', import.meta.url), 'utf8'), readFile(new URL('./client-creation-durable-recovery.test.js', import.meta.url), 'utf8'), readFile(new URL('./policy-source-upload-intent-http.test.js', import.meta.url), 'utf8'), readFile(new URL('./policy-extraction-create-intent-http.test.js', import.meta.url), 'utf8'), readFile(new URL('./staff-shared-view-read-api.test.js', import.meta.url), 'utf8'), readFile(new URL('./staff-shared-view-publish-api.test.js', import.meta.url), 'utf8'), readFile(new URL('./staff-shared-view-mutations-api.test.js', import.meta.url), 'utf8'),readFile(new URL('./staff-client-asset-history-http.test.js',import.meta.url),'utf8')]).then(parts => parts.join('\n'))]);
  const routes = apiRoutes(source);
  const customFields = routes.find(({ method, path }) => method === 'get' && path === '/v1/agency/custom-fields');
  assert.match(customFields?.block ?? '', /request\.query\.entityType==='client'&&!requirePermission\(request,reply,'clients\.read'\)/);
  assert.match(customFields?.block ?? '', /request\.query\.entityType==='claim'&&!requirePermission\(request,reply,'claims\.read'\)/);
  assert.match(customFields?.block ?? '', /status==='archived'&&!requirePermission\(request,reply,'agency\.access\.manage'\)/);
  const customFieldDetail = routes.find(({ method, path }) => method === 'get' && path === '/v1/agency/custom-fields/:fieldId');
  assert.match(customFieldDetail?.block ?? '', /request\.query\.entityType==='client'&&!requirePermission\(request,reply,'clients\.read'\)/);
  assert.match(customFieldDetail?.block ?? '', /request\.query\.entityType==='claim'&&!requirePermission\(request,reply,'claims\.read'\)/);
  assert.match(customFieldDetail?.block ?? '', /status==='archived'&&!requirePermission\(request,reply,'agency\.access\.manage'\)/);
  assert.match(customFieldDetail?.block ?? '', /if\(!projected\)throw fail\(404,'Custom field not found\.'/);
  const claimCreate = routes.find(({ method, path }) => method === 'post' && path === '/v1/claims');
  assert.match(claimCreate?.block ?? '', /if\(request\.body\.assigneeMembershipId&&!requirePermission\(request,reply,'claims\.assign'\)\)return/);
  const supportTicketUpdate = routes.find(({ method, path }) => method === 'patch' && path === '/v1/support-tickets/:ticketId');
  assert.match(supportTicketUpdate?.block ?? '', /Object\.hasOwn\(fields,'ownerMembershipId'\)&&!requirePermission\(request,reply,'support\.tickets\.assign'\)/);
  for (const route of conditionalRoutes) for (const testName of route.apiTests) {
    assert.ok(apiTestSource.includes(`test('${testName}'`), `${route.method.toUpperCase()} ${route.path} references a missing API test: ${testName}`);
  }
});

test('conditional action capabilities are inventoried beside their route guards', async () => {
  const [source, rawManifest, apiTestSource] = await Promise.all([
    readFile(appPath, 'utf8'),
    readFile(routeCapabilityManifestPath, 'utf8'),
    readFile(apiTestPath, 'utf8'),
  ]);
  const manifest = JSON.parse(rawManifest);
  const routes = apiRoutes(source);
  const actionGuards = manifest.actionGuards ?? [];
  assert.deepEqual(actionGuards.map(({ method, path, capability }) => `${method} ${path} ${capability}`).sort(), [
    'delete /v1/calendar/events/:eventId portal_requests.write',
    'patch /v1/approvals/:approvalId approvals.decide',
    'patch /v1/calendar/events/:eventId portal_requests.write',
    'post /v1/claims/:claimId/transitions claims.reopen',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply claims.write',
  ]);

  const directCapabilities = new Set(manifest.routes.flatMap(({ capabilities }) => capabilities));
  const configuredCapabilities = new Set([...Object.values(DEFAULT_ROLE_CAPABILITIES).flat(), ...CONFIGURABLE_ROLE_CAPABILITIES]);
  const inventoriedCapabilities = new Set([...directCapabilities, ...actionGuards.map(({ capability }) => capability)]);
  assert.deepEqual([...configuredCapabilities].filter((capability) => !inventoriedCapabilities.has(capability)).sort(), [],
    'every agency role capability must map to a route guard or a conditional action guard');
  assert.deepEqual([...inventoriedCapabilities].filter((capability) => !configuredCapabilities.has(capability)).sort(), [],
    'the route matrix cannot invent capabilities outside the canonical agency capability catalog');

  for (const { method, path, capability } of actionGuards) {
    assert.ok(routes.some((route) => route.method === method && route.path === path), `${method.toUpperCase()} ${path} must be registered`);
    assert.ok(configuredCapabilities.has(capability), `${capability} must be a canonical role capability`);
  }
  for (const guard of actionGuards) {
    assert.ok(Array.isArray(guard.apiTests) && guard.apiTests.length > 0, `${guard.method.toUpperCase()} ${guard.path} must link to API behavior evidence`);
    for (const testName of guard.apiTests) {
      assert.ok(apiTestSource.includes(`test('${testName}'`), `${guard.method.toUpperCase()} ${guard.path} references a missing API test: ${testName}`);
    }
  }

  const transition = routes.find(({ method, path }) => method === 'post' && path === '/v1/claims/:claimId/transitions');
  assert.match(transition?.block ?? '', /const reopening=current\.status==='closed'&&transition\.to!=='closed'/);
  assert.match(transition?.block ?? '', /includes\('claims\.reopen'\)\)throw fail\(403/,
    'reopening a closed claim is blocked without claims.reopen');

  const linkedAppointmentGuard = /const publishLocalAppointmentCancellation=async\(db,request,portalRequest\)=>\{[\s\S]*?lockCurrentAgencyCapability\(db,request\.actor,'portal_requests\.write'\)\)throw fail\(403/;
  assert.match(source, linkedAppointmentGuard, 'linked appointment cancellation requires portal_requests.write');
  for (const method of ['patch', 'delete']) {
    const route = routes.find((item) => item.method === method && item.path === '/v1/calendar/events/:eventId');
    assert.match(route?.block ?? '', /publishLocalAppointmentCancellation\(db,request,linkedRequest\)/,
      `${method.toUpperCase()} linked appointment cancellation must call the guarded local transition`);
  }

  const extractionApply = routes.find(({ method, path }) => method === 'post' && path === '/v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply');
  assert.match(extractionApply?.block ?? '', /if\(\(updates\.claim\|\|createClaim\)&&!await lockCurrentAgencyCapability\(db,request\.actor,'claims\.write'\)\)throw fail\(403/,
    'applying extracted claim fields locks and revalidates claims.write when it creates or changes a claim');
  assert.match(source, /operation==='policy\.extraction\.apply'&&response\?\.applied\?\.claim\?\.id\)requiredCapabilities\.push\('claims\.write'\)/,
    'a claim-bearing extraction replay requires the current claims.write capability');

  const approvalUpdate = routes.find(({ method, path }) => method === 'patch' && path === '/v1/approvals/:approvalId');
  assert.match(approvalUpdate?.block ?? '', /current\.status==='pending'&&current\.actionType==='ai_proposal'.*request\.actor\.role==='agency_admin'.*request\.actor\.id!==current\.createdBy.*includes\('approvals\.decide'\)/,
    'editing a pending AI proposal is reserved for a different agency administrator with approvals.decide');
  assert.match(approvalUpdate?.block ?? '', /request\.actor\.role==='agency_admin'&&request\.actor\.id!==current\.createdBy&&!\(request\.actor\.capabilities\?\?\[\]\)\.includes\('approvals\.decide'\)\)throw fail\(403/,
    'the pending AI proposal edit path must reject an administrator without approvals.decide');
});

test('selected configurable capability gaps link to runtime API coverage', async () => {
  const [rawManifest, apiTestSource] = await Promise.all([
    readFile(routeCapabilityManifestPath, 'utf8'),
    readFile(apiTestPath, 'utf8'),
  ]);
  const manifest = JSON.parse(rawManifest);
  const directCapabilities = new Set(manifest.routes.flatMap(({ capabilities }) => capabilities));
  const actionCapabilities = new Set((manifest.actionGuards ?? []).map(({ capability }) => capability));
  const evidence = manifest.capabilityEvidence ?? [];
  assert.ok(evidence.length > 0, 'track targeted API capability gaps as they are closed');
  for (const entry of evidence) {
    assert.ok(CONFIGURABLE_ROLE_CAPABILITIES.includes(entry.capability), `${entry.capability} must be agency configurable`);
    assert.ok(directCapabilities.has(entry.capability) || actionCapabilities.has(entry.capability), `${entry.capability} must protect a business route or conditional action`);
    assert.ok(Array.isArray(entry.apiTests) && entry.apiTests.length > 0, `${entry.capability} must link API behavior tests`);
    for (const testName of entry.apiTests) {
      const marker = `test('${testName}'`;
      const start = apiTestSource.indexOf(marker);
      assert.ok(start >= 0, `${entry.capability} references a missing API test: ${testName}`);
      const nextTest = apiTestSource.indexOf("\ntest('", start + marker.length);
      const testBody = apiTestSource.slice(start, nextTest < 0 ? apiTestSource.length : nextTest);
      assert.ok(testBody.includes(entry.capability), `${entry.capability} is not referenced by its linked test body: ${testName}`);
    }
  }
});

test('dynamic override evidence maps real role mutations to role-capability cells', async () => {
  const [rawManifest, apiTestSource, source] = await Promise.all([
    readFile(routeCapabilityManifestPath, 'utf8'),
    readFile(apiTestPath, 'utf8'),
    readFile(appPath, 'utf8'),
  ]);
  const manifest = JSON.parse(rawManifest);
  const evidence = manifest.dynamicOverrideEvidence ?? [];
  const configurableRoles = [...(manifest.configurableRoles ?? [])].sort();
  const routes = apiRoutes(source);
  const updateRoute = routes.find(({ method, path }) => method === 'patch' && path === '/v1/agency/role-capabilities/:role');
  assert.deepEqual(configurableRoles, ['accounting', 'adjuster', 'assistant']);
  assert.match(updateRoute?.block ?? '', /params:object\(\{role:\{type:'string',enum:\['adjuster','assistant','accounting'\]\}\}/,
    'the dynamic matrix must include only roles accepted by the role-capability update API');
  assert.ok(evidence.length > 0, 'keep an explicit inventory of executed role capability overrides');
  const seen = new Set();
  for (const entry of evidence) {
    assert.ok(CONFIGURABLE_ROLE_CAPABILITIES.includes(entry.capability), `${entry.capability} must be agency configurable`);
    assert.ok(Object.hasOwn(DEFAULT_ROLE_CAPABILITIES, entry.role), `${entry.role} must be a known default agency role`);
    assert.ok(configurableRoles.includes(entry.role), `${entry.role} cannot have dynamic override evidence unless the API allows changing its capabilities`);
    assert.ok(['grant', 'revoke'].includes(entry.mode), `${entry.capability}/${entry.role} must declare grant or revoke`);
    const baselineHasCapability = DEFAULT_ROLE_CAPABILITIES[entry.role].includes(entry.capability);
    assert.equal(entry.mode === 'revoke', baselineHasCapability, `${entry.capability}/${entry.role} mode must match the default role policy`);
    const cell = `${entry.role} ${entry.capability}`;
    assert.ok(!seen.has(cell), `combine tests into one evidence entry for ${cell}`);
    seen.add(cell);
    assert.ok(Array.isArray(entry.apiTests) && entry.apiTests.length > 0, `${cell} must link a dynamic API test`);
    for (const testName of entry.apiTests) {
      const marker = `test('${testName}'`;
      const start = apiTestSource.indexOf(marker);
      assert.ok(start >= 0, `${cell} references a missing API test: ${testName}`);
      const nextTest = apiTestSource.indexOf("\ntest('", start + marker.length);
      const testBody = apiTestSource.slice(start, nextTest < 0 ? apiTestSource.length : nextTest);
      assert.ok(testBody.includes(entry.capability), `${cell} test body does not name the capability: ${testName}`);
      assert.ok(testBody.includes(`/role-capabilities/${entry.role}`) || testBody.includes(`role='${entry.role}'`), `${cell} test body does not mutate the declared role policy: ${testName}`);
      assert.ok(/PATCH|UPDATE agency_role_capabilities/.test(testBody), `${cell} test body does not change role capabilities: ${testName}`);
    }
  }
});

test('every registered API route has exactly one matching OpenAPI operation', async () => {
  const [source, contract] = await Promise.all([readFile(appPath, 'utf8'), readFile(openApiPath, 'utf8')]);
  const registered = apiRoutes(source).map(({ method, path }) => `${method} ${path.startsWith('/v1/') ? path.slice(3) : path}`.replace(/:([^/]+)/g, '{$1}')).sort();
  const documented = Object.entries(parseYaml(contract).paths).flatMap(([path, item]) =>
    Object.keys(item).filter((method) => ['get', 'post', 'put', 'patch', 'delete'].includes(method)).map((method) => `${method} ${path}`)).sort();
  assert.deepEqual(registered, documented, 'route additions/removals must update the API contract in the same change');
});

test('claim-scoped JIT cannot enter background export queues or mutate export jobs', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const membershiplessAdmission = source.match(/if\(resolved\.membershipMissing\)\{([\s\S]*?)\}else\{/)?.[1] ?? '';
  const memberSupportAdmission = source.match(/const exactClaimSupportRoute=[\s\S]*?;\s*const exactClaimExport=[\s\S]*?;/)?.[0] ?? '';
  assert.match(membershiplessAdmission, /isMembershiplessSupportReadRoute\(request\.method,pathname,request\.query\?\.claimId\)/);
  assert.doesNotMatch(membershiplessAdmission, /\/v1\/exports/,
    'a platform operator without agency membership cannot reach any export list, artifact, or job route');
  assert.doesNotMatch(memberSupportAdmission, /\/v1\/exports\/claims\/jobs/,
    'an operator with membership receives no implicit support context on background job endpoints');

  const createJob = routes.find(({ method, path }) => method === 'post' && path === '/v1/exports/claims/jobs');
  const cancelJob = routes.find(({ method, path }) => method === 'post' && path === '/v1/exports/claims/jobs/:jobId/cancel');
  assert.match(createJob?.block ?? '', /!request\.actor\.membershipId/,
    'background exports require an agency membership because workers consume agency-scoped claim sets');
  assert.match(cancelJob?.block ?? '', /requirePermission\(request,reply,'claims\.read'\)/,
    'job cancellation remains an agency capability-protected mutation');
  assert.doesNotMatch(cancelJob?.block ?? '', /canReadClaimInScope|platformSupportSessionHash/,
    'claim.read JIT never authorizes mutation of a background export job');
});

test('every successful API response documents its payload schema', async () => {
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  for (const [path, item] of Object.entries(contract.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
      for (const [status, response] of Object.entries(operation.responses ?? {})) {
        if (!/^2/.test(status) || ['204', '205'].includes(status)) continue;
        assert.ok(response.content && Object.keys(response.content).length > 0, `${method.toUpperCase()} ${path} ${status} needs a response payload`);
        for (const [mediaType, media] of Object.entries(response.content)) {
          assert.ok(media.schema, `${method.toUpperCase()} ${path} ${status} ${mediaType} needs a schema`);
        }
      }
    }
  }
});

test('every application error response documents the shared problem format', async () => {
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  const components = contract.components;
  const problemSchema = components.schemas.Problem;
  assert.deepEqual([...problemSchema.required].sort(), ['status', 'title', 'traceId', 'type']);
  for (const [path, item] of Object.entries(contract.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
      assert.equal(operation.responses?.default?.$ref, '#/components/responses/DefaultProblem',
        `${method.toUpperCase()} ${path} must define the shared fallback response for otherwise unlisted statuses`);
      for (const [status, documentedResponse] of Object.entries(operation.responses ?? {})) {
        if (!/^4\d\d$|^5\d\d$/.test(status)) continue;
        let response = documentedResponse;
        if (response.$ref) {
          const prefix = '#/components/responses/';
          assert.ok(response.$ref.startsWith(prefix), `${method.toUpperCase()} ${path} ${status} uses a local reusable response`);
          response = components.responses[response.$ref.slice(prefix.length)];
          assert.ok(response, `${method.toUpperCase()} ${path} ${status} resolves its response component`);
        }
        if (path === '/healthz' && status === '503') {
          assert.ok(response.content?.['application/json']?.schema,
            'health readiness uses its documented non-problem 503 payload');
          continue;
        }
        const media = response.content?.['application/problem+json'];
        assert.ok(media, `${method.toUpperCase()} ${path} ${status} documents application/problem+json`);
        assert.equal(media.schema?.$ref, '#/components/schemas/Problem',
          `${method.toUpperCase()} ${path} ${status} uses the shared Problem schema`);
      }
    }
  }
  assert.equal(components.responses.DefaultProblem.content['application/problem+json'].schema.$ref, '#/components/schemas/Problem');
});

test('every documented JSON success response has a matching Fastify runtime response schema', async () => {
  const [source, rawContract] = await Promise.all([readFile(appPath, 'utf8'), readFile(openApiPath, 'utf8')]);
  const contract = parseYaml(rawContract);
  const missing = [];
  for (const route of apiRoutes(source)) {
    const method = route.method.toLowerCase();
    const path = (route.path.startsWith('/v1/') ? route.path.slice(3) : route.path).replace(/:([^/]+)/g, '{$1}');
    const operation = contract.paths[path]?.[method];
    assert.ok(operation, `${method.toUpperCase()} ${path} must have an OpenAPI operation`);
    const header = route.block.split(/,\s*async\s*(?:\(\s*request\b|request\s*=>)/, 1)[0];
    for (const [status, response] of Object.entries(operation.responses ?? {})) {
      if (!/^2/.test(status) || ['204', '205'].includes(status) || !response.content?.['application/json']) continue;
      if (!new RegExp(`response\\s*:\\s*\\{[\\s\\S]*?\\b${status}\\s*:`).test(header)) {
        missing.push(`${method.toUpperCase()} ${path} ${status}`);
      }
    }
  }
  assert.deepEqual(missing, [
  ], 'no new JSON success response can ship without a runtime schema; this array records the reviewed remaining backlog');
});

test('successful API response objects are closed or declare a typed map', async () => {
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  const violations = [];
  const inspect = (schema, path, refStack = []) => {
    if (!schema || typeof schema !== 'object') return;
    if (typeof schema.$ref === 'string' && schema.$ref.startsWith('#/components/schemas/')) {
      if (refStack.includes(schema.$ref)) return;
      const target = schema.$ref.slice('#/components/schemas/'.length).split('/').reduce((value, key) => value?.[key], contract.components.schemas);
      if (!target) { violations.push(`${path}: unresolved ${schema.$ref}`); return; }
      inspect(target, `${path} (${schema.$ref})`, [...refStack, schema.$ref]);
      return;
    }
    if (schema.type === 'object' && (schema.additionalProperties === undefined || schema.additionalProperties === true)) {
      violations.push(`${path}: object has no closed shape or typed map`);
    }
    for (const [key, value] of Object.entries(schema)) inspect(value, `${path}/${key}`, refStack);
  };
  for (const [path, pathItem] of Object.entries(contract.paths)) {
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
      for (const [status, response] of Object.entries(operation.responses ?? {})) {
        if (!/^2/.test(status) || ['204', '205'].includes(status)) continue;
        for (const [mediaType, media] of Object.entries(response.content ?? {})) {
          inspect(media.schema, `${method.toUpperCase()} ${path} ${status} ${mediaType}`);
        }
      }
    }
  }
  assert.deepEqual(violations, [], 'response objects must reject undeclared fields; dictionaries must validate each value');
});

test('security-sensitive SQL functions use explicit output column allowlists', async () => {
  const source = await readFile(appPath, 'utf8');
  const sensitiveFunctions = [
    'app_provision_first_agency_with_profile',
    'app_complete_policyholder_portal_stepup',
    'app_cancel_policy_extraction_job',
  ];
  for (const functionName of sensitiveFunctions) {
    assert.doesNotMatch(source, new RegExp(`SELECT\\s+\\*\\s+FROM\\s+${functionName}\\b`, 'i'), `${functionName} must not expose a wildcard SQL result`);
  }
  assert.match(source, /SELECT agency_id,display_name,membership_id,role,created FROM app_provision_first_agency_with_profile/);
  assert.match(source, /SELECT agency_id,policyholder_id,accepted,terminal,identity_id FROM app_complete_policyholder_portal_stepup/);
  assert.match(source, /SELECT id,agency_id,client_id,document_id,status,attempts,available_at,draft_id,source_provider,source_model,source_engine_version,failure_code,created_at,updated_at FROM app_cancel_policy_extraction_job/);
});

test('API handlers do not use wildcard SQL projections', async () => {
  const source = await readFile(appPath, 'utf8');
  assert.doesNotMatch(source, /\bSELECT\s+\*\s+FROM\b/i,
    'API queries must enumerate response columns so new database fields do not silently become API output');
});

test('import preview and proposal lifecycle document response shapes and concurrency headers', async () => {
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  const operations = [
    ['/import-center/preview', 'post', '200', 'ImportPreview'],
    ['/import-center/batches', 'post', '201', 'ImportBatch'],
    ['/import-center/batches/{batchId}', 'get', '200', 'ImportBatch'],
    ['/import-center/batches/{batchId}/reverse', 'post', '200', 'ImportBatch'],
    ['/import-center/batches/{batchId}/submit', 'post', '200', 'ImportBatch'],
    ['/import-center/batches/{batchId}/cancel', 'post', '200', 'ImportBatch'],
    ['/import-center/batches/{batchId}/decision', 'post', '200', 'ImportBatch'],
  ];
  for (const [path, method, status, schema] of operations) {
    const response = contract.paths[path]?.[method]?.responses?.[status];
    assert.ok(response, `${method.toUpperCase()} ${path} must document HTTP ${status}`);
    assert.equal(response.content?.['application/json']?.schema?.$ref, `#/components/schemas/${schema}`,
      `${method.toUpperCase()} ${path} must reference its response contract`);
  }
  for (const path of ['/import-center/batches/{batchId}/reverse', '/import-center/batches/{batchId}/submit', '/import-center/batches/{batchId}/cancel', '/import-center/batches/{batchId}/decision']) {
    const parameters = contract.paths[path].post.parameters;
    assert.ok(parameters.some(({ name, in: location, required }) => name === 'If-Match' && location === 'header' && required), `${path} requires optimistic versioning`);
    assert.ok(parameters.some(({ name, in: location, required }) => name === 'Idempotency-Key' && location === 'header' && required), `${path} requires retry-safe writes`);
    assert.ok(contract.paths[path].post.responses['200'].headers?.ETag, `${path} returns the next version`);
  }
});

test('every API route has a reviewed auth category and business routes require a capability', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  assert.equal(routes.length, 573, 'review the expected route count when adding or removing API routes');

  const publicRoutes = routes.filter(({ path }) => ['/healthz','/livez'].includes(path) || path.startsWith('/v1/auth/'));
  const portalRoutes = routes.filter(({ path }) => path.startsWith('/v1/portal/'));
  const mitigationRoutes = routes.filter(({ path }) => path.startsWith('/v1/mitigation/'));
  const selfCapabilities = routes.filter(({ path }) => path === '/v1/agency/my-capabilities');
  const platformRoutes = routes.filter(({ path }) => path.startsWith('/v1/platform/'));
  const businessRoutes = routes.filter(({ path }) => path.startsWith('/v1/')
    && !path.startsWith('/v1/auth/')
    && !path.startsWith('/v1/portal/')
    && !path.startsWith('/v1/mitigation/')
    && !path.startsWith('/v1/platform/')
    && path !== '/v1/agency/my-capabilities');

  assert.equal(publicRoutes.length, 17, 'liveness, readiness, and auth routes are explicit public/auth flows');
  const logoRoute=publicRoutes.find(({path})=>path==='/v1/auth/portal/branding/logo');assert.ok(logoRoute);assert.match(logoRoute.block,/runtime!=='production'/);assert.match(logoRoute.block,/agencyId:tenantAgencyId/);assert.match(logoRoute.block,/app_read_public_agency_logo\(\)/);assert.match(logoRoute.block,/readVerifiedAgencyLogoContent/);assert.match(logoRoute.block,/expected!==null/);
  const brandingRoute=publicRoutes.find(({path})=>path==='/v1/auth/portal/branding');assert.ok(brandingRoute);assert.match(brandingRoute.block,/runtime!=='production'/);assert.match(brandingRoute.block,/agencyId:tenantAgencyId/);assert.match(brandingRoute.block,/display_name AS/);assert.doesNotMatch(brandingRoute.block,/SELECT \*|contact_email|legal_name|policyholders|clients/);
  assert.equal(portalRoutes.length, 8, 'portal routes use policyholder identity and linked-claim scope');
  assert.equal(mitigationRoutes.length, 9, 'Mitigation routes use partner identity and explicit share scope');
  assert.equal(selfCapabilities.length, 1, 'the actor may read only their own effective capabilities');
  assert.equal(platformRoutes.length, 12, 'global platform identity, two-person key registration, operator management, and support requests have dedicated, separately guarded routes');
  const platformSessionRoute=platformRoutes.find(({method,path})=>method==='get'&&path==='/v1/platform/session');
  assert.match(platformSessionRoute?.block||'', /request\.platformActor/);
  const contactKeyRoutes=platformRoutes.filter(({path})=>path.startsWith('/v1/platform/contact-challenge-key-requests'));
  assert.equal(contactKeyRoutes.length,4,'contact key request, read, review, and cancellation have dedicated routes');
  for(const route of contactKeyRoutes)assert.match(route.block,/requireContactKeyManagement\(request,reply\)/,`${route.method} ${route.path} requires the dedicated contact-key capability`);
  const operatorManagementRoutes=platformRoutes.filter(({path})=>path==='/v1/platform/operators'||path==='/v1/platform/operators/:principalId');
  assert.equal(operatorManagementRoutes.length,3);
  for(const route of operatorManagementRoutes)assert.match(route.block,/requirePlatformOperatorManagement\(request,reply\)/,`${route.method} ${route.path} requires platform.operators.manage`);
  assert.match(operatorManagementRoutes.find(({method})=>method==='get')?.block||'',/app_list_platform_operators/);
  assert.match(operatorManagementRoutes.find(({method})=>method==='post')?.block||'',/app_create_platform_operator/);
  assert.match(operatorManagementRoutes.find(({method})=>method==='patch')?.block||'',/app_update_platform_operator/);
  const supportGrantRoutes=platformRoutes.filter(({path})=>path.startsWith('/v1/platform/support-grants'));
  assert.deepEqual(supportGrantRoutes.map(({method,path})=>`${method} ${path}`).sort(),[
    'get /v1/platform/support-grants','patch /v1/platform/support-grants/:grantId/activate',
    'patch /v1/platform/support-grants/:grantId/revoke','post /v1/platform/support-grants',
  ]);
  for(const route of supportGrantRoutes)assert.match(route.block,/platform\.support_access\.request/,`${route.method} ${route.path} requires the explicit support-access operator capability`);
  assert.match(supportGrantRoutes.find(({method})=>method==='post')?.block||'',/app_request_support_access/);
  assert.match(supportGrantRoutes.find(({method})=>method==='get')?.block||'',/app_list_my_support_access/);
  assert.match(supportGrantRoutes.find(({path})=>path.endsWith('/activate'))?.block||'',/app_activate_support_access/);
  assert.match(supportGrantRoutes.find(({path})=>path.endsWith('/revoke'))?.block||'',/app_revoke_support_access/);
  const agencyGrantRoutes=businessRoutes.filter(({path})=>path==='/v1/agency/support-access-policy'||path.startsWith('/v1/agency/support-access-policy/history')||path==='/v1/agency/support-grants'||path.startsWith('/v1/agency/support-grants/'));
  assert.equal(agencyGrantRoutes.length,7);
  for(const route of agencyGrantRoutes){assert.ok(route.permissions.includes('agency.access.manage'),`${route.method} ${route.path} requires agency.access.manage`);assert.match(route.block,/request\.actor\.role!=='agency_admin'/,`${route.method} ${route.path} requires agency admin`)}
  assert.match(agencyGrantRoutes.find(({method,path})=>method==='patch'&&path.endsWith('support-access-policy'))?.block||'',/app_update_support_access_policy/);
  assert.match(agencyGrantRoutes.find(({path})=>path.endsWith('/review'))?.block||'',/app_review_support_access/);
  assert.match(agencyGrantRoutes.find(({path})=>path.endsWith('/revoke'))?.block||'',/app_admin_revoke_support_access/);
  const firstAgencyProvision=publicRoutes.filter(({method,path})=>method==='post'&&path==='/v1/auth/agencies');
  assert.equal(firstAgencyProvision.length,1,'first-agency provisioning is a single explicit OIDC onboarding operation');
  assert.match(firstAgencyProvision[0].block,/request\.headers\.origin!==oidcAuthService\.appOrigin/,'tenant provisioning must validate same-origin writes');
  assert.match(firstAgencyProvision[0].block,/resolveSession\(token\)/,'tenant provisioning must require an active staff session');
  assert.match(firstAgencyProvision[0].block,/app_provision_first_agency_with_profile/,'tenant and initial profile provisioning must be enforced by the database transaction boundary');
  const portalLogin=publicRoutes.find(({method,path})=>method==='post'&&path==='/v1/auth/portal/login/:agencyId');
  assert.ok(portalLogin,'policyholder portal login is a public credential verification route');
  assert.match(portalLogin.block,/rateLimit:\{max:10,timeWindow:'15 minutes'\}/,'portal credential lookup must be rate limited');
  assert.match(portalLogin.block,/request\.headers\.origin/,'portal login must reject cross-origin requests');
  assert.match(portalLogin.block,/app_create_policyholder_portal_stepup_challenge/,'portal login must create only a hashed short-lived challenge');
  assert.doesNotMatch(portalLogin.block,/app_create_policyholder_portal_session/,'portal credentials alone must not create a session');
  const portalStepUp=publicRoutes.find(({method,path})=>method==='post'&&path==='/v1/auth/portal/step-up');
  assert.ok(portalStepUp,'one-time portal code verification is an explicit public/auth route');
  assert.match(portalStepUp.block,/app_complete_policyholder_portal_stepup/,'step-up verification and session creation are one server-side transaction');
  assert.doesNotMatch(portalStepUp.block,/app_verify_policyholder_portal_stepup_challenge|app_create_policyholder_portal_session/,'the route cannot split challenge consumption from session creation');

  for (const route of businessRoutes) {
    assert.ok(route.permissions.length > 0, `${route.path} needs a route-level capability guard`);
  }
  const claimsExport=businessRoutes.find(({method,path})=>method==='post'&&path==='/v1/exports/claims');
  const claimsExportDownload=businessRoutes.find(({method,path})=>method==='get'&&path==='/v1/exports/:exportId/content');
  const claimsExportList=businessRoutes.find(({method,path})=>method==='get'&&path==='/v1/exports');
  const claimsExportRevoke=businessRoutes.find(({method,path})=>method==='delete'&&path==='/v1/exports/:exportId');
  assert.ok(claimsExport?.permissions.includes('claims.read'),'claim export creation must require current claim read scope');
  assert.ok(claimsExportDownload?.permissions.includes('claims.read'),'claim export download must require current claim read scope');
  assert.ok(claimsExportList?.permissions.includes('claims.read'),'claim export management must require current claim read scope');
  assert.ok(claimsExportRevoke?.permissions.includes('claims.read'),'claim export revocation must require current claim read scope');
  assert.match(claimsExportList?.block||'',/created_by=\$2/,'export list must be scoped to its creator');
  assert.match(claimsExportList?.block||'',/FOR SHARE OF e/,'export list retains each artifact row while the current claim scope is checked');
  assert.match(claimsExportList?.block||'',/claimExportVisibleIds\(db,request\.actor,candidate\.claimIds\)/,
    'export list locks and rechecks every source claim before projecting artifact metadata');
  assert.match(source,/const claimExportVisibleIds=async\(db,actor,claimIds\)=>[\s\S]*?ORDER BY c\.id FOR SHARE OF c,cl/,
    'export metadata checks hold every source claim and client under the verified tenant');
  assert.match(claimsExportList?.block||'',/CASE WHEN e\.status='ready' AND e\.expires_at>now\(\) THEN '\/v1\/exports\/'\|\|e\.id::text\|\|'\/content' ELSE NULL END/,
    'only ready, unexpired artifacts may expose a relative content URL');
  assert.match(claimsExportList?.block||'',/CASE WHEN e\.status='ready' AND e\.expires_at<=now\(\) THEN 'expired'/,
    'the export list reports an elapsed artifact as expired');
  assert.match(claimsExportRevoke?.block||'',/created_by=\$2/,'export revocation must be scoped to its creator');
  assert.match(claimsExportDownload?.block||'',/claimExportVisibleIds/,'download rechecks every claim against current authorization');
  const exportJobRoutes=businessRoutes.filter(({path})=>path.startsWith('/v1/exports/claims/jobs'));
  assert.deepEqual(exportJobRoutes.map(({method,path})=>`${method} ${path}`).sort(),[
    'get /v1/exports/claims/jobs','get /v1/exports/claims/jobs/:jobId',
    'post /v1/exports/claims/jobs','post /v1/exports/claims/jobs/:jobId/cancel',
  ]);
  for(const route of exportJobRoutes)assert.ok(route.permissions.includes('claims.read'),`${route.method} ${route.path} requires claims.read`);
  assert.match(exportJobRoutes.find(({method,path})=>method==='get'&&path==='/v1/exports/claims/jobs')?.block||'',/created_by=\$2/,'durable export job history must be restricted to its requester');
  for(const route of exportJobRoutes.filter(({method})=>method==='get'))assert.match(route.block,/lockCurrentAgencyCapability\(db,request\.actor,'claims\.read'\)/,`${route.method} ${route.path} retains claims.read while projecting job metadata`);
  assert.match(exportJobRoutes.find(({method,path})=>method==='post'&&path.endsWith('/cancel'))?.block||'',/cancelClaimExportJob/,'job cancellation must use the domain transition guard');
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/agency/role-capabilities'
    && permissions.includes('agency.access.manage')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/agency/access-policies'
    && permissions.includes('agency.access.manage')));
  const accessPolicyHistoryRoutes=businessRoutes.filter(({path})=>path.startsWith('/v1/agency/access-policies/:role/history'));
  assert.deepEqual(accessPolicyHistoryRoutes.map(({method,path})=>`${method} ${path}`).sort(),['get /v1/agency/access-policies/:role/history','post /v1/agency/access-policies/:role/history/:version/restore']);
  for(const route of accessPolicyHistoryRoutes){assert.ok(route.permissions.includes('agency.access.manage'));assert.match(route.block,/requirePermission\(request,reply,'agency\.access\.manage'\)/,`${route.method} ${route.path} must be Admin capability guarded`)}
  const accessHistoryContract=parseYaml(await readFile(openApiPath,'utf8'));
  assert.deepEqual(accessHistoryContract.paths['/agency/access-policies/{role}/history'].get.responses['200'].content['application/json'].schema.$ref,'#/components/schemas/AgencyAccessPolicyHistoryPage');
  assert.deepEqual(accessHistoryContract.paths['/agency/access-policies/{role}/history/{version}/restore'].post.responses['200'].content['application/json'].schema.$ref,'#/components/schemas/AgencyAccessPolicyHistoryRestore');
  assert.equal(accessHistoryContract.components.schemas.AgencyAccessPolicyHistoryPage.properties.items.maxItems,100);
  assert.equal(accessHistoryContract.components.schemas.AgencyAccessPolicyHistoryRestore.additionalProperties,false);
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/agency/members'
    && permissions.includes('agency.access.manage')));
  assert.ok(businessRoutes.some(({ path, method, permissions }) => method === 'get' && path === '/v1/agency/automation-preview-runs'
    && permissions.includes('automations.manage')));
  assert.ok(businessRoutes.some(({ path, method, permissions }) => method === 'get' && path === '/v1/agency/automation-scheduled-actions'
    && permissions.includes('automations.manage')));
  assert.ok(businessRoutes.some(({ path, method, permissions }) => method === 'get' && path === '/v1/agency/automation-scheduled-actions/:actionId/events'
    && permissions.includes('automations.manage')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/agency/claim-assignees'
    && permissions.includes('claims.assign')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/reports/assignees'
    && permissions.includes('claims.read')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/agency/members/:membershipId'
    && permissions.includes('agency.access.manage')));
  const emailAttachmentPolicyRoutes=businessRoutes.filter(({path})=>['/v1/agency/email-attachment-policy','/v1/agency/email-attachment-policy/evaluate-demo','/v1/agency/email-attachment-policy/history','/v1/agency/email-attachment-policy/history/:version/restore'].includes(path));
  assert.deepEqual(emailAttachmentPolicyRoutes.map(({method,path})=>`${method} ${path}`).sort(),['get /v1/agency/email-attachment-policy','get /v1/agency/email-attachment-policy/history','patch /v1/agency/email-attachment-policy','post /v1/agency/email-attachment-policy/evaluate-demo','post /v1/agency/email-attachment-policy/history/:version/restore']);
  for(const route of emailAttachmentPolicyRoutes){assert.ok(route.permissions.includes('agency.access.manage'));assert.match(route.block,/request\.actor\.role!=='agency_admin'/,`${route.method} ${route.path} must be restricted to agency admins`)}
  const attachmentMetadataEvaluation=emailAttachmentPolicyRoutes.find(({method,path})=>method==='post'&&path.endsWith('/evaluate-demo'));
  assert.match(attachmentMetadataEvaluation.block,/runtime!=='local-development'/,'synthetic attachment evaluation must remain local-development-only');
  const welcomeTemplateRoutes=businessRoutes.filter(({path})=>['/v1/agency/welcome-template','/v1/agency/welcome-template/history','/v1/agency/welcome-template/history/:version/restore'].includes(path));
  assert.deepEqual(welcomeTemplateRoutes.map(({method,path})=>`${method} ${path}`).sort(),['get /v1/agency/welcome-template','get /v1/agency/welcome-template/history','patch /v1/agency/welcome-template','post /v1/agency/welcome-template/history/:version/restore']);
  assert.ok(welcomeTemplateRoutes.find(({method})=>method==='get').permissions.includes('claims.read'));
  assert.ok(welcomeTemplateRoutes.find(({method,path})=>method==='post'&&path.endsWith('/restore')).permissions.includes('approvals.write'));
  assert.ok(welcomeTemplateRoutes.find(({method,path})=>method==='post'&&path.endsWith('/restore')).permissions.includes('claims.read'));
  assert.ok(welcomeTemplateRoutes.find(({method,path})=>method==='patch'&&path==='/v1/agency/welcome-template').permissions.includes('approvals.write'));
  assert.ok(welcomeTemplateRoutes.find(({method,path})=>method==='patch'&&path==='/v1/agency/welcome-template').permissions.includes('claims.read'));
  const aiPolicyRoutes=businessRoutes.filter(({path})=>['/v1/agency/ai-policy','/v1/agency/ai-policy/history','/v1/agency/ai-policy/history/:version/restore'].includes(path));
  assert.deepEqual(aiPolicyRoutes.map(({method,path})=>`${method} ${path}`).sort(),['get /v1/agency/ai-policy','get /v1/agency/ai-policy/history','patch /v1/agency/ai-policy','post /v1/agency/ai-policy/history/:version/restore']);
  for(const route of aiPolicyRoutes){assert.ok(route.permissions.includes('agency.access.manage'));assert.match(route.block,/request\.actor\.role!=='agency_admin'/,`${route.method} ${route.path} must be restricted to agency admins`)}
  const aiUsageRoute=businessRoutes.find(({method,path})=>method==='get'&&path==='/v1/agency/ai-usage');assert.ok(aiUsageRoute);assert.ok(aiUsageRoute.permissions.includes('agency.access.manage'));assert.match(aiUsageRoute.block,/request\.actor\.role!=='agency_admin'/);
  const aiUsageReconciliationRoutes=businessRoutes.filter(({path})=>path==='/v1/agency/ai-usage/reconciliations'||path==='/v1/agency/ai-usage/reconciliations/:reservationId');
  assert.deepEqual(aiUsageReconciliationRoutes.map(({method,path})=>`${method} ${path}`).sort(),['get /v1/agency/ai-usage/reconciliations','put /v1/agency/ai-usage/reconciliations/:reservationId']);
  for(const route of aiUsageReconciliationRoutes){assert.ok(route.permissions.includes('agency.access.manage'));assert.match(route.block,/request\.actor\.role!=='agency_admin'/,`${route.method} ${route.path} is Admin-only`)}
  const retentionDraftRoutes=businessRoutes.filter(({path})=>path.startsWith('/v1/agency/retention-policy-drafts'));
  assert.deepEqual(retentionDraftRoutes.map(({method,path})=>`${method} ${path}`).sort(),['get /v1/agency/retention-policy-drafts','get /v1/agency/retention-policy-drafts/:draftId/approval','get /v1/agency/retention-policy-drafts/:draftId/preview','patch /v1/agency/retention-policy-drafts/:draftId','post /v1/agency/retention-policy-drafts','post /v1/agency/retention-policy-drafts/:draftId/approve']);
  assert.match(source,/const retentionAdminOnly=\(request,reply,verb\)=>\{if\(request\.actor\.role==='agency_admin'&&requirePermission\(request,reply,'agency\.access\.manage'\)\)/,'retention draft handlers must enforce Admin role plus capability');
  for(const route of retentionDraftRoutes){assert.ok(route.permissions.includes('agency.access.manage'));assert.match(route.block,/retentionAdminOnly\(request,reply,/,`${route.method} ${route.path} must use the reviewed Admin guard`)}
  assert.match(source,/app_approve_document_retention_policy\([\s\S]*?not_independent/,'document blob policy approval requires a separate active agency admin');
  const emailMatchRoutes=businessRoutes.filter(({path})=>path==='/v1/email-matches'||path==='/v1/email-matches/:sourceMessageId');
  assert.deepEqual(emailMatchRoutes.map(({method,path})=>`${method} ${path}`).sort(),['get /v1/email-matches','get /v1/email-matches/:sourceMessageId','put /v1/email-matches/:sourceMessageId']);
  for(const route of emailMatchRoutes)assert.ok(route.permissions.includes('claims.read'),`${route.method} ${route.path} must enforce authorized claim visibility`);
  assert.ok(emailMatchRoutes.find(({method})=>method==='put').permissions.includes('claims.write'));
  const phoneMatchRoutes=businessRoutes.filter(({path})=>path==='/v1/phone-matches'||path==='/v1/phone-matches/:sourceActivityId');
  assert.deepEqual(phoneMatchRoutes.map(({method,path})=>`${method} ${path}`).sort(),['get /v1/phone-matches','get /v1/phone-matches/:sourceActivityId','put /v1/phone-matches/:sourceActivityId']);
  for(const route of phoneMatchRoutes)assert.ok(route.permissions.includes('claims.read'),`${route.method} ${route.path} must enforce authorized claim visibility`);
  assert.ok(phoneMatchRoutes.find(({method})=>method==='put').permissions.includes('claims.write'));
  for(const route of businessRoutes.filter(({path})=>path.startsWith('/v1/agency/automation-rules')||path.startsWith('/v1/agency/automation-scheduled-actions')))assert.ok(route.permissions.includes('automations.manage'),`${route.path} must require automation-management capability`);
  assert.ok(businessRoutes.find(({method,path})=>method==='get'&&path==='/v1/agency/automation-scheduler/metrics')?.permissions.includes('automations.manage'),'scheduler metrics require automation management capability');
  const automationApprovalDraft=businessRoutes.find(({method,path})=>method==='post'&&path==='/v1/agency/automation-rules/:ruleId/proposals');
  assert.ok(automationApprovalDraft?.permissions.includes('approvals.write'),'automation proposal materialization must require approvals.write');
  for(const route of businessRoutes.filter(({path})=>path.startsWith('/v1/agency/workflow-drafts'))){
    const required=route.method==='post'&&route.path.endsWith('/:draftId/publish')?'workflows.publish':'workflows.manage';
    assert.ok(route.permissions.includes(required),`${route.path} must require ${required}`);
  }
  const workflowVersions=businessRoutes.find(({method,path})=>method==='get'&&path==='/v1/agency/workflow-versions');
  const workflowRollback=businessRoutes.find(({method,path})=>method==='post'&&path==='/v1/agency/workflow-versions/:workflowId/rollback');
  assert.ok(workflowVersions?.permissions.includes('workflows.manage'));
  assert.ok(workflowRollback?.permissions.includes('workflows.manage'));
  assert.ok(workflowRollback?.permissions.includes('workflows.publish'));
  for(const route of businessRoutes.filter(({path})=>path.startsWith('/v1/agency/document-template-drafts')))assert.ok(route.permissions.includes('documents.templates.manage'),`${route.path} must require document-template-management capability`);
  const claimTemplateArtifacts=businessRoutes.filter(({path})=>path==='/v1/claims/:claimId/document-template-artifacts/:draftId');
  assert.deepEqual(claimTemplateArtifacts.map(({method})=>method),['post']);
  for(const permission of ['claims.read','documents.write','documents.templates.manage'])assert.ok(claimTemplateArtifacts[0]?.permissions.includes(permission),`claim template generation must require ${permission}`);
  for(const permission of ['approvals.read','approvals.write','approvals.decide'])assert.ok(claimTemplateArtifacts[0]?.permissions.includes(permission),`approved Assistant document application must require ${permission}`);
  const artifactIntents=businessRoutes.filter(({path})=>path.startsWith('/v1/claims/:claimId/document-template-artifact-intents/'));
  assert.equal(artifactIntents.length,2);for(const route of artifactIntents)for(const capability of ['claims.read','documents.read','documents.write','documents.templates.manage'])assert.ok(route.permissions.includes(capability));
  const agencyDocuments=businessRoutes.filter(({path})=>path==='/v1/documents');
  assert.deepEqual(agencyDocuments.map(({method})=>method),['get']);
  assert.ok(agencyDocuments[0]?.permissions.includes('documents.read'));
  assert.match(agencyDocuments[0]?.block||'',/readableDocumentSql\('d',\s*9\)/,'global documents list must enforce classification and mortgage visibility');
  assert.match(agencyDocuments[0]?.block||'',/lockCurrentAgencyCapability\(db,request\.actor,'documents\.read'\)/,'global documents list must lock the current read capability inside its transaction');
  assert.match(agencyDocuments[0]?.block||'',/clientId:uuid/,'global documents list supports a validated client scope');
  assert.match(agencyDocuments[0]?.block||'',/cl\.id=\$2/,'client filter is applied to the tenant-joined client');
  assert.match(agencyDocuments[0]?.block||'',/claim_scope='agency_wide'/,'global documents list must enforce claim scope');
  const supportTicketRoutes=businessRoutes.filter(({path})=>path.startsWith('/v1/support-tickets'));
  assert.deepEqual(supportTicketRoutes.map(({method})=>method).sort(),['get','get','get','get','get','get','get','get','patch','post','post','post','post','post']);
  for(const route of supportTicketRoutes){assert.ok(route.permissions.includes(route.method==='get'||route.method==='patch'?'support.tickets.read':'support.tickets.write'),`${route.method} ${route.path} must enforce support ticket read/write capability`);if(route.method==='patch')assert.ok(route.permissions.includes('support.tickets.write'));}
  const supportAssignment=supportTicketRoutes.find(({method,path})=>method==='patch'&&path==='/v1/support-tickets/:ticketId');
  assert.match(supportAssignment?.block||'',/support\.tickets\.assign/,'ticket assignment has a distinct capability');
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/agency/custom-fields'
    && permissions.includes('agency.access.manage') && permissions.includes('clients.read') && permissions.includes('claims.read')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/agency/custom-fields/:fieldId'
    && permissions.includes('agency.access.manage')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/clients/:clientId/custom-fields' && permissions.includes('clients.read')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/clients/:clientId/mortgages' && permissions.includes('clients.read')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/clients/:clientId/custom-fields' && permissions.includes('clients.write')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/claims/:claimId/custom-fields' && permissions.includes('claims.read')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/claims/:claimId/custom-fields' && permissions.includes('claims.write')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/import-center/preview' && permissions.includes('agency.access.manage') && permissions.includes('clients.read') && permissions.includes('claims.read')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/import-center/records' && permissions.includes('agency.access.manage') && permissions.includes('clients.read') && permissions.includes('claims.read')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/import-center/batches' && permissions.includes('agency.access.manage') && permissions.includes('clients.write') && permissions.includes('claims.write')));
  assert.ok(businessRoutes.some(({ path, permissions, block }) => path === '/v1/import-center/batches/:batchId/reverse' && permissions.includes('agency.access.manage') && block.includes("request.actor.role!=='agency_admin'")));
  assert.ok(businessRoutes.some(({ path, method, permissions, block }) => method === 'post' && path === '/v1/clients/:clientId/restore'
    && permissions.includes('clients.write') && block.includes("request.actor.role!=='agency_admin'")
    && block.includes('parseIfMatchVersion') && block.includes("idempotentTx(request,'client.restore'")),
  'client restoration must be admin-only, versioned, and idempotent');
  assert.ok(businessRoutes.some(({ path, method, permissions, block }) => method === 'delete' && path === '/v1/clients/:clientId'
    && permissions.includes('clients.read') && permissions.includes('clients.write')
    && block.includes('parseIfMatchVersion') && block.includes("idempotentTx(request,'client.delete'")
    && block.includes('validateClientDeleteReplay')),
  'client deletion must be permission-gated, versioned, and replay-safe');
  const transitionRoute=businessRoutes.find(({method,path})=>method==='post'&&path==='/v1/claims/:claimId/transitions');
  assert.ok(transitionRoute?.permissions.includes('claims.write'));
  assert.match(transitionRoute?.block||'',/claims\.reopen/,'closed-claim reopening must have a dedicated capability check');
  assert.match(transitionRoute?.block||'',/reason/,'closed-claim reopening must require and audit a reason');
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/email-matches' && permissions.includes('claims.read')));
  assert.ok(businessRoutes.some(({ path, permissions }) => path === '/v1/email-matches/:sourceMessageId' && permissions.includes('claims.read') && permissions.includes('claims.write')));

  assert.match(source, /if\s*\(pathname\.startsWith\('\/v1\/auth\/'\)\)\s*return;/,
    'auth endpoints bypass staff session resolution only for their dedicated auth flow');
  assert.match(source, /if\s*\(pathname\.startsWith\('\/v1\/platform\/'\)\)[\s\S]*?resolvePlatformOperator\(token\)[\s\S]*?This identity is not an active platform operator/,
    'platform authority is resolved only from the active staff session and separate operator registry');
  const supportReadRoutes = await readFile(supportReadRoutesPath, 'utf8');
  assert.match(source,/isMembershiplessSupportReadRoute\(request\.method,pathname,request\.query\?\.claimId\)/,'membershipless admission delegates to the exact route and claim-filter allowlist');
  assert.match(source,/isMemberSupportReadRoute\(request\.method,pathname,request\.query\?\.claimId\)/,'member admission delegates to the exact route and claim-filter allowlist');
  assert.match(source,/isSingleClaimSupportExportRequest\(request\.method,pathname,request\.body\?\.claimId\)/,'the one-claim CSV route requires an exact claim ID before support context is attached');
  assert.match(supportReadRoutes,/pathname === '\/v1\/claims' \|\| pathname === '\/v1\/dashboard\/summary' \|\| pathname === '\/v1\/exports'/,'member support list/dashboard routes are explicit');
  assert.match(supportReadRoutes,/associationLists\.has\(pathname\) && typeof claimId === 'string' && uuidValue\.test\(claimId\)/,'communication association lists require a valid exact claim filter');
  for(const path of ['/v1/email-matches','/v1/phone-matches'])assert.match(apiRoutes(source).find(route=>route.path===path)?.block||'',/request\.actor\.role==='platform_support'&&!request\.query\.claimId/,'support association lists require the exact claim filter');
  assert.match(source,/role:'platform_support',capabilities:Object\.freeze\(\['claims\.read','activity\.read','documents\.read'\]\)/,'membershipless support receives only exact claim, activity, and document read capabilities');
  assert.match(source,/app_authorize_active_support_claim_read\(\$1,\$2,\$3,'claim\.activity\.read'\)/,'support claim activity requires its separate approved scope');
  assert.match(source,/e\.object_type='claim' AND e\.object_id=\$1/,'support claim activity is reduced to claim-object events');
  assert.match(source,/isMembershiplessSupportReadRoute\(request\.method,pathname,request\.query\?\.claimId\)/,'membershipless support is limited by tested read predicates and claim filters before document-specific capability guards');

  assert.match(source,/if\(request\.actor\.role==='platform_support'\)return;/,'membershipless support bypasses membership resolution only after the exact route allowlist');
  assert.match(source,/const requirePlatformOperatorManagement=\(request,reply\)=>\{[\s\S]*?platform\.operators\.manage/,'global operator management is distinct from agency capabilities');
  assert.match(source, /const resolvedActor\s*=\s*await resolveActor\(request\);[\s\S]*?actor\s*=\s*normalizeActorContext\(resolvedActor\);/,
    'staff routes normalize the server-resolved identity');
  assert.match(source, /request\.actor\.capabilities\s*=\s*authorization\.capabilities;/,
    'effective capabilities are resolved from the active agency membership');
  assert.match(source, /normalizePortalIdentity\(await resolvePortalIdentity\(request\)\)/,
    'portal routes require the trusted policyholder resolver');
  assert.match(source, /normalizeMitigationIdentity\(await resolveMitigationIdentity\(request\)\)/,
    'Mitigation routes require the trusted partner resolver');
});

test('my-capabilities route validates an allowlisted response at runtime', async () => {
  const source = await readFile(appPath, 'utf8');
  const route = apiRoutes(source).find(({ method, path }) => method === 'get' && path === '/v1/agency/my-capabilities');
  assert.ok(route);
  assert.match(route.block, /schema:\{response:\{200:agencyCapabilitiesResponseSchema\}\}/);
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  const schema = contract.paths['/agency/my-capabilities'].get.responses['200'].content['application/json'].schema;
  assert.deepEqual(schema.properties.role.enum, ['agency_admin', 'adjuster', 'assistant', 'accounting']);
  assert.equal(schema.properties.capabilities.maxItems, 38);
  assert.equal(schema.properties.capabilities.items.enum.length, 38);
  assert.equal(schema.additionalProperties, false);
});

test('agency access policy and role capability lists validate bounded, allowlisted responses at runtime', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const accessPolicies = routes.find(({ method, path }) => method === 'get' && path === '/v1/agency/access-policies');
  const roleCapabilities = routes.find(({ method, path }) => method === 'get' && path === '/v1/agency/role-capabilities');
  assert.ok(accessPolicies);
  assert.ok(roleCapabilities);
  assert.match(accessPolicies.block, /schema:\{response:\{200:agencyAccessPolicyPageResponseSchema\}\}/);
  assert.match(roleCapabilities.block, /schema:\{response:\{200:agencyRoleCapabilityPageResponseSchema\}\}/);

  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  const accessSchema = contract.components.schemas.AgencyAccessPolicyPage;
  const rolesSchema = contract.components.schemas.AgencyRoleCapabilityPage;
  assert.equal(accessSchema.properties.items.maxItems, 2);
  assert.deepEqual(accessSchema.properties.items.items.$ref, '#/components/schemas/AgencyAccessPolicy');
  assert.equal(rolesSchema.properties.items.maxItems, 3);
  assert.deepEqual(rolesSchema.properties.items.items.$ref, '#/components/schemas/AgencyRoleCapability');
  const roleCapability = contract.components.schemas.AgencyRoleCapability;
  assert.equal(roleCapability.properties.capabilities.maxItems, 35);
  assert.equal(roleCapability.properties.capabilities.items.enum.length, 35);
  assert.deepEqual(roleCapability.properties.capabilities.items.enum, contract.components.schemas.AgencyRoleCapabilityUpdate.properties.capabilities.items.enum);
});

test('current agency profile applies its tenant-scoped allowlist and nullable redaction at runtime', async () => {
  const source = await readFile(appPath, 'utf8');
  const route = apiRoutes(source).find(({ method, path }) => method === 'get' && path === '/v1/agency');
  assert.ok(route);
  assert.match(route.block, /schema:\{response:\{200:agencyResponseSchema\}\}/);
  assert.match(route.block, /lockCurrentAgencyCapability\(db,request\.actor,'clients\.read'\)/,'agency profile reads must hold the current client-read capability during projection');
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  const schema = contract.components.schemas.Agency;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.properties.companyProfile.required, ['legalName', 'contactEmail', 'contactPhone', 'city', 'website', 'licensedStates', 'brandColor']);
  assert.deepEqual([...schema.properties.companyProfile.properties.contactEmail.type].sort(), ['null', 'string']);
  assert.deepEqual([...schema.properties.companyProfile.properties.contactPhone.type].sort(), ['null', 'string']);
  assert.match(route.block, /WHERE id=\$2/);
});

test('dashboard summary validates every role-aware list and count at runtime', async () => {
  const source = await readFile(appPath, 'utf8');
  const route = apiRoutes(source).find(({ method, path }) => method === 'get' && path === '/v1/dashboard/summary');
  assert.ok(route);
  assert.match(route.block, /schema:\{response:\{200:dashboardSummaryResponseSchema\}\}/);
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  const schema = contract.paths['/dashboard/summary'].get.responses['200'].content['application/json'].schema;
  assert.equal(schema.additionalProperties, false);
  for (const [name, maxItems] of [['claims', 5], ['tasks', 5], ['priorities', 20], ['activity', 8]]) {
    assert.equal(schema.properties[name].additionalProperties, false);
    assert.equal(schema.properties[name].properties.items.maxItems, maxItems);
    assert.equal(schema.properties[name].properties.items.items.additionalProperties, false);
  }
  assert.equal(schema.properties.emailClassifications.additionalProperties, false);
  assert.equal(schema.properties.tasks.properties.openCount.type.includes('null'), true);
});

test('staff authentication JSON responses validate at runtime while redirects and logout remain bodyless', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const byRoute = (method, path) => routes.find((route) => route.method === method && route.path === path);
  assert.match(byRoute('get', '/v1/auth/session').block, /schema:\{response:\{200:staffSessionResponseSchema\}\}/);
  assert.match(byRoute('get', '/v1/auth/agencies').block, /response:\{200:staffAgencyChoicePageResponseSchema\}/);
  assert.match(byRoute('post', '/v1/auth/agencies').block, /response:\{200:staffAgencyProvisionedResponseSchema,201:staffAgencyProvisionedResponseSchema\}/);

  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  assert.equal(contract.paths['/auth/session'].get.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/StaffSession');
  assert.equal(contract.paths['/auth/agencies'].get.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/StaffAgencyChoicePage');
  for (const status of ['200', '201']) {
    assert.equal(contract.paths['/auth/agencies'].post.responses[status].content['application/json'].schema.$ref, '#/components/schemas/StaffAgencyProvisioned');
  }
  assert.equal(contract.components.schemas.StaffAgencyChoicePage.properties.items.maxItems, 100);
  for (const [path, method, status] of [['/auth/oidc/start', 'get', '302'], ['/auth/logout', 'post', '204'], ['/auth/portal/logout', 'post', '204']]) {
    assert.ok(contract.paths[path][method].responses[status], `${method.toUpperCase()} ${path} must document its no-body success`);
    assert.equal(contract.paths[path][method].responses[status].content, undefined, `${method.toUpperCase()} ${path} success is intentionally bodyless`);
  }
});

test('agency member and eligible assignee pages validate bounded tenant-scoped references at runtime', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const members = routes.find(({ method, path }) => method === 'get' && path === '/v1/agency/members');
  const assignees = routes.find(({ method, path }) => method === 'get' && path === '/v1/agency/claim-assignees');
  assert.match(members.block, /response:\{200:agencyMembershipPageResponseSchema\}/);
  assert.match(assignees.block, /response:\{200:eligibleAgencyClaimAssigneePageResponseSchema\}/);
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  assert.equal(contract.components.schemas.AgencyMembershipPage.properties.items.maxItems, 100);
  assert.equal(contract.components.schemas.EligibleAgencyClaimAssigneePage.properties.items.maxItems, 100);
  assert.equal(contract.components.schemas.AgencyMembership.additionalProperties, false);
  assert.equal(contract.components.schemas.EligibleAgencyClaimAssigneePage.additionalProperties, false);
});

test('custom field definition list and CRUD responses validate projected role visibility at runtime', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const byRoute = (method, path) => routes.find((route) => route.method === method && route.path === path);
  assert.match(byRoute('get', '/v1/agency/custom-fields').block, /response:\{200:customFieldPageResponseSchema\}/);
  assert.match(byRoute('post', '/v1/agency/custom-fields').block, /response:\{201:customFieldResponseSchema\}/);
  assert.match(byRoute('patch', '/v1/agency/custom-fields/:fieldId').block, /response:\{200:customFieldResponseSchema\}/);
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  assert.equal(contract.paths['/agency/custom-fields'].get.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/CustomFieldPage');
  assert.equal(contract.paths['/agency/custom-fields'].post.responses['201'].content['application/json'].schema.$ref, '#/components/schemas/CustomField');
  assert.equal(contract.paths['/agency/custom-fields/{fieldId}'].patch.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/CustomField');
  assert.equal(contract.components.schemas.CustomFieldPage.properties.items.maxItems, 100);
  assert.equal(contract.components.schemas.CustomField.additionalProperties, false);
  assert.equal(contract.components.schemas.CustomField.properties.readRoles.items.enum.includes('agency_admin'), false);
});

test('custom field backfill responses validate staged values and bounded list projections at runtime', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const expectations = [
    ['post', '/v1/agency/custom-fields/:fieldId/backfills', /response:\{201:backfillResponseSchema\}/],
    ['get', '/v1/agency/custom-field-backfills', /response:\{200:backfillPageResponseSchema\}/],
    ['get', '/v1/agency/custom-field-backfills/:backfillId', /response:\{200:backfillResponseSchema\}/],
    ['post', '/v1/agency/custom-field-backfills/:backfillId/submit', /response:\{200:backfillResponseSchema\}/],
    ['post', '/v1/agency/custom-field-backfills/:backfillId/decision', /response:\{200:backfillResponseSchema\}/],
    ['post', '/v1/agency/custom-field-backfills/:backfillId/cancel', /response:\{200:backfillResponseSchema\}/],
  ];
  for (const [method, path, schemaPattern] of expectations) {
    const route = routes.find((entry) => entry.method === method && entry.path === path);
    assert.ok(route, `${method.toUpperCase()} ${path} must exist`);
    assert.match(route.block, schemaPattern);
  }
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  assert.equal(contract.paths['/agency/custom-fields/{fieldId}/backfills'].post.responses['201'].content['application/json'].schema.$ref, '#/components/schemas/CustomFieldBackfill');
  assert.equal(contract.paths['/agency/custom-field-backfills'].get.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/CustomFieldBackfillPage');
  for (const path of ['/agency/custom-field-backfills/{backfillId}', '/agency/custom-field-backfills/{backfillId}/submit', '/agency/custom-field-backfills/{backfillId}/decision', '/agency/custom-field-backfills/{backfillId}/cancel']) {
    const method = path.endsWith('/{backfillId}') ? 'get' : 'post';
    assert.equal(contract.paths[path][method].responses['200'].content['application/json'].schema.$ref, '#/components/schemas/CustomFieldBackfill');
  }
  assert.equal(contract.components.schemas.CustomFieldBackfill.properties.items.maxItems, 1000);
  assert.equal(contract.components.schemas.CustomFieldBackfillPage.properties.items.maxItems, 100);
});

test('client and claim custom field value pages and mutations validate role-filtered payloads', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  for (const [method, path, schemaName] of [
    ['get', '/v1/clients/:clientId/custom-fields', 'customFieldValuePageResponseSchema'],
    ['patch', '/v1/clients/:clientId/custom-fields', 'customFieldValueMutationResponseSchema'],
    ['get', '/v1/claims/:claimId/custom-fields', 'customFieldValuePageResponseSchema'],
    ['patch', '/v1/claims/:claimId/custom-fields', 'customFieldValueMutationResponseSchema'],
  ]) {
    const route = routes.find((entry) => entry.method === method && entry.path === path);
    assert.ok(route);
    assert.ok(route.block.includes(`200:${schemaName}`), `${method.toUpperCase()} ${path} validates its success response`);
  }
  assert.ok(routes.find((entry) => entry.method === 'patch' && entry.path === '/v1/clients/:clientId/custom-fields').permissions.includes('clients.read'),
    'client custom-field mutation returns the current client version and requires clients.read');
  assert.ok(routes.find((entry) => entry.method === 'patch' && entry.path === '/v1/claims/:claimId/custom-fields').permissions.includes('claims.read'),
    'claim custom-field mutation returns the current claim version and requires claims.read');
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  for (const path of ['/clients/{clientId}/custom-fields', '/claims/{claimId}/custom-fields']) {
    assert.equal(contract.paths[path].get.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/CustomFieldValuePage');
    assert.equal(contract.paths[path].patch.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/CustomFieldValueMutation');
  }
  assert.equal(contract.components.schemas.CustomFieldValuePage.properties.items.maxItems, 100);
  assert.equal(contract.components.schemas.CustomFieldValueItem.additionalProperties, false);
  assert.equal(contract.components.schemas.CustomFieldValueMutation.properties.changedFields.maxItems, 50);
});

test('claim note reads and writes validate the internal-only response contract at runtime', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const expected = [
    ['get', '/v1/claims/:claimId/notes', '200:claimNotePageResponseSchema'],
    ['post', '/v1/claims/:claimId/notes', '201:claimNoteResponseSchema'],
    ['get', '/v1/claims/:claimId/notes/:noteId', '200:claimNoteResponseSchema'],
    ['patch', '/v1/claims/:claimId/notes/:noteId', '200:claimNoteResponseSchema'],
  ];
  for (const [method, path, marker] of expected) {
    const route = routes.find((entry) => entry.method === method && entry.path === path);
    assert.ok(route);
    assert.ok(route.block.includes(marker), `${method.toUpperCase()} ${path} must apply its response schema`);
  }
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  assert.equal(contract.components.schemas.ClaimNote.properties.visibility.const, 'internal');
  assert.equal(contract.components.schemas.ClaimNotePage.properties.items.maxItems, 100);
  assert.equal(contract.components.schemas.ClaimNote.additionalProperties, false);
  assert.equal(contract.paths['/claims/{claimId}/notes'].get.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/ClaimNotePage');
  assert.equal(contract.paths['/claims/{claimId}/notes'].post.responses['201'].content['application/json'].schema.$ref, '#/components/schemas/ClaimNote');
});

test('client and policyholder lifecycle responses validate strict tenant-scoped projections', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const expected = [
    ['post', '/v1/clients', '201:clientResponseSchema'],
    ['get', '/v1/clients/:clientId', '200:clientResponseSchema'],
    ['patch', '/v1/clients/:clientId', '200:clientResponseSchema'],
    ['delete', '/v1/clients/:clientId', '200:clientDeletionResponseSchema'],
    ['post', '/v1/clients/:clientId/restore', '200:clientRestoreResponseSchema'],
    ['get', '/v1/clients/:clientId/policyholders', '200:policyholderPageResponseSchema'],
    ['post', '/v1/clients/:clientId/policyholders', '201:policyholderResponseSchema'],
    ['patch', '/v1/clients/:clientId/policyholders/:policyholderId', '200:policyholderResponseSchema'],
    ['delete', '/v1/clients/:clientId/policyholders/:policyholderId', '200:policyholderResponseSchema'],
  ];
  for (const [method, path, marker] of expected) {
    const route = routes.find((entry) => entry.method === method && entry.path === path);
    assert.ok(route, `${method.toUpperCase()} ${path} must exist`);
    assert.ok(route.block.includes(marker), `${method.toUpperCase()} ${path} must validate its success response`);
  }
  assert.ok(routes.find((entry)=>entry.method==='delete'&&entry.path==='/v1/clients/:clientId').permissions.includes('clients.read'),'client deletion response requires current client read access');
  const policyholderDelete=routes.find((entry)=>entry.method==='delete'&&entry.path==='/v1/clients/:clientId/policyholders/:policyholderId');
  assert.ok(policyholderDelete.permissions.includes('clients.read'),'policyholder deletion returns the existing record projection and requires clients.read');
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  assert.equal(contract.components.schemas.ClientPage.properties.items.maxItems, 100);
  assert.equal(contract.components.schemas.PolicyholderPage.properties.items.maxItems, 100);
  for (const [path, method, status, schema] of [
    ['/clients', 'post', '201', 'Client'],
    ['/clients/{clientId}', 'patch', '200', 'Client'],
    ['/clients/{clientId}', 'delete', '200', 'ClientDeletion'],
    ['/clients/{clientId}/restore', 'post', '200', 'ClientRestore'],
    ['/clients/{clientId}/policyholders', 'get', '200', 'PolicyholderPage'],
    ['/clients/{clientId}/policyholders', 'post', '201', 'Policyholder'],
    ['/clients/{clientId}/policyholders/{policyholderId}', 'patch', '200', 'Policyholder'],
    ['/clients/{clientId}/policyholders/{policyholderId}', 'delete', '200', 'Policyholder'],
  ]) {
    assert.equal(contract.paths[path][method].responses[status].content['application/json'].schema.$ref, `#/components/schemas/${schema}`);
  }
  assert.equal(contract.components.schemas.Policyholder.additionalProperties, false);
  assert.equal(contract.components.schemas.Client.additionalProperties, false);
});

test('claim creation, editing, assignment and transition responses match minimized runtime contracts', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const expected = [
    ['get', '/v1/claims', '200:claimListPageResponseSchema'],
    ['post', '/v1/claims', '201:claimResponseSchema'],
    ['patch', '/v1/claims/:claimId', '200:claimResponseSchema'],
    ['get', '/v1/claims/:claimId/assignees', '200:claimAssigneeOptionsResponseSchema'],
    ['post', '/v1/claims/:claimId/assignments', '200:claimAssignmentResponseSchema'],
    ['post', '/v1/claims/:claimId/transitions', '200:claimTransitionResponseSchema'],
  ];
  for (const [method, path, marker] of expected) {
    const route = routes.find((entry) => entry.method === method && entry.path === path);
    assert.ok(route, `${method.toUpperCase()} ${path} must exist`);
    assert.ok(route.block.includes(marker), `${method.toUpperCase()} ${path} must validate its response`);
  }
  for(const path of ['/v1/claims/:claimId/assignments','/v1/claims/:claimId/transitions'])assert.ok(routes.find((entry)=>entry.method==='post'&&entry.path===path).permissions.includes('claims.read'),`${path} returns a claim projection and requires claims.read`);
  const contract = parseYaml(await readFile(openApiPath, 'utf8'));
  assert.equal(contract.components.schemas.ClaimPage.properties.items.maxItems, 100);
  assert.equal(contract.components.schemas.ClaimAssigneeOptions.properties.items.maxItems, 100);
  assert.equal(contract.paths['/claims'].post.responses['201'].content['application/json'].schema.$ref, '#/components/schemas/Claim');
  assert.equal(contract.paths['/claims/{claimId}/assignments'].post.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/ClaimAssignmentResult');
  assert.equal(contract.paths['/claims/{claimId}/transitions'].post.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/ClaimTransitionResult');
  assert.equal(contract.components.schemas.ClaimAssignmentResult.additionalProperties, false);
  assert.equal(contract.components.schemas.ClaimAssignmentResult.properties.clientId, undefined);
  assert.equal(contract.components.schemas.ClaimTransitionResult.additionalProperties, false);
});

test('claim and calendar assignee routes reject recipients who cannot read the assigned record', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const claimCreate = routes.find((entry) => entry.method === 'post' && entry.path === '/v1/claims');
  const claimAssigneeOptions = routes.find((entry) => entry.method === 'get' && entry.path === '/v1/claims/:claimId/assignees');
  const claimAssignment = routes.find((entry) => entry.method === 'post' && entry.path === '/v1/claims/:claimId/assignments');
  assert.match(claimCreate.block, /getEligibleClaimAssignee\(db,request\.actor\.agencyId,request\.body\.assigneeMembershipId,request\.body\.region\)/);
  assert.match(claimAssigneeOptions.block, /'claims\.read'=ANY\(COALESCE\(claim_caps\.capabilities/);
  assert.match(claimAssignment.block, /getEligibleClaimAssignee\(db,request\.actor\.agencyId,request\.body\.assigneeMembershipId,current\.region\)/);
  const agencyClaimAssigneeOptions = routes.find((entry) => entry.method === 'get' && entry.path === '/v1/agency/claim-assignees');
  assert.match(agencyClaimAssigneeOptions.block, /'claims\.read'=ANY\(COALESCE\(claim_caps\.capabilities/);

  const calendarCreate = routes.find((entry) => entry.method === 'post' && entry.path === '/v1/calendar/events');
  const calendarUpdate = routes.find((entry) => entry.method === 'patch' && entry.path === '/v1/calendar/events/:eventId');
  const calendarAssigneeOptions = routes.find((entry) => entry.method === 'get' && entry.path === '/v1/calendar/event-assignees');
  assert.ok(calendarAssigneeOptions.permissions.includes('calendar.write'));
  assert.match(calendarAssigneeOptions.block, /lockCurrentAgencyCapability\(db,request\.actor,'calendar\.write'\)/);
  assert.match(calendarAssigneeOptions.block, /lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.query\.claimId\)/);
  assert.match(calendarAssigneeOptions.block, /'calendar\.read'=ANY\(COALESCE\(calendar_caps\.capabilities/);
  assert.match(calendarAssigneeOptions.block, /claim_access\.claim_scope='agency_wide'/);
  assert.match(calendarAssigneeOptions.block, /adjuster_licenses[\s\S]*l\.region=\$2[\s\S]*l\.status='active'/);
  assert.match(calendarCreate.block, /getEligibleCalendarAssignee\(db,request\.actor\.agencyId,request\.body\.assigneeMembershipId,region,linkedClaim\)/);
  assert.match(calendarUpdate.block, /getEligibleCalendarAssignee\(db,request\.actor\.agencyId,assigneeId,region,linkedClaim\)/);
  const signatureAssigneeOptions=routes.find(entry=>entry.method==='get'&&entry.path==='/v1/claims/:claimId/signature-assignees');
  assert.deepEqual(signatureAssigneeOptions.permissions,['approvals.write','claims.read','documents.read']);
  assert.match(signatureAssigneeOptions.block, /lockCurrentAgencyCapabilities\(db,request\.actor,\['approvals\.write','claims\.read','documents\.read'\]\)/);
  assert.match(signatureAssigneeOptions.block, /lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)/);
  assert.match(signatureAssigneeOptions.block, /adjuster_licenses[\s\S]*l\.region=\$2[\s\S]*l\.status='active'/);
  assert.match(source, /Assignee cannot read calendar events under the current role capabilities/);
  assert.match(source, /Assignee cannot read calendar events for this claim under the current access policy/);
});

test('calendar event responses validate bounded tenant-scoped records at runtime', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const expected = [
    ['get', '/v1/calendar/events', 'calendarEventPageResponseSchema'],
    ['post', '/v1/calendar/events', 'calendarEventResponseSchema'],
    ['get', '/v1/calendar/events/:eventId', 'calendarEventResponseSchema'],
    ['patch', '/v1/calendar/events/:eventId', 'calendarEventResponseSchema'],
    ['delete', '/v1/calendar/events/:eventId', 'calendarEventResponseSchema'],
  ];
  for (const [method, path, schema] of expected) {
    const route = routes.find((item) => item.method === method && item.path === path);
    assert.ok(route, `${method.toUpperCase()} ${path} must remain registered`);
    assert.ok(route.block.includes(`response:{${method === 'get' && path === '/v1/calendar/events' ? '200:calendarEventPageResponseSchema' : method === 'post' ? '201:calendarEventResponseSchema' : '200:calendarEventResponseSchema'}`), `${method.toUpperCase()} ${path} must apply ${schema}`);
  }
  for(const method of ['patch','delete'])assert.ok(routes.find((entry)=>entry.method===method&&entry.path==='/v1/calendar/events/:eventId').permissions.includes('calendar.read'),`${method.toUpperCase()} existing event projection requires calendar.read`);
});

test('business write routes use idempotency or version checks; import preview stays read-only', async () => {
  const source = await readFile(appPath, 'utf8');
  const writeMethods = new Set(['post', 'put', 'patch', 'delete']);
  const routes = apiRoutes(source);
  const writeRoutes = routes.filter(({ method, path }) => writeMethods.has(method)
    && path.startsWith('/v1/')
    && !path.startsWith('/v1/auth/'));
  const readOnlyBusinessPosts = new Set(['/v1/import-center/preview','/v1/import-center/batches/reconcile','/v1/mitigation/claims/:claimId/request-recovery-scopes']);
  const correctionPut=writeRoutes.find(route=>route.method==='put'&&route.path==='/v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception/correction');
  assert.match(correctionPut.block,/targetBatchVersion:\{type:'integer',minimum:1\}/);
  assert.match(correctionPut.block,/exceptionCorrection\(request,reply,true\)/);
  const correctionRepository=await readFile(new URL('../imports/provider-exception-correction.js',import.meta.url),'utf8');
  assert.match(correctionRepository,/pg_advisory_xact_lock[\s\S]*decision.targetBatchVersion!==receipt.targetBatchVersion/);
  assert.match(correctionRepository,/FROM public.import_batches WHERE agency_id=\$1 AND id=\$2 FOR SHARE[\s\S]*target.batchVersion!==decision.targetBatchVersion[\s\S]*appliedOrdinal[\s\S]*INSERT INTO public.provider_import_exception_corrections/);
  const exceptionPut=writeRoutes.find(route=>route.method==='put'&&route.path==='/v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception');
  assert.match(exceptionPut.block,/body:exceptionSchemas.command/);
  assert.match(exceptionPut.block,/reviewException\(request,reply,true\)/);
  const exceptionRepository=await readFile(new URL('../imports/provider-review-exception.js',import.meta.url),'utf8');
  assert.match(exceptionRepository,/pg_advisory_xact_lock/);
  assert.match(exceptionRepository,/provider-import-review:[\s\S]*SELECT \$\{projection\}[\s\S]*command\[key\]!==items\[0\]\[key\]/);
  assert.match(exceptionRepository,/app_lock_claimwizard_conversion_generation[\s\S]*ocs-provider-import-mapping:[\s\S]*runPreview\(db,request,'ClaimWizard',rows\)[\s\S]*INSERT INTO public.provider_import_review_exceptions/);
  const resolutionPut=writeRoutes.find(route=>route.method==='put'&&route.path==='/v1/import-center/provider-sync-proposals/:proposalId/reconciliation/rows/:rowNumber/resolution');
  assert.match(resolutionPut.block,/targetBatchVersion:\{type:'integer',minimum:1\}/);
  assert.match(resolutionPut.block,/rowResolution\(request,reply,true\)/);
  const resolutionRepository=await readFile(new URL('../imports/provider-row-resolution.js',import.meta.url),'utf8');
  assert.match(resolutionRepository,/pg_advisory_xact_lock[\s\S]*historicalReceipt\(db,agencyId,origin.proposalId,origin.rowNumber\)/);
  assert.match(resolutionRepository,/decision.targetBatchVersion!==saved.targetBatchVersion/);
  assert.match(resolutionRepository,/FROM public.import_batches WHERE agency_id=\$1 AND id=\$2 FOR SHARE[\s\S]*target.batchVersion!==decision.targetBatchVersion[\s\S]*INSERT INTO public.provider_import_row_resolutions/);
  const supportUpdateFence=writeRoutes.find(r=>r.method==='post'&&r.path==='/v1/support-tickets/:ticketId/update-write-intent/cancel');
  assert.ok(supportUpdateFence);assert.match(supportUpdateFence.block,/headers:supportCreationIntentHeaders/);assert.match(supportUpdateFence.block,/resolveSupportUpdateWriteIntent\(request,request.body,true\)/);
  const supportUpdateResolver=source.slice(source.indexOf('  async function resolveSupportUpdateWriteIntent('),source.indexOf("  app.get('/v1/support-tickets/:ticketId/update-write-intent'"));
  assert.match(supportUpdateResolver,/request.headers\['idempotency-key'\]/);assert.match(supportUpdateResolver,/pg_advisory_xact_lock/);assert.match(supportUpdateResolver,/support\.ticket\.update:\$\{keyHash\}/);
  const commentService=await readFile(new URL('../support-ticket-comments.js',import.meta.url),'utf8');
  assert.match(commentService,/pg_advisory_xact_lock/);assert.match(commentService,/support\.comment\.create:\$\{key\}/);assert.match(commentService,/r.headers\['idempotency-key'\]/);assert.match(commentService,/ticket.version!==ref.version/);
  const commentWrites=writeRoutes.filter(r=>r.method==='post'&&['/v1/support-tickets/:ticketId/comments','/v1/support-tickets/:ticketId/comment-write-intent/cancel'].includes(r.path));assert.equal(commentWrites.length,2);
  for(const route of commentWrites){assert.match(route.block,/headers:supportCreationIntentHeaders/);assert.match(route.block,/supportComments\.(create|outcome)/);}
  const metadataFence=writeRoutes.find(r=>r.method==='post'&&r.path==='/v1/claims/:claimId/document-creation-intent/cancel');assert.ok(metadataFence);assert.match(metadataFence.block,/headers:documentMetadataIntentHeaders/);assert.match(metadataFence.block,/resolveDocumentMetadataCreationIntent/);
  const metadataResolver=source.slice(source.indexOf('  async function resolveDocumentMetadataCreationIntent('),source.indexOf("  app.get('/v1/claims/:claimId/document-creation-intent'"));assert.match(metadataResolver,/request.headers\['idempotency-key'\]/);assert.match(metadataResolver,/pg_advisory_xact_lock/);assert.match(metadataResolver,/document\.metadata\.create:\$\{keyHash\}/);
  const uploadFence=writeRoutes.find(r=>r.method==='post'&&r.path==='/v1/claims/:claimId/documents/:documentId/content-upload-intent/cancel');
  assert.ok(uploadFence);
  assert.match(uploadFence.block,/headers:documentMetadataIntentHeaders/);
  assert.match(uploadFence.block,/firstUploadIntent\(request,reply,true\)/);
  const uploadResolver=source.slice(source.indexOf('  async function firstUploadIntent('),source.indexOf("  app.get('/v1/claims/:claimId/documents/:documentId/content-upload-intent'"));
  assert.match(uploadResolver,/pg_advisory_xact_lock[\s\S]+document\.content\.receive:[\s\S]+authorizeDocumentVersionIntent[\s\S]+readFirstUploadIntent/);
  assert.match(uploadResolver,/verifyFirstUploadIntent[\s\S]+if\(!cancel\)[\s\S]+retainFirstUploadOutcome/);
  const versionFence=writeRoutes.find(r=>r.method==='post'&&r.path==='/v1/claims/:claimId/documents/:documentId/version-creation-intent/cancel');assert.ok(versionFence);assert.match(versionFence.block,/headers:documentMetadataIntentHeaders/);assert.match(versionFence.block,/resolveDocumentVersionCreationIntent/);
  const versionResolver=source.slice(source.indexOf('  async function resolveDocumentVersionCreationIntent('),source.indexOf("  app.get('/v1/claims/:claimId/documents/:documentId/version-creation-intent'"));assert.match(versionResolver,/document\.version\.receive:\$\{keyHash\}/);assert.ok(versionResolver.indexOf('pg_advisory_xact_lock')<versionResolver.indexOf('authorizeDocumentVersionIntent'));assert.match(versionResolver,/document_version_receive_receipts[\s\S]*?artifactId:artifact.id/);assert.match(versionResolver,/document_version_creation_cancellations/);assert.doesNotMatch(versionResolver,/privateStorageAdapter|UPDATE documents|DELETE FROM/);

  const consentCommands=writeRoutes.filter(r=>r.method==='post'&&['/v1/agency/documents/:documentId/retention-consents','/v1/agency/documents/:documentId/retention-consents/:requestId/decisions','/v1/agency/documents/:documentId/retention-consents/:requestId/revoke','/v1/agency/documents/:documentId/retention-consent-command/cancel'].includes(r.path));assert.equal(consentCommands.length,4);for(const r of consentCommands){assert.match(r.block,/familyAdmin\(request,reply\)/);assert.match(r.block,/consentIdentity\(request,'(?:requestId|decisionId|revocationId|commandId)'\)/);}const consentIdentityGuard=source.slice(source.indexOf('  const consentIdentity='),source.indexOf('  const consentQuery='));assert.match(consentIdentityGuard,/request.headers\['idempotency-key'\]/);assert.match(consentIdentityGuard,/request.body\[key\]/);
  const carrierFence=writeRoutes.find(r=>r.method==='post'&&r.path==='/v1/carrier-write-intent/cancel');assert.ok(carrierFence);assert.match(carrierFence.block,/headers:carrierIntentSchemas.headers/);assert.match(carrierFence.block,/resolveCarrierIntent\(request,request.body,true\)/);
  const carrierEngine=await readFile(new URL('../agency-draft-write-intent.js',import.meta.url),'utf8');assert.match(carrierEngine,/carrier:\{table:'carrier_write_intents',prefix:'agency.carrier'/);assert.match(carrierEngine,/request.headers\['idempotency-key'\]/);assert.match(carrierEngine,/pg_advisory_xact_lock/);assert.match(carrierEngine,/operations\[kind\]/);
  const logoPaths=['/v1/agency/logo-assets','/v1/agency/logo-assets/creation-outcome','/v1/agency/logo-assets/creation-cancel','/v1/agency/logo-assets/:assetId/scan-lifecycle'];
  const logoRoutes=writeRoutes.filter(r=>r.method==='post'&&logoPaths.includes(r.path));assert.equal(logoRoutes.length,4);
  const logoHttp=await readFile(new URL('../branding/logo-http.js',import.meta.url),'utf8'),logoRepository=await readFile(new URL('../branding/logo-assets.js',import.meta.url),'utf8');
  assert.match(logoHttp,/headers\['if-match'\]/);assert.match(logoHttp,/headers\['idempotency-key'\]/);assert.match(logoHttp,/2147483647/);assert.match(logoHttp,/uuidPattern\.test\(key\)/);
  for(const route of logoRoutes){assert.match(route.block,/requirePermission\(request,reply,'agency.access.manage'\)/);if(!route.path.endsWith('/scan-lifecycle'))assert.match(route.block,/agencyLogoCreationHttpReference\(request.headers,fail\)/);}
  assert.match(logoRoutes[0].block,/logoAssets\(\)\.register\(request.actor/);assert.match(logoRoutes[1].block,/logoAssets\(\)\.lookupCreation\(request.actor/);assert.match(logoRoutes[2].block,/logoAssets\(\)\.cancelCreation\(request.actor/);assert.match(logoRoutes[3].block,/logoAssets\(\)\.readScanLifecycle\(request.actor/);
  assert.match(logoRepository,/app_agency_logo_creation_outcome/);assert.match(logoRepository,/creation_request_hash/);assert.match(logoRepository,/requestHash\(ref\)/);assert.match(logoRepository,/pooledTransactionAllowsRollbackCleanup/);
  const logoRead=logoRepository.slice(logoRepository.indexOf('async readScanLifecycle'),logoRepository.indexOf('async register'));assert.match(logoRead,/app_read_agency_logo_scan_lifecycle/);assert.doesNotMatch(logoRead,/storage\.(write|remove)|\b(?:INSERT INTO|UPDATE|DELETE FROM)\b/);
  const publicationPaths=['/v1/agency/logo-publication/publish','/v1/agency/logo-publication/retire','/v1/agency/logo-publication/command-outcome','/v1/agency/logo-publication/command-cancel'];
  const publicationRoutes=writeRoutes.filter(r=>r.method==='post'&&publicationPaths.includes(r.path));assert.equal(publicationRoutes.length,4);
  const publicationHttp=await readFile(new URL('../branding/logo-publication-http.js',import.meta.url),'utf8'),publicationRepository=await readFile(new URL('../branding/logo-publication.js',import.meta.url),'utf8');
  assert.match(publicationHttp,/agencyLogoCreationHttpReference\(headers,/);
  for(const route of publicationRoutes){assert.match(route.block,/requirePermission\(request,reply,'agency.access.manage'\)/);assert.match(route.block,/agencyLogoCommandHttpReference\(request.headers,fail\)/);}
  for(const[index,method]of['publish','retire','lookupCommand','cancelCommand'].entries())assert.ok(publicationRoutes[index].block.includes('logoPublications().'+method+'(request.actor'));
  assert.match(publicationRepository,/app_resolve_agency_logo_command/);assert.match(publicationRepository,/app_apply_agency_logo_command/);assert.match(publicationRepository,/app_read_agency_logo_publication/);assert.match(publicationRepository,/pooledTransactionAllowsRollbackCleanup/);assert.match(publicationRepository,/const\{key,\.\.\.visible\}=ref/);
  const partnerFence=writeRoutes.find(r=>r.method==='post'&&r.path==='/v1/agency/mitigation-partners/write-intent/cancel');assert.ok(partnerFence);assert.match(partnerFence.block,/headers:partnerIntentSchemas.headers/);assert.match(partnerFence.block,/resolvePartnerIntent\(request,request.body,true\)/);
  assert.match(carrierEngine,/mitigationPartner:\{table:'mitigation_partner_write_intents'/);assert.match(carrierEngine,/role:'agency_admin'/);
  const profileFence=writeRoutes.find(r=>r.method==='post'&&r.path==='/v1/agency/company-profile/write-intent/cancel');assert.ok(profileFence);assert.match(profileFence.block,/headers:profileIntentSchemas.headers/);assert.match(profileFence.block,/resolveAgencyProfileIntent\(request,request.body,true\)/);
  const profileHelper=await readFile(new URL('../agency-profile-write-intent.js',import.meta.url),'utf8');assert.match(profileHelper,/createAgencyDraftWriteIntentEngine\('agencyProfile'\)/);assert.match(profileHelper,/required:\['idempotency-key'\]/);assert.match(profileHelper,/targetId:request.actor.agencyId/);
  assert.match(carrierEngine,/agencyProfile:\{table:'agency_profile_write_intents'/);assert.match(carrierEngine,/update:'agency.company-profile.update'/);assert.match(carrierEngine,/pg_advisory_xact_lock/);assert.match(source,/lockAgencyProfileCapability[\s\S]*?app_lock_agency_logo_admin/);
  const requestFence=writeRoutes.find(r=>r.method==='post'&&r.path==='/v1/claims/:claimId/mitigation-request-write-intent/cancel');assert.ok(requestFence);assert.match(requestFence.block,/headers:requestIntentSchemas.headers/);assert.match(requestFence.block,/resolveMitigationRequestIntent\(request,request.body,true\)/);
  const requestHelper=await readFile(new URL('../mitigation-request-write-intent.js',import.meta.url),'utf8');assert.match(requestHelper,/required:\['idempotency-key'\]/);assert.match(requestHelper,/pg_advisory_xact_lock/);assert.match(requestHelper,/sealMitigationRequestWriteIntent/);assert.match(requestHelper,/mitigation_request.command_fenced/);
  const externalCreationFence=writeRoutes.find(r=>r.method==='post'&&r.path==='/v1/mitigation/claims/:claimId/request-creation-intent/cancel');assert.ok(externalCreationFence);assert.match(externalCreationFence.block,/headers:mitigationCreationSchemas.headers/);assert.match(externalCreationFence.block,/resolveMitigationCreation\(request,true\)/);
  const externalCreationHelper=await readFile(new URL('../mitigation-request-creation-intent.js',import.meta.url),'utf8');assert.match(externalCreationHelper,/mitigationRequestCreationOperation='mitigation-request.create'/);assert.match(externalCreationHelper,/request.headers\['idempotency-key'\]/);assert.match(externalCreationHelper,/pg_advisory_xact_lock/);assert.match(externalCreationHelper,/sealMitigationRequestCreationIntent/);assert.match(externalCreationHelper,/mitigation_request.creation_fenced/);assert.ok(externalCreationHelper.indexOf('pg_advisory_xact_lock')<externalCreationHelper.indexOf('await authorize'));
  const partnerDocumentWrites=writeRoutes.filter(r=>r.path.includes('/mitigation-document'));
  assert.equal(partnerDocumentWrites.length,2);
  const publicationService=await readFile(new URL('../mitigation-document-publications.js',import.meta.url),'utf8');
  for(const r of partnerDocumentWrites){assert.match(r.block,/headers:partnerDocumentSchemas.headers/);assert.match(r.block,/partnerDocuments\.(set|outcome)\(/);}
  assert.match(publicationService,/pg_advisory_xact_lock/);assert.match(publicationService,/mitigation_document_write_intents/);assert.match(publicationService,/spent.requestHash!==requestHash/);assert.match(publicationService,/spent.state==='cancelled'/);assert.match(publicationService,/sameReference\(spent,request,ref\)/);assert.match(publicationService,/await seal\(db,request,keyHash,ref,'committed',requestHash\)/);assert.match(publicationService,/original document command is fenced/);
  assert.match(source,/resolveImportCreation=createImportBatchCreationResolver\(\{tx,audit,fail,authorize:async\(db,request,cancel\)=>\{const required=cancel\?importBatchCapabilities\('import-batch.create'\):\['agency.access.manage','clients.read','claims.read'\];if\(!await lockCurrentAgencyCapabilities\(db,request.actor,required\)\)throw fail\(403/);
  assert.match(source,/resolveFinanceAnnotationIntent=createFinanceAnnotationWriteIntentResolver\(\{tx,authorize:authorizeFinanceAnnotationIntent,audit,fail\}\)/);
  const financeAuthority = source.slice(source.indexOf('async function authorizeFinanceAnnotationIntent('),source.indexOf('async function validateFinanceAnnotationReplay('));
  assert.match(financeAuthority,/if\(!await lockCurrentAgencyCapability\(db,request.actor,'finance.reconcile'\)\)throw fail\(403/);
  assert.match(financeAuthority,/FROM finance_source_rows WHERE agency_id=\$1 AND id=\$2',\[request.actor.agencyId,sourceRowId\]\)/);
  assert.match(financeAuthority,/if\(!source\)throw fail\(404/);
  const verifiedIntentFences = new Set();
  for (const [path,schemas,resolver,module,seal] of [
    ['/v1/import-center/batch-creation-intent/cancel','importCreationSchemas','resolveImportCreation','../imports/import-batch-creation-intent.js','sealImportBatchCreationIntent'],
    ['/v1/finance/source-rows/:sourceRowId/annotation-write-intents/:kind/cancel','financeIntentSchemas','resolveFinanceAnnotationIntent','../finance-annotation-write-intent.js','sealFinanceAnnotationWriteIntent'],
  ]) {
    const fence = writeRoutes.find(route=>route.method==='post' && route.path===path);
    assert.ok(fence, path);
    assert.ok(fence.block.includes('headers:'+schemas+'.headers'));
    assert.ok(fence.block.includes('return '+resolver+'(request,request.body,true)'));
    const lookup = routes.find(r=>r.method==='get' && r.path===path.slice(0,-'/cancel'.length));
    assert.ok(lookup.block.includes('return '+resolver+'(request,request.query)'));
    const service = await readFile(new URL(module,import.meta.url),'utf8');
    assert.match(service,/WHERE agency_id=\$1 AND actor_id=\$2 AND (?:kind=\$3 AND key_hash=\$4|key_hash=\$3)/);
    assert.match(service,/ownerMembershipId!==actor.membershipId/);
    assert.match(service,/required:\['idempotency-key'\]/);
    assert.match(service,/key=request.headers\['idempotency-key'\]/);
    assert.match(service,/return tx\(request,async db=>\{[\s\S]*?pg_advisory_xact_lock[\s\S]*?request.actor.agencyId.*request.actor.id.*keyHash[\s\S]*?await authorize\(db,request,/);
    assert.match(service,/if\(!cancel\)return outcome\('unknown'\);/);
    assert.ok(service.includes('await '+seal+"(db,request.actor,") && service.includes("state:'cancelled'"));
    verifiedIntentFences.add(fence);
  }
  const conversionFence=writeRoutes.find(route=>route.method==='post' && route.path==='/v1/import-center/provider-sync-proposals/:proposalId/conversion-intent/cancel');
  assert.ok(conversionFence?.block.includes('headers:reviewedSchemas.headers'));
  assert.ok(conversionFence.block.includes("reviewedConversion(db,request,'cancel')"));
  const conversion=await readFile(new URL('../imports/reviewed-provider-conversion.js',import.meta.url),'utf8');
  assert.ok(conversion.includes("hash(request.headers['idempotency-key'])"));
  assert.ok(conversion.includes("await lock(db,[actor.agencyId,actor.id,actor.membershipId,'provider-reviewed-convert',keyHash"));
  assert.ok(conversion.includes("await readImportBatchCreationIntent(db,actor,fenceHash)"));
  assert.ok(conversion.includes("await sealImportBatchCreationIntent(db,actor,{keyHash:fenceHash,source:'ClaimWizard',state:'cancelled'})"));
  verifiedIntentFences.add(conversionFence);
  const uncontrolled = writeRoutes.filter(route => !verifiedIntentFences.has(route)).filter(({ block, path }) => !readOnlyBusinessPosts.has(path) && !partnerDocumentWrites.some(r=>r.path===path)
    && !(path===externalCreationFence.path&&/resolveMitigationCreation\(request,true\)/.test(block))
    && !(path===requestFence.path&&/resolveMitigationRequestIntent\(request,request.body,true\)/.test(block))
    && !publicationRoutes.some(r=>r.path===path)
    && !logoRoutes.some(r=>r.path===path)
    && !(path===carrierFence.path&&/resolveCarrierIntent/.test(block))
    && !(path===partnerFence.path&&/resolvePartnerIntent\(request,request.body,true\)/.test(block))
    && !(path===profileFence.path&&/resolveAgencyProfileIntent\(request,request.body,true\)/.test(block))
    && !consentCommands.some(r=>r.path===path)
    && !(path===metadataFence.path&&/resolveDocumentMetadataCreationIntent/.test(block))
    && !(path===correctionPut.path && /exceptionCorrection\(request,reply,true\)/.test(block))
    && !(path===exceptionPut.path && /reviewException\(request,reply,true\)/.test(block))
    && !(path===resolutionPut.path && /rowResolution\(request,reply,true\)/.test(block))
    && !(path===uploadFence.path&&/firstUploadIntent\(request,reply,true\)/.test(block))
    && !(path===versionFence.path&&/resolveDocumentVersionCreationIntent/.test(block))
    && path !== '/v1/platform/operators'
    && path !== '/v1/platform/contact-challenge-key-requests'
    && path !== '/v1/platform/contact-challenge-key-requests/:requestId/decision'
    && path !== '/v1/clients/:clientId/contact-verification-challenges/:challengeId/verify'
    && !(commentWrites.some(route=>route.path===path)&&/supportComments\.(create|outcome)/.test(block))
    && !(path===supportUpdateFence.path && /resolveSupportUpdateWriteIntent/.test(block))
    && !/idempotentTx\s*\(|if-match|idempotency-key/i.test(block));

  assert.deepEqual(uncontrolled, [], 'new business mutations must add idempotency or an explicit version precondition');
  for (const route of writeRoutes.filter(({path})=>readOnlyBusinessPosts.has(path))) {
    if(route.path.endsWith('/request-recovery-scopes')){
      assert.match(route.block,/if\(!request.mitigationSessionHash\)throw fail\(401/);
      assert.match(route.block,/await tx\(request,async db=>/);
      assert.match(route.block,/await authorizeMitigationRequestCreation\(db,request\)/);
      assert.match(route.block,/SELECT previous_scope[\s\S]*app_match_mitigation_recovery_scope\(\$1,previous_scope\)[\s\S]*unnest\(\$2::text\[\]\)[\s\S]*ORDER BY ordinal/);
      assert.match(route.block,/request.mitigationSessionHash,request.body.previousScopes/);
      assert.match(route.block,/cache-control','private, no-store/);
      assert.doesNotMatch(route.block,/idempotentTx|audit\(|app_\w+(?:create|revoke|cancel|update)\w*\(/i);
    }else assert.match(route.block, route.path.endsWith('/preview') ? /runImportPreview\(/ : /jsonb_array_elements\(|import_source_records/);
    assert.doesNotMatch(route.block, /\b(?:INSERT\s+INTO|UPDATE\s+[\w.]+|DELETE\s+FROM)\b/i,
      `${route.method} ${route.path} must remain a read-only operation`);
  }
  const operatorCreate = writeRoutes.find(({ method, path }) => method === 'post' && path === '/v1/platform/operators');
  assert.match(operatorCreate.block, /app_create_platform_operator/,
    'global operator provisioning must use the guarded SQL command rather than direct table writes');
  const keyRegistration=writeRoutes.find(({method,path})=>method==='post'&&path==='/v1/platform/contact-challenge-key-requests');
  assert.match(keyRegistration?.block??'',/requireContactKeyManagement\(request,reply\)/);
  assert.match(keyRegistration?.block??'',/app_request_contact_key_registration/);
  assert.match(keyRegistration?.block??'',/idempotency-key/i);
  const keyDecision=writeRoutes.find(({method,path})=>method==='post'&&path==='/v1/platform/contact-challenge-key-requests/:requestId/decision');
  assert.match(keyDecision?.block??'',/requireContactKeyManagement\(request,reply\)/);
  assert.match(keyDecision?.block??'',/app_review_contact_key_registration/);
  assert.match(keyDecision?.block??'',/if-match/i);
  const keyCancellation=writeRoutes.find(({method,path})=>method==='post'&&path==='/v1/platform/contact-challenge-key-requests/:requestId/cancel');
  assert.match(keyCancellation?.block??'',/requireContactKeyManagement\(request,reply\)/);
  assert.match(keyCancellation?.block??'',/app_cancel_contact_key_registration/);
  assert.match(keyCancellation?.block??'',/if-match/i);
  const keyRegistryMigration=await readFile(new URL('../db/migrations/207_authenticated_contact_key_registration.sql',import.meta.url),'utf8');
  assert.match(keyRegistryMigration,/app_lock_platform_operator\(p_session_hash,'platform\.operators\.manage'\)/);
  assert.match(keyRegistryMigration,/pg_advisory_xact_lock/);
  assert.match(keyRegistryMigration,/key_id_reuse_rejected/,'key ID rebind attempts receive an authenticated append-only audit event');
  const dualApprovalMigration=await readFile(new URL('../db/migrations/208_two_person_contact_key_registration.sql',import.meta.url),'utf8');
  const dedicatedKeyCapabilityMigration=await readFile(new URL('../db/migrations/209_contact_key_operator_capability.sql',import.meta.url),'utf8');
  assert.match(dedicatedKeyCapabilityMigration,/app_lock_platform_operator\(p_session_hash,'platform\.contact_keys\.manage'\)/);
  assert.match(dedicatedKeyCapabilityMigration,/cardinality\(capabilities\)<=5/);
  const recentAuthenticationMigration=await readFile(new URL('../db/migrations/210_recent_platform_authentication.sql',import.meta.url),'utf8');
  assert.match(recentAuthenticationMigration,/authenticated_at>=clock_timestamp\(\)-interval '5 minutes'/);
  assert.match(recentAuthenticationMigration,/p_authenticated_at timestamptz/);
  assert.match(recentAuthenticationMigration,/DROP FUNCTION public\.app_create_auth_session\(bytea,text,text,text,timestamptz\)/,'the legacy session issuer cannot bypass auth_time persistence');
  assert.match(dualApprovalMigration,/current_row\.requester_id=actor_id[\s\S]*?self_review/);
  assert.match(dualApprovalMigration,/app_register_contact_challenge_keyring/,'registry mutation is performed only from the guarded reviewer transaction');
  assert.match(dualApprovalMigration,/REVOKE ALL ON FUNCTION app_register_contact_challenge_keyring\(bytea,text\[\],bytea\[\],text\) FROM ocs_app/);
  const contactVerify=writeRoutes.find(({method,path})=>method==='post'&&path==='/v1/clients/:clientId/contact-verification-challenges/:challengeId/verify');
  const contactCreate=writeRoutes.find(({method,path})=>method==='post'&&path==='/v1/clients/:clientId/contact-verification-challenges');
  assert.match(contactCreate?.block??'',/lockCurrentAgencyCapability\(db,request\.actor,'clients\.write'\)/,
    'contact challenge creation and replay require the current client-write capability');
  assert.match(contactVerify?.block??'',/app_complete_local_contact_challenge/,
    'single-use contact verification is bounded by its challenge row and attempt counter; OTPs are not written to idempotency snapshots');
  assert.match(contactVerify?.block??'',/lockCurrentAgencyCapability\(db,request\.actor,'clients\.write'\)/,
    'contact challenge verification requires the current client-write capability');
  const operatorMigration = await readFile(new URL('../db/migrations/163_platform_operator_management.sql', import.meta.url), 'utf8');
  assert.match(operatorMigration, /FUNCTION app_create_platform_operator[\s\S]*?pg_advisory_xact_lock/,
    'global operator creation must serialize and atomically append its audit event');
  const extractionEnqueue=writeRoutes.find(({method,path})=>method==='post'&&path==='/v1/clients/:clientId/policy-documents/:documentId/extraction-jobs');
  assert.match(extractionEnqueue.block,/idempotency-key/i,'policy extraction enqueue must require a caller-supplied retry key');
  assert.match(extractionEnqueue.block,/keyHash/,'policy extraction enqueue must persist only an idempotency-key digest');
});

test('client and claim-note mutations bind writes to the verified agency scope', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const expected = [
    ['patch', '/v1/clients/:clientId', /UPDATE clients[\s\S]*?WHERE agency_id=\$1 AND id=\$2 AND version=\$8/],
    ['delete', '/v1/clients/:clientId', /UPDATE clients[\s\S]*?WHERE agency_id=\$1 AND id=\$2 AND version=\$3/],
    ['patch', '/v1/claims/:claimId/notes/:noteId', /UPDATE claim_notes[\s\S]*?WHERE agency_id=\$1 AND claim_id=\$2 AND id=\$3 AND version=\$8/],
  ];
  for (const [method, path, predicate] of expected) {
    const route = routes.find((item) => item.method === method && item.path === path);
    assert.ok(route, `${method} ${path} must remain registered`);
    assert.match(route.block, predicate, `${method} ${path} must constrain the write by agency, resource, and version`);
  }
});

test('property, policy, and mortgage updates bind writes to the verified agency and parent record', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  for (const [path, predicate] of [
    ['/v1/properties', /WHERE p\.agency_id=\$1 AND p\.status IN/],
    ['/v1/properties/:propertyId', /WHERE p\.agency_id=\$1 AND p\.id=\$2/],
    ['/v1/policies', /WHERE p\.agency_id=\$1 AND p\.status IN/],
    ['/v1/policies/:policyId', /WHERE p\.agency_id=\$1 AND p\.id=\$2/],
    ['/v1/properties/:propertyId/mortgages', /FROM property_mortgages m JOIN properties p[\s\S]*?JOIN clients cl[\s\S]*?WHERE m\.agency_id=\$1 AND m\.property_id=\$2/],
    ['/v1/properties/:propertyId/mortgages/:mortgageId', /WHERE m\.agency_id=\$1 AND p\.id=\$2 AND p\.client_id=\$8 AND m\.id=\$3/],
  ]) {
    const read = routes.find((item) => item.method === 'get' && item.path === path);
    assert.ok(read, `GET ${path} must remain registered`);
    assert.match(read.block, predicate, `GET ${path} must constrain reads by verified agency and parent`);
    if(['/v1/properties/:propertyId','/v1/policies/:policyId','/v1/properties/:propertyId/mortgages','/v1/properties/:propertyId/mortgages/:mortgageId'].includes(path))assert.match(read.block,/lockClientDocumentScope\(db,request\.actor,parent\.clientId\)/,`GET ${path} must retain linked client access through projection`);
  }
  const expected = [
    ['patch', '/v1/properties/:propertyId', /UPDATE properties[\s\S]*?WHERE agency_id=\$1 AND client_id=\$2 AND id=\$3 AND version=\$4/],
    ['patch', '/v1/policies/:policyId', /UPDATE policies[\s\S]*?WHERE agency_id=\$1 AND client_id=\$2 AND id=\$3 AND version=\$4/],
    ['patch', '/v1/properties/:propertyId/mortgages/:mortgageId', /UPDATE property_mortgages[\s\S]*?WHERE agency_id=\$1 AND property_id=\$2 AND id=\$3 AND version=\$4/],
  ];
  for (const [method, path, predicate] of expected) {
    const route = routes.find((item) => item.method === method && item.path === path);
    assert.ok(route, `${method} ${path} must remain registered`);
    assert.match(route.block, predicate, `${method} ${path} must constrain the write by agency, parent, resource, and version`);
  }
  for(const path of ['/v1/properties/:propertyId','/v1/policies/:policyId','/v1/properties/:propertyId/mortgages/:mortgageId'])assert.ok(routes.find((item)=>item.method==='delete'&&item.path===path).permissions.includes('clients.read'),`DELETE ${path} must require clients.read before returning terminal resource metadata`);
});

test('agency profile and time-zone operations select and update only the verified agency', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const profile = routes.find((item) => item.method === 'get' && item.path === '/v1/agency');
  assert.ok(profile);
  assert.match(profile.block, /FROM agencies WHERE id=\$2/);
  assert.match(profile.block, /request\.actor\.agencyId/);

  const timeZone = routes.find((item) => item.method === 'patch' && item.path === '/v1/agency/time-zone');
  assert.ok(timeZone);
  assert.match(timeZone.block, /response:\{200:agencyResponseSchema\}/);
  assert.match(timeZone.block, /FROM agencies WHERE id=\$2 FOR UPDATE/);
  assert.match(timeZone.block, /UPDATE agencies[\s\S]*?WHERE id=\$2 AND settings_version=\$3/);
  assert.match(timeZone.block, /request\.actor\.agencyId/);

  const companyProfile = routes.find((item) => item.method === 'patch' && item.path === '/v1/agency/company-profile');
  assert.ok(companyProfile);
  assert.match(companyProfile.block, /requirePermission\(request,reply,'agency\.access\.manage'\)/);
  assert.match(companyProfile.block, /FROM agencies WHERE id=\$2 FOR UPDATE/);
  assert.match(companyProfile.block, /UPDATE agencies[\s\S]*?WHERE id=\$1 AND settings_version=\$\$\{versionIndex\}/);
  assert.match(companyProfile.block, /request\.actor\.agencyId/);
  assert.match(companyProfile.block, /changedFields/);
});

test('portal and mitigation actions use tenant, parent, and expected-version predicates', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const portalCreate=routes.find((item)=>item.method==='post'&&item.path==='/v1/portal/claims/:claimId/requests');
  assert.ok(portalCreate,'portal request creation must remain registered');
  assert.match(portalCreate.block,/FROM claims c JOIN claim_policyholders cp[\s\S]*?WHERE c\.agency_id=\$1 AND c\.id=\$2[\s\S]*?FOR SHARE OF c,cp,p,cl,a/,'portal request creation holds claim, policyholder link, policyholder, client, and agency active-state locks through insertion');
  const portalList=routes.find((item)=>item.method==='get'&&item.path==='/v1/portal/claims/:claimId/requests');
  assert.ok(portalList,'portal request list must remain registered');
  assert.match(portalList.block,/FROM claims c JOIN claim_policyholders cp[\s\S]*?WHERE c\.agency_id=\$1 AND c\.id=\$2[\s\S]*?FOR SHARE OF c,cp,p,cl,a/,'portal request listing holds the same authorization relationship locks until its page has been read');
  const staffPortalList=routes.find((item)=>item.method==='get'&&item.path==='/v1/claims/:claimId/portal-requests');
  assert.ok(staffPortalList,'staff portal request inbox must remain registered');
  assert.match(staffPortalList.block,/requirePermission\(request,reply,'portal_requests\.read'\)[\s\S]*?lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)[\s\S]*?FROM portal_requests/,'staff portal inbox holds authorized claim/client scope until its page has been read');
  const staffPortalUpdate=routes.find((item)=>item.method==='patch'&&item.path==='/v1/claims/:claimId/portal-requests/:requestId');
  assert.ok(staffPortalUpdate,'staff portal request update must remain registered');
  assert.match(staffPortalUpdate.block,/requirePermission\(request,reply,'portal_requests\.write'\)[\s\S]*?lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)[\s\S]*?SELECT id,status,version,public_response AS response FROM portal_requests[\s\S]*?FOR UPDATE/,'staff portal update locks authorized claim/client scope before mutating the request');
  const staffMitigationList=routes.find((item)=>item.method==='get'&&item.path==='/v1/claims/:claimId/mitigation-requests');
  assert.ok(staffMitigationList,'staff mitigation request inbox must remain registered');
  assert.match(staffMitigationList.block,/requirePermission\(request,reply,'mitigation_requests\.read'\)[\s\S]*?lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)[\s\S]*?FROM mitigation_requests/,'staff mitigation inbox holds authorized claim/client scope while projecting requests');
  const staffMitigationUpdate=routes.find((item)=>item.method==='patch'&&item.path==='/v1/claims/:claimId/mitigation-requests/:requestId');
  assert.ok(staffMitigationUpdate,'staff mitigation request update must remain registered');
  assert.match(staffMitigationUpdate.block,/requirePermission\(request,reply,'mitigation_requests\.write'\)[\s\S]*?lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)[\s\S]*?SELECT id,status,version,partner_response AS response FROM mitigation_requests[\s\S]*?FOR UPDATE/,'staff mitigation update locks authorized claim/client scope before mutating the request');
  const expected = [
    ['patch', '/v1/claims/:claimId/portal-requests/:requestId', /UPDATE portal_requests[\s\S]*?WHERE agency_id=\$1 AND claim_id=\$2 AND id=\$3 AND version=\$4/],
    ['post', '/v1/claims/:claimId/portal-requests/:requestId/schedule', /UPDATE portal_requests[\s\S]*?WHERE agency_id=\$1 AND claim_id=\$2 AND id=\$3 AND version=\$5/],
    ['post', '/v1/claims/:claimId/mitigation-shares', /UPDATE claim_mitigation_partners[\s\S]*?WHERE agency_id=\$1 AND claim_id=\$2 AND partner_id=\$3 AND version=\$6/],
    ['patch', '/v1/claims/:claimId/mitigation-shares/:partnerId', /UPDATE claim_mitigation_partners[\s\S]*?WHERE agency_id=\$1 AND claim_id=\$2 AND partner_id=\$3 AND version=\$7/],
    ['patch', '/v1/claims/:claimId/mitigation-requests/:requestId', /UPDATE mitigation_requests[\s\S]*?WHERE agency_id=\$1 AND claim_id=\$2 AND id=\$3 AND version=\$4/],
  ];
  for (const [method, path, predicate] of expected) {
    const route = routes.find((item) => item.method === method && item.path === path);
    assert.ok(route, `${method} ${path} must remain registered`);
    assert.match(route.block, predicate, `${method} ${path} must constrain changes to tenant, parent, resource, and version`);
  }
  const schedule=routes.find((item)=>item.method==='post'&&item.path==='/v1/claims/:claimId/portal-requests/:requestId/schedule');
  assert.match(schedule.block,/lockClaimReadScopeForDocumentDownload[\s\S]*FROM portal_requests[\s\S]*FOR UPDATE/,'appointment scheduling locks claim scope before the portal request and new calendar event');
  assert.match(schedule.block,/lockClaimReadScopeForReplay[\s\S]*readCalendarEventWithLockedClaimScope/,'appointment replay revalidates claim access before reading the linked event');
});

test('approval inbox and lifecycle bind every read and mutation to tenant and version', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const list = routes.find((item) => item.method === 'get' && item.path === '/v1/approvals');
  assert.ok(list);
  assert.match(list.block, /response:\{200:approvalPageResponseSchema\}/, 'approval list output has a bounded runtime schema');
  assert.match(list.block, /FROM approval_requests WHERE agency_id=\$8/);
  assert.match(list.block,/lockApprovalCapabilities\(db,request\.actor,'approval\.read'\)/,'approval inbox holds approvals.read during its projection');
  assert.match(list.block,/readApprovalWithLockedClaimScope\(db,request\.actor,candidate\.id\)/,'approval list re-reads each candidate after locking its current claim scope');
  const create = routes.find((item) => item.method === 'post' && item.path === '/v1/approvals');
  assert.ok(create);
  assert.match(create.block, /response:\{200:approvalResponseSchema,201:approvalResponseSchema\}/, 'both new and idempotent draft responses are validated');
  assert.match(create.block,/lockApprovalCapabilities\(db,request\.actor,'approval\.create'\)/,'approval draft creation retains read/write capabilities through commit');
  for (const [method, path] of [
    ['get', '/v1/approvals/:approvalId'],
    ['patch', '/v1/approvals/:approvalId'],
    ['post', '/v1/approvals/:approvalId/submit'],
    ['post', '/v1/approvals/:approvalId/decision'],
    ['post', '/v1/approvals/:approvalId/cancel'],
  ]) {
    const route = routes.find((item) => item.method === method && item.path === path);
    assert.ok(route, `${method} ${path} must remain registered`);
    assert.match(route.block, /response:\{200:approvalResponseSchema\}/, `${method} ${path} must validate its response at runtime`);
    const operation=method==='get'?'approval.read':path.endsWith('/decision')?'approval.decision':path.endsWith('/submit')?'approval.submit':path.endsWith('/cancel')?'approval.cancel':'approval.update';
    assert.match(route.block,new RegExp(`lockApprovalCapabilities\\(db,request\\.actor,'${operation}'\\)`),`${method} ${path} retains current approval capabilities through projection or mutation`);
    if (method !== 'get') assert.match(route.block, /approval_requests WHERE agency_id=\$1 AND id=\$2/, `${method} ${path} must explicitly scope the tenant read`);
    if (method !== 'get') assert.match(route.block, /UPDATE approval_requests[\s\S]*?WHERE agency_id=\$1 AND id=\$2 AND version=\$3/, `${method} ${path} must use tenant and version CAS`);
    if (method === 'get') assert.match(route.block,/readApprovalWithLockedClaimScope\(db,request\.actor,request\.params\.approvalId\)/,'approval detail locks and revalidates its current claim before projecting the preview');
    else assert.ok(route.block.indexOf('lockClaimReadScope')<route.block.indexOf('FOR UPDATE'),'approval mutation locks claim scope before the approval row');
  }
  assert.match(source,/const validateApprovalReplay=async\(db,request,response,operation\)=>\{\s*await lockApprovalCapabilities\(db,request\.actor,operation\)/,'approval replays recheck their operation-specific current capabilities');
  assert.match(source,/const projectApprovalForActor=async\(db,actor,item\)=>\{\s*if\(!item\)return item;\s*await lockApprovalCapabilities\(db,actor,'approval\.read'\)/,'response projections recheck approvals.read after the mutation transaction commits');
  assert.match(source,/const approvalOperationCapabilities=\(operation,actor\)=>\{[\s\S]*?operation==='approval\.decide'[\s\S]*?approvals\.decide[\s\S]*?approval\.client-claim-intake\.apply[\s\S]*?clients\.write[\s\S]*?claims\.write/,'human decisions and client intake apply retain their write capabilities');
  assert.match(source,/const readApprovalWithLockedClaimScope=async[\s\S]*?FOR SHARE[\s\S]*?item\.claimId!==probe\.claimId[\s\S]*?item\.createdBy!==probe\.createdBy/,'approval projections re-read the locked row and reject scope/owner changes during authorization');
});

test('email and phone association routes validate content-free responses at runtime', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const expected = [
    ['get', '/v1/email-matches', 'emailClaimMatchPageResponseSchema'],
    ['get', '/v1/email-matches/:sourceMessageId', 'emailClaimMatchResponseSchema'],
    ['put', '/v1/email-matches/:sourceMessageId', 'emailClaimMatchResponseSchema'],
    ['get', '/v1/phone-matches', 'phoneClaimMatchPageResponseSchema'],
    ['get', '/v1/phone-matches/:sourceActivityId', 'phoneClaimMatchResponseSchema'],
    ['put', '/v1/phone-matches/:sourceActivityId', 'phoneClaimMatchResponseSchema'],
  ];
  for (const [method, path, schema] of expected) {
    const route = routes.find((item) => item.method === method && item.path === path);
    assert.ok(route, `${method.toUpperCase()} ${path} must remain registered`);
    assert.match(route.block, new RegExp(`response:\\{200:${schema}\\}`), `${method.toUpperCase()} ${path} must apply ${schema}`);
  }
});

test('mitigation partner claims validate the allowlisted work-order projection at runtime', async () => {
  const source = await readFile(appPath, 'utf8');
  const route = apiRoutes(source).find((item) => item.method === 'get' && item.path === '/v1/mitigation/claims');
  assert.ok(route);
  assert.match(route.block, /response:\{200:mitigationClaimPageResponseSchema\}/);
  assert.match(route.block, /shared_sections\s*@>\s*ARRAY\['work_order'\]/,
    'only claims with the explicitly shared work-order section may be projected');
});

test('role capability and access-policy writes compare the locked tenant policy version', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const cases = [
    ['/v1/agency/role-capabilities/:role', /UPDATE agency_role_capabilities[\s\S]*?WHERE agency_id=\$1 AND role=\$2 AND version=\$5/],
    ['/v1/agency/access-policies/:role', /UPDATE agency_access_policies[\s\S]*?WHERE agency_id=\$1 AND role=\$2 AND version=\$18/],
  ];
  for (const [path, predicate] of cases) {
    const route = routes.find((item) => item.method === 'patch' && item.path === path);
    assert.ok(route, `PATCH ${path} must remain registered`);
    assert.match(route.block, predicate, `PATCH ${path} must compare tenant, role, and expected version in SQL`);
    assert.match(route.block, /throw fail\(412,/);
  }
});

test('claim-note reads and mutations scope sensitive note text by the verified tenant', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const cases = [
    ['get', '/v1/claims/:claimId/notes', /FROM claim_notes n WHERE n\.agency_id=\$1 AND n\.claim_id=\$2/],
    ['post', '/v1/claims/:claimId/notes', /SELECT id FROM claims WHERE agency_id=\$1 AND id=\$2/],
    ['get', '/v1/claims/:claimId/notes/:noteId', /FROM claim_notes n WHERE n\.agency_id=\$1 AND n\.claim_id=\$2 AND n\.id=\$3/],
    ['patch', '/v1/claims/:claimId/notes/:noteId', /UPDATE claim_notes[\s\S]*?WHERE agency_id=\$1 AND claim_id=\$2 AND id=\$3 AND version=\$8/],
  ];
  for (const [method, path, predicate] of cases) {
    const route = routes.find((item) => item.method === method && item.path === path);
    assert.ok(route, `${method} ${path} must remain registered`);
    assert.match(route.block, predicate, `${method} ${path} must scope note operations to tenant and claim`);
  }
  const notesList=routes.find(route=>route.method==='get'&&route.path==='/v1/claims/:claimId/notes');
  assert.match(notesList.block,/lockClaimReadScopeForDocumentDownload\(db,request\.actor,claim\.id\)/,'claim note list holds verified claim/client scope until sensitive note rows are projected');
  const clientNotesList=routes.find(route=>route.method==='get'&&route.path==='/v1/clients/:clientId/notes');
  assert.ok(clientNotesList,'client note list must remain registered');
  assert.match(clientNotesList.block,/lockClientDocumentScope\(db,request\.actor,request\.params\.clientId\)/,'client note list holds verified client and role policy scope while projecting sensitive note text');
  assert.ok(clientNotesList.block.indexOf('lockClientDocumentScope')<clientNotesList.block.indexOf('FROM claim_notes n'),'client scope is retained before querying note content');
  assert.match(clientNotesList.block,/ORDER BY c\.id FOR SHARE OF c/,'client note list locks every linked claim in stable order');
  assert.match(clientNotesList.block,/FOR SHARE OF n,c,cl/,'note content and joined claim/client authorization rows remain locked during projection');
  assert.match(source,/async function validateClaimNoteReplay\([\s\S]*?lockClaimReadScopeForDocumentDownload\(db,request\.actor,claimId\)[\s\S]*?FOR SHARE OF n/,'note idempotency replay locks parent claim before projecting sensitive note text');
});

test('claim document list and detail bind metadata to the verified tenant and claim', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const list = routes.find((item) => item.method === 'get' && item.path === '/v1/claims/:claimId/documents');
  assert.ok(list);
  assert.match(list.block, /lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)/,
    'claim document list locks and revalidates claim/client scope before projecting document metadata');
  assert.ok(list.block.indexOf('lockClaimReadScopeForDocumentDownload')<list.block.indexOf('FROM documents d WHERE d.agency_id=\$1 AND d.claim_id=\$2'),
    'claim scope is held before reading the document page');
  assert.match(list.block, /agency_access_policies WHERE agency_id=\$1 AND role=\$2 FOR SHARE/,
    'claim document metadata retains the role visibility policy while it is projected');
  assert.match(list.block, /FROM documents d WHERE d\.agency_id=\$1 AND d\.claim_id=\$2/);
  assert.match(list.block, /FOR SHARE OF d/,
    'document classification and visibility cannot change during a metadata page read');
  const detail = routes.find((item) => item.method === 'get' && item.path === '/v1/claims/:claimId/documents/:documentId');
  assert.ok(detail);
  assert.match(detail.block, /WHERE d\.agency_id=\$1 AND d\.claim_id=\$2 AND d\.id=\$3/);
  assert.match(detail.block, /lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)/,
    'metadata detail locks and revalidates claim assignment/access-policy scope in the same transaction');
  assert.match(detail.block, /FOR SHARE OF d/,
    'document metadata cannot change classification or visibility while the detail response is projected');
  assert.match(detail.block, /canReadDocumentClassification\s*\(/);
  assert.match(detail.block, /canReadMortgageDocument\s*\(/);
});

test('email and phone association detail and writes serialize claim authorization', async () => {
  const source=await readFile(appPath,'utf8');
  const routes=apiRoutes(source);
  const associations=[
    {kind:'email',detail:'/v1/email-matches/:sourceMessageId',update:'/v1/email-matches/:sourceMessageId',row:'em'},
    {kind:'phone',detail:'/v1/phone-matches/:sourceActivityId',update:'/v1/phone-matches/:sourceActivityId',row:'pm'},
  ];
  for(const association of associations){
    const list=routes.find(route=>route.method==='get'&&route.path===`/v1/${association.kind}-matches`);
    assert.ok(list,`${association.kind} association list route remains registered`);
    assert.match(list.block,/lockCurrentAgencyCapability\(db,request\.actor,'claims\.read'\)/,`${association.kind} list holds claims.read during projection`);
    const detail=routes.find(route=>route.method==='get'&&route.path===association.detail);
    assert.ok(detail,`${association.kind} detail route remains registered`);
    assert.match(detail.block,/lockCurrentAgencyCapability\(db,request\.actor,'claims\.read'\)/,`${association.kind} detail holds claims.read during projection`);
    assert.match(detail.block,new RegExp(`FOR SHARE OF ${association.row}`),`${association.kind} detail holds its association row while projecting`);
    assert.match(detail.block,/lockClaimReadScopesInStableOrder\(db,request\.actor,\[probe\.claimId\]\)/,`${association.kind} detail locks and rechecks claim scope before locking the association row`);
    assert.ok(detail.block.indexOf('lockClaimReadScopesInStableOrder')<detail.block.indexOf(`FOR SHARE OF ${association.row}`),`${association.kind} detail must lock claim rows before the association to match FK cascade order`);
    const update=routes.find(route=>route.method==='put'&&route.path===association.update);
    assert.ok(update,`${association.kind} update route remains registered`);
    assert.match(update.block,/lockCurrentAgencyCapabilities\(db,request\.actor,\['claims\.read','claims\.write'\]\)/,`${association.kind} update holds both current claim capabilities`);
    assert.match(update.block,/FOR UPDATE/,`${association.kind} update serializes the association version`);
    assert.match(update.block,/lockClaimReadScopesInStableOrder\(db,request\.actor,\[probe\?\.claimId,request\.body\.claimId\]\)/,`${association.kind} update locks current and destination claim scopes in stable order before locking the association row`);
    assert.ok(update.block.indexOf('lockClaimReadScopesInStableOrder')<update.block.indexOf('FOR UPDATE'),`${association.kind} update must lock claim rows before the association to match FK cascade order`);
  }
  assert.match(source,/async function validateCommunicationMatchReplay\(db,request,operation\)[\s\S]*?lockCurrentAgencyCapabilities\(db,request\.actor,\['claims\.read','claims\.write'\]\)/,
    'email and phone idempotent retries recheck both current capabilities before projecting the association');
  const decision=routes.find(route=>route.method==='post'&&route.path==='/v1/approvals/:approvalId/decision');
  assert.ok(decision,'approval decision route remains registered');
  const emailLock=decision.block.indexOf(':email-match:${sourceMessageId}');
  const claimLock=decision.block.indexOf('lockClaimReadScopeForDocumentDownload(db,request.actor,probe.claimId)');
  const approvalRowLock=decision.block.indexOf('FOR UPDATE');
  assert.ok(emailLock>=0&&emailLock<claimLock&&claimLock<approvalRowLock,
    'email classification approval locks source, claim scope, then approval/association rows to match association writers and claim cascades');
  assert.match(source,/const lockClaimReadScopesInStableOrder[\s\S]*?\.sort\(\)/,'claim locks are acquired in a stable UUID order to avoid crossed-association deadlocks');
});

test('support grants expose only implemented JIT capabilities and enforce their base claim scope', async () => {
  const migrationPath = fileURLToPath(new URL('../db/migrations/168_support_grant_capability_boundaries.sql', import.meta.url));
  const [source, migration, domain] = await Promise.all([
    readFile(appPath, 'utf8'),
    readFile(migrationPath, 'utf8'),
    readFile(fileURLToPath(new URL('../../packages/ocs-domain/src/support-grants.js', import.meta.url)), 'utf8'),
  ]);
  assert.match(source, /const supportGrantCapabilities=\['claim\.read','claim\.activity\.read','claim\.documents\.read'\]/,
    'new requests and approvals may use only JIT capabilities with implemented sinks');
  assert.match(source, /const supportGrantResponseCapabilities=\[\.\.\.supportGrantCapabilities,'claim\.update'\]/,
    'legacy claim.update grants remain readable without making the capability requestable');
  assert.match(source, /if\(!hasSupportGrantBaseRead\(request\.body\.requestedCapabilities\)\)/,
    'request routes require claim.read with additive scopes');
  assert.match(source, /request\.body\.decision==='approved'&&!hasSupportGrantBaseRead\(request\.body\.approvedCapabilities\|\|\[\]\)/,
    'review routes require claim.read with additive scopes');
  assert.match(migration, /BEFORE INSERT OR UPDATE OF requested_capabilities,approved_capabilities/,
    'database writes enforce the capability boundary even if an API guard is bypassed');
  assert.match(migration, /claim\.update has no supported JIT sink/);
  assert.match(migration, /claim\.read is required for activity or document access/);
  assert.match(domain, /SUPPORT_GRANT_CAPABILITIES = Object\.freeze\(\['claim\.read', 'claim\.activity\.read', 'claim\.documents\.read'\]\)/);
});

test('shared claim authorization and task assignee resolution are agency-bound', async () => {
  const source = await readFile(appPath, 'utf8');
  assert.match(source, /const canReadClaimInMembershipScope[\s\S]*?WHERE c\.agency_id=\$5 AND c\.id=\$1/,
    'every claim-scope check must bind the verified actor agency');
  assert.match(source, /const getEligibleTaskAssignee = async \(db, agencyId, membershipId, region\)[\s\S]*?memberships WHERE agency_id=\$1 AND id=\$2 AND status='active'[\s\S]*?adjuster_licenses WHERE agency_id=\$1 AND membership_id=\$2/,
    'assignee membership and regional license must belong to the same tenant');
  assert.ok(source.includes("const getEligibleTaskAssigneeForClaim = async (db, agencyId, membershipId, claim) =>")
    && source.includes("const canReadTasks=role?.capabilities?.includes('tasks.read')===true;")
    && source.includes("access?.claimScope==='agency_wide'"),
    'task recipients must be able to read both tasks and the linked claim');
  assert.match(source, /app\.post\('\/v1\/tasks'[\s\S]*?getEligibleTaskAssigneeForClaim\(db,request\.actor\.agencyId/,
    'task creation must use its scope-aware assignee validator');
  assert.match(source, /app\.patch\('\/v1\/tasks\/\:taskId'[\s\S]*?getEligibleTaskAssigneeForClaim\(db,request\.actor\.agencyId/,
    'task reassignment must use its scope-aware assignee validator');
});

test('global audit feed is explicitly limited to the admin actor agency', async () => {
  const source = await readFile(appPath, 'utf8');
  const route = apiRoutes(source).find((item) => item.method === 'get' && item.path === '/v1/activity');
  assert.ok(route);
  assert.match(route.block, /FROM audit_events WHERE agency_id=\$1/);
  assert.match(route.block, /request\.actor\.agencyId/);
  assert.ok(route.permissions.includes('audit.read_all'));
});

test('report assignees retain normal claim scope and are not admitted by claim JIT', async () => {
  const source = await readFile(appPath, 'utf8');
  const route = apiRoutes(source).find((item) => item.method === 'get' && item.path === '/v1/reports/assignees');
  assert.ok(route);
  assert.ok(route.permissions.includes('claims.read'));
  assert.match(route.block, /FROM claims c JOIN clients cl/);
  assert.match(route.block, /c\.agency_id=\$1 AND c\.status<>'deleted' AND cl\.status<>'deleted'/);
  assert.match(route.block, /\$2::text='agency_admin' OR c\.assignee_membership_id=\$3 OR c\.created_by=\$4/);
  assert.match(route.block, /clientScopeSql\('cl',5,6,7,8\)/);
  assert.doesNotMatch(route.block, /platformSupportSessionHash|app_authorize_active_support_claim_read/);
  const supportRoutes = await readFile(supportReadRoutesPath, 'utf8');
  assert.doesNotMatch(supportRoutes, /reports\/assignees/);
});

test('agency support queue retains its own capability, tenant, and linked-claim scope', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source).filter((item) => item.path.startsWith('/v1/support-tickets'));
  assert.equal(routes.length, 14);
  const scopedTicketReader=source.match(/const readSupportTicketWithLockedClaimScope=.*?\n  };\n/s)?.[0];
  assert.ok(scopedTicketReader,'ticket reads and updates share one claim-scope revalidation helper');
  assert.match(scopedTicketReader,/agency_id=\$1 AND id=\$2/);
  assert.match(scopedTicketReader,/lockClaimReadScopeForDocumentDownload/);
  assert.match(scopedTicketReader,/FOR SHARE|FOR UPDATE/);
  for (const route of routes) {
    assert.ok(route.permissions.includes(route.method === 'get'||route.method==='patch' ? 'support.tickets.read' : 'support.tickets.write'));
    if(route.method==='patch')assert.ok(route.permissions.includes('support.tickets.write'));
    assert.doesNotMatch(route.block, /platformSupportSessionHash|app_authorize_active_support_claim_read/);
    if((route.path==='/v1/support-tickets/:ticketId'&&route.method==='get')||route.method==='patch')assert.match(route.block,/readSupportTicketWithLockedClaimScope/);
    else if(route.path.endsWith('/owners')){assert.match(route.block,/readSupportUpdateTarget/);assert.match(route.block,/lockSupportUpdateAuthority/);assert.ok(route.permissions.includes('support.tickets.assign'));}
    else if(route.path.includes('/update-write-intent')){assert.match(route.block,/resolveSupportUpdateWriteIntent/);if(route.method==='post')assert.ok(route.permissions.includes('support.tickets.read'));}
    else if(route.path.includes('/comments')||route.path.includes('/comment-write-intent')){assert.match(route.block,/supportComments\.(list|read|create|outcome)/);if(route.method==='post')assert.ok(route.permissions.includes('support.tickets.read'));}
    else if(route.path.includes('/creation-intent')){assert.match(route.block,/resolveSupportCreationIntent/);if(route.method==='post')assert.ok(route.permissions.includes('support.tickets.read'));}
    else assert.match(route.block, /agency_id=\$1/);
  }
  const list = routes.find((route) => route.method === 'get' && route.path === '/v1/support-tickets');
  assert.match(list.block, /linkedClaimScopeSql\('t',6,7,8\)/);
  const supportRoutes = await readFile(supportReadRoutesPath, 'utf8');
  assert.doesNotMatch(supportRoutes, /support-tickets/);
});

test('agency configuration readers keep tenant scope and their dedicated capabilities', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const expected = [
    ['/v1/agency/ai-policy', 'agency.access.manage'],
    ['/v1/agency/ai-policy/history', 'agency.access.manage'],
    ['/v1/agency/ai-usage', 'agency.access.manage'],
    ['/v1/agency/ai-usage/reconciliations', 'agency.access.manage'],
    ['/v1/agency/email-attachment-policy/history', 'agency.access.manage'],
    ['/v1/agency/welcome-template/history', 'claims.read'],
    ['/v1/agency/retention-policy-drafts', 'agency.access.manage'],
    ['/v1/agency/retention-policy-drafts/:draftId/preview', 'agency.access.manage'],
    ['/v1/agency/members', 'agency.access.manage'],
    ['/v1/agency/access-policies', 'agency.access.manage'],
    ['/v1/agency/role-capabilities', 'agency.access.manage'],
    ['/v1/agency/workflow-drafts', 'workflows.manage'],
    ['/v1/agency/workflow-drafts/:draftId', 'workflows.manage'],
    ['/v1/agency/document-template-drafts', 'documents.templates.manage'],
    ['/v1/agency/document-template-drafts/:draftId', 'documents.templates.manage'],
    ['/v1/agency/automation-rules', 'automations.manage'],
    ['/v1/agency/automation-rules/:ruleId', 'automations.manage'],
    ['/v1/agency/automation-preview-runs', 'automations.manage'],
  ];
  for (const [path, permission] of expected) {
    const route = routes.find((item) => item.method === 'get' && item.path === path);
    assert.ok(route, `GET ${path} remains registered`);
    assert.ok(route.permissions.includes(permission), `GET ${path} requires ${permission}`);
    assert.match(route.block, /agency_id=\$1/, `GET ${path} binds its SQL projection to the verified agency`);
    assert.doesNotMatch(route.block, /platformSupportSessionHash|app_authorize_active_support_claim_read/,
      `GET ${path} cannot inherit claim JIT`);
  }
  const attachmentMetadataEvaluation=routes.find((item)=>item.method==='post'&&item.path==='/v1/agency/email-attachment-policy/evaluate-demo');
  assert.ok(attachmentMetadataEvaluation,'POST /v1/agency/email-attachment-policy/evaluate-demo remains registered');
  assert.ok(attachmentMetadataEvaluation.permissions.includes('agency.access.manage'));
  assert.match(attachmentMetadataEvaluation.block,/runtime!=='local-development'/);
  assert.match(attachmentMetadataEvaluation.block,/agency_id=\$1/);
  const aiPolicyRestore=routes.find((item)=>item.method==='post'&&item.path==='/v1/agency/ai-policy/history/:version/restore');
  assert.ok(aiPolicyRestore,'POST /v1/agency/ai-policy/history/:version/restore remains registered');
  const emailPolicyRestore=routes.find((item)=>item.method==='post'&&item.path==='/v1/agency/email-attachment-policy/history/:version/restore');
  assert.ok(emailPolicyRestore,'POST /v1/agency/email-attachment-policy/history/:version/restore remains registered');
  assert.ok(aiPolicyRestore.permissions.includes('agency.access.manage'));
  assert.match(aiPolicyRestore.block,/request\.actor\.role!=='agency_admin'/);
  assert.match(aiPolicyRestore.block,/agency_id=\$1/);
  const cursorBinding = source.match(/function cursorBindingKey\(request, filters\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(cursorBinding, /request\.actor\.agencyId/);
  assert.match(cursorBinding, /request\.actor\.id/);
  assert.match(cursorBinding, /request\.actor\.role/);
  assert.match(cursorBinding, /request\.actor\.capabilities/);
  const supportRoutes = await readFile(supportReadRoutesPath, 'utf8');
  assert.doesNotMatch(supportRoutes, /\/v1\/agency\//,
    'agency settings and configuration reads are not admitted by the claim JIT allowlist');
});

test('financial source mirror stays read-only while reconciliation writes local annotations', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source).filter((item) => item.path.startsWith('/v1/finance/'));
  assert.deepEqual(routes.map(({ method, path }) => `${method} ${path}`).sort(), [
    'delete /v1/finance/source-rows/:sourceRowId/annotation',
    'get /v1/finance/claim-options',
    'get /v1/finance/source-rows',
    'get /v1/finance/source-rows/:sourceRowId/annotation-write-intents/:kind',
    'post /v1/finance/source-rows/:sourceRowId/annotation-write-intents/:kind/cancel',
    'put /v1/finance/source-rows/:sourceRowId/annotation',
  ]);
  const sourceRows = routes.find(({ method, path }) => method === 'get' && path === '/v1/finance/source-rows');
  assert.ok(sourceRows.permissions.includes('finance.read'));
  const financeReader = await readFile(new URL('../finance-read-context.js',import.meta.url),'utf8');
  assert.match(source,/import \{readFinanceContextPage,[^}]*\} from '.\/finance-read-context.js'/);
  assert.match(sourceRows.block,/tx\(request,async db=>\{\s*if\(!await lockCurrentAgencyCapability\(db,request.actor,'finance.read'\)\)throw fail\(403[\s\S]*?return readFinanceContextPage\(db,\{agencyId:request.actor.agencyId,/);
  assert.match(financeReader,/FROM finance_source_rows sr[\s\S]*?WHERE sr\.agency_id=\$1/);
  assert.doesNotMatch(financeReader,/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+[\w."]+/i);
  for (const route of routes.filter(r=>r.path.includes('annotation-write-intents'))) {
    assert.deepEqual(route.permissions,['finance.reconcile']);
    assert.ok(route.block.includes(route.method==='get'?'resolveFinanceAnnotationIntent(request,request.query)':'resolveFinanceAnnotationIntent(request,request.body,true)'));
  }
  assert.match(sourceRows.block, /financeSourceRowProjection/);
  assert.doesNotMatch(sourceRows.block, /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+finance_source_rows\b/i);
  assert.match(source, /true AS "isSynthetic",false AS "externalServices"/,
    'finance source mirror responses are marked synthetic with external services disabled');
  const claimOptions = routes.find(({ method, path }) => method === 'get' && path === '/v1/finance/claim-options');
  assert.ok(claimOptions.permissions.includes('finance.reconcile'));
  assert.match(claimOptions.block, /c\.agency_id=\$1 AND c\.status<>'deleted'/);
  const annotationWrites = routes.filter(({ method }) => method === 'put' || method === 'delete');
  for (const route of annotationWrites) {
    assert.ok(route.permissions.includes('finance.reconcile'));
    assert.match(route.block, /finance_reconciliation_annotations/);
    assert.doesNotMatch(route.block, /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+finance_source_rows\b/i);
  }
  const supportRoutes = await readFile(supportReadRoutesPath, 'utf8');
  assert.doesNotMatch(supportRoutes, /\/v1\/finance\//,
    'claim JIT does not grant access to financial rows or annotations');
});

test('operational queues preserve tenant and claim scope in their read projections', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const cases = [
    ['get', '/v1/email-matches', 'claims.read', /em\.agency_id=\$1[\s\S]*?\$7::uuid IS NULL OR em\.claim_id=\$7/],
    ['get', '/v1/phone-matches', 'claims.read', /pm\.agency_id=\$1[\s\S]*?\$7::uuid IS NULL OR pm\.claim_id=\$7/],
    ['get', '/v1/approvals', 'approvals.read', /FROM approval_requests WHERE agency_id=\$8[\s\S]*?readApprovalWithLockedClaimScope/],
    ['get', '/v1/tasks', 'tasks.read', /t\.agency_id=\$13[\s\S]*?claim_access\.claim_scope='agency_wide'/],
    ['get', '/v1/calendar/tasks', 'tasks.read', /t\.agency_id=\$14[\s\S]*?claim_access\.claim_scope='agency_wide'/],
    ['get', '/v1/calendar/events', 'calendar.read', /e\.agency_id=\$14[\s\S]*?claim_scope='agency_wide'/],
    ['get', '/v1/import-center/records', 'agency.access.manage', /isr\.agency_id=\$1[\s\S]*?clientScopeSql\('cl'/],
  ];
  for (const [method, path, permission, predicate] of cases) {
    const route = routes.find((item) => item.method === method && item.path === path);
    assert.ok(route, `${method.toUpperCase()} ${path} remains registered`);
    assert.ok(route.permissions.includes(permission), `${method.toUpperCase()} ${path} requires ${permission}`);
    assert.match(path==='/v1/import-center/records' ? await importLineageProjection(source,route) : route.block, predicate, `${method.toUpperCase()} ${path} preserves tenant/claim scope`);
  }
  const taskActivity = routes.find(({ method, path }) => method === 'get' && path === '/v1/tasks/:taskId/activity');
  assert.ok(taskActivity.permissions.includes('activity.read'));
  assert.match(taskActivity.block, /readTaskWithLockedClaimScope\(db,request\.actor,request\.params\.taskId\)/);
  assert.match(taskActivity.block, /e\.agency_id=\$5 AND e\.object_type='task'/);
  const taskDetail=routes.find(({method,path})=>method==='get'&&path==='/v1/tasks/:taskId');
  assert.match(taskDetail.block,/readTaskWithLockedClaimScope\(db,request\.actor,request\.params\.taskId\)/,'task detail holds claim and task access scope through projection');
  const taskList=routes.find(({method,path})=>method==='get'&&path==='/v1/tasks');
  assert.match(taskList.block,/task_scope,claim_scope FROM agency_access_policies WHERE agency_id=\$1 AND role=\$2 FOR SHARE/,'task pages retain the actor role policy for the whole projection');
  assert.match(taskList.block,/lockClaimReadScopesInStableOrder\(db,request\.actor,candidates\.map\(item=>item\.claimId\)\)/,'task pages lock candidate claim and client scopes in stable order');
  assert.match(taskList.block,/ORDER BY id FOR SHARE/,'task pages lock candidate tasks after their claims');
  assert.match(taskList.block,/const current=\(await db\.query\(`\$\{select\} \$\{fromWhere\} AND t\.id=ANY\(\$15::uuid\[\]\)/,'task pages re-evaluate current assignment and visibility before projecting candidates');
  assert.match(taskList.block,/while\(candidateHasMore&&items\.length<=pageSize\)/,'task pagination scans past candidates hidden by concurrent scope changes');
  const taskChecklist=routes.find(({method,path})=>method==='get'&&path==='/v1/tasks/:taskId/checklist');
  assert.ok(taskChecklist,'task checklist remains registered');
  assert.match(taskChecklist.block,/readTaskWithLockedClaimScope\(db,request\.actor,request\.params\.taskId\)/,'checklist list retains the authorized claim, task, and task-scope policy');
  assert.match(taskChecklist.block,/ORDER BY sort_order,created_at,id LIMIT \$7 FOR SHARE/,'checklist rows remain stable while their content is projected');
  const checklistItem=routes.find(({method,path})=>method==='get'&&path==='/v1/tasks/:taskId/checklist-items/:itemId');assert.ok(checklistItem.permissions.includes('tasks.read'));assert.match(checklistItem.block,/readTaskWithLockedClaimScope\(db,request.actor,request.params.taskId\)/);assert.match(checklistItem.block,/agency_id=\$1 AND task_id=\$2 AND id=\$3 FOR SHARE/);
  assert.match(source,/const readTaskWithLockedClaimScope=async[\s\S]*?task_scope AS "taskScope" FROM agency_access_policies WHERE agency_id=\$1 AND role=\$2 FOR SHARE[\s\S]*?const taskVisible=/,'task reads retain the task access policy while validating the locked task');
  assert.match(source,/const readTaskWithLockedClaimScope=async[\s\S]*?lockClaimReadScopeForDocumentDownload\(db,actor,probe\.claimId\)[\s\S]*?FOR SHARE[\s\S]*?task\.assigneeMembershipId!==probe\.assigneeMembershipId/,'task projections lock claim before task and reject concurrent task reassignment');
  assert.match(source,/async function lockTaskReadScopeForReplay\([\s\S]*?lockClaimReadScopeForReplay\(db,actor,probe\.claimId\)[\s\S]*?FOR SHARE OF t/,'task replays acquire claim before task row to preserve the same lock order');
  const associationSchemas = source.slice(source.indexOf('const emailClaimMatchResponseSchema'), source.indexOf('const approvalSelect'));
  assert.match(associationSchemas, /sourceMessageId[\s\S]*?claimId[\s\S]*?claimReference[\s\S]*?version/);
  assert.match(associationSchemas, /sourceActivityId[\s\S]*?claimId[\s\S]*?claimReference[\s\S]*?version/);
  assert.doesNotMatch(associationSchemas, /messageBody|attachment|phoneNumber|transcript|rawPayload/i,
    'email/phone association projections cannot return communication content');
  const supportRoutes = await readFile(supportReadRoutesPath, 'utf8');
  for (const path of ['/v1/approvals', '/v1/tasks', '/v1/calendar', '/v1/import-center']) {
    assert.doesNotMatch(supportRoutes, new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `${path} is not added to the claim support JIT allowlist`);
  }
});

test('import lineage redacts reversed customer references and snapshots from operator reads', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const importBatchCapabilities = source.match(/const importBatchCapabilities=operation=>([\s\S]*?);\n  const requireImportCapabilities/)?.[1] ?? '';
  assert.match(importBatchCapabilities, /agency\.access\.manage/);
  assert.match(importBatchCapabilities, /import-batch\.create[\s\S]*?clients\.write[\s\S]*?claims\.write/);
  assert.match(importBatchCapabilities, /operation==='import-batch\.decision'\|\|operation==='import-batch\.reverse'\?\['clients\.write','claims\.write'\]/);
  assert.match(source, /const validateImportBatchReplay=async\(db,request,response,operation\)=>\{\s*await requireImportCapabilities\(db,request,operation\)/,
    'import mutation replays retain the operation-specific current capabilities');
  for (const [method, path, operation] of [
    ['post','/v1/import-center/batches','import-batch.create'],
    ['post','/v1/import-center/batches/:batchId/reverse','import-batch.reverse'],
    ['post','/v1/import-center/batches/:batchId/submit','import-batch.submit'],
    ['post','/v1/import-center/batches/:batchId/cancel','import-batch.cancel'],
    ['post','/v1/import-center/batches/:batchId/decision','import-batch.decision'],
    ['get','/v1/import-center/batches','import-batch.list'],
    ['get','/v1/import-center/batches/:batchId','import-batch.read'],
  ]) {
    const route = routes.find((item) => item.method === method && item.path === path);
    assert.ok(route, `${method.toUpperCase()} ${path} remains registered`);
    assert.match(route.block, new RegExp(`requireImportCapabilities\\(db,request,'${operation}'\\)`),
      `${method.toUpperCase()} ${path} holds current import capabilities for its transaction`);
  }
  for (const [method,path] of [['post','/v1/import-center/preview'],['get','/v1/import-center/batches/:batchId/reversal-preview']]) {
    const route=routes.find((item)=>item.method===method&&item.path===path);
    assert.match(route?.block??'',/lockCurrentAgencyCapabilities\(db,request\.actor,\['agency\.access\.manage','clients\.read','claims\.read'\]\)/,
      `${method.toUpperCase()} ${path} retains admin, client, and claim reads through projection`);
  }
  const lineage = routes.find(({ method, path }) => method === 'get' && path === '/v1/import-center/records');
  assert.ok(lineage);
  for (const permission of ['agency.access.manage', 'clients.read', 'claims.read']) {
    assert.ok(lineage.permissions.includes(permission), `import lineage requires ${permission}`);
  }
  const projection = await importLineageProjection(source,lineage);
  const scoped = routes.find(r=>r.method==='get' && r.path==='/v1/import-center/lineage');
  assert.ok(scoped.block.includes('readImportRecordPage(request,true)'));
  assert.equal(await importLineageProjection(source,scoped),projection);
  const summaries = routes.find(r=>r.method==='get' && r.path==='/v1/import-center/batch-summaries');
  assert.match(summaries.block,/tx\(request,async db=>\{if\(!await lockCurrentAgencyCapabilities\(db,request.actor,importReaderCapabilities\)\)throw fail\(403[\s\S]*?readImportBatchSummaryRows\(db,\{agencyId:request.actor.agencyId/);
  assert.match(projection, /isr\.agency_id=\$1/);
  assert.match(projection, /clientScopeSql\('cl'/);
  assert.match(projection, /claim_scope='agency_wide'/);
  assert.match(projection, /b\.status='reversed' THEN 'Retirado en reversión'/);
  assert.match(projection, /b\.status='reversed' THEN 'Datos retirados en reversión'/);
  assert.doesNotMatch(projection, /claim_id_snapshot|client_id_snapshot/,
    'operator lineage responses do not expose retained historical client/claim IDs');

  const reversalPreview = routes.find(({ method, path }) => method === 'get'
    && path === '/v1/import-center/batches/:batchId/reversal-preview');
  assert.ok(reversalPreview);
  assert.match(reversalPreview.block, /import_batches WHERE agency_id=\$1 AND id=\$2/);
  assert.match(reversalPreview.block, /createdPolicyholderCount/);
  assert.doesNotMatch(reversalPreview.block, /clientName|claimNumber|email|phone/,
    'reversal preview reports counts and blockers, not customer contact or claim labels');

  const reverse = routes.find(({ method, path }) => method === 'post' && path === '/v1/import-center/batches/:batchId/reverse');
  assert.ok(reverse);
  assert.match(reverse.block, /request\.actor\.role!=='agency_admin'/,
    'only an agency administrator can reverse an applied import');
  assert.match(reverse.block, /If-Match version required/);
  assert.equal((reverse.block.match(/Import reversal is blocked; review the reversal preview for details\./g) ?? []).length, 2,
    'blocked reversals return a generic error for both the pre-lock and locked checks');
  assert.doesNotMatch(reverse.block, /check\.blockers\.join|lockedCheck\.blockers\.join/,
    'source-record identifiers and blocker details stay in the separately authorized preview response');
  const permissionsSource = await readFile(new URL('../../packages/ocs-domain/src/authorization.js', import.meta.url), 'utf8');
  const configurable = permissionsSource.match(/CONFIGURABLE_ROLE_CAPABILITIES[\s\S]*?Object\.freeze\(\[([\s\S]*?)\]\)/)?.[1] ?? '';
  assert.doesNotMatch(configurable, /agency\.access\.manage/,
    'agency access management cannot be delegated to non-admin roles');
});

test('client-facing record and document routes resolve parent clients within the verified agency', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const expected = [
    ['get', '/v1/clients/:clientId'],
    ['patch', '/v1/clients/:clientId'],
    ['delete', '/v1/clients/:clientId'],
    ['post', '/v1/properties'],
    ['post', '/v1/clients/:clientId/policy-documents'],
    ['post', '/v1/clients/:clientId/policy-documents/upload'],
  ];
  for (const [method, path] of expected) {
    const route = routes.find((item) => item.method === method && item.path === path);
    assert.ok(route, `${method} ${path} must remain registered`);
    assert.match(route.block, /FROM clients cl WHERE cl\.agency_id=\$1 AND cl\.id=\$2/,
      `${method} ${path} must bind its client to the verified agency`);
    assert.match(route.block, /clientScopeSql\('cl'/,
      `${method} ${path} must retain per-actor client visibility`);
  }
  const policyholderList=routes.find((item)=>item.method==='get'&&item.path==='/v1/clients/:clientId/policyholders');
  assert.ok(policyholderList,'client policyholder list remains registered');
  assert.match(policyholderList.block,/lockClientDocumentScope\(db,request\.actor,request\.params\.clientId\)/,
    'policyholder list retains client and role access scope before projecting names');
  assert.ok(policyholderList.block.indexOf('lockClientDocumentScope')<policyholderList.block.indexOf('SELECT ph.id'),
    'client scope is held before the policyholder page is read');
  assert.match(policyholderList.block,/ORDER BY ph\.display_name,ph\.id LIMIT \$6 FOR SHARE/,
    'policyholder names and lifecycle states remain stable while projected');
  const mortgageList=routes.find((item)=>item.method==='get'&&item.path==='/v1/clients/:clientId/mortgages');
  assert.ok(mortgageList,'client mortgage list remains registered');
  assert.match(mortgageList.block,/lockClientDocumentScope\(db,request\.actor,request\.params\.clientId\)/,
    'mortgage list retains client and role access scope before projecting addresses');
  assert.ok(mortgageList.block.indexOf('lockClientDocumentScope')<mortgageList.block.indexOf('SELECT ${mortgageProjection}'),
    'client scope is held before the mortgage page is read');
  assert.match(mortgageList.block,/LIMIT \$6 FOR SHARE OF m,p,cl/,
    'mortgage, property address, and parent client rows remain locked during projection');
  const policyDocumentList=routes.find((item)=>item.method==='get'&&item.path==='/v1/clients/:clientId/policy-documents');
  assert.ok(policyDocumentList,'client policy source document list remains registered');
  assert.match(policyDocumentList.block,/lockClientDocumentScope\(db,request\.actor,request\.params\.clientId\)/,
    'policy document list retains client and role access scope before projecting metadata');
  assert.ok(policyDocumentList.block.indexOf('lockClientDocumentScope')<policyDocumentList.block.indexOf('SELECT d.id'),
    'client scope is held before the policy document page is read');
  assert.match(policyDocumentList.block,/ORDER BY d\.created_at DESC,d\.id DESC LIMIT \$10 FOR SHARE OF d,cl/,
    'policy document and parent client rows remain locked during projection');
  assert.match(policyDocumentList.block,/SELECT c\.id FROM claims c WHERE c\.agency_id=\$1 AND c\.client_id=\$2 ORDER BY c\.id FOR SHARE OF c/,
    'claim-linked visibility for policy documents remains stable during projection');
});

test('global client and claim feeds constrain primary rows and linked policyholders to the verified agency', async () => {
  const routes = apiRoutes(await readFile(appPath, 'utf8'));
  const clients = routes.find((item) => item.method === 'get' && item.path === '/v1/clients');
  assert.ok(clients);
  assert.match(clients.block, /FROM clients cl WHERE cl\.status<>'deleted'[\s\S]*?cl\.agency_id=\$10/);
  const claims = routes.find((item) => item.method === 'get' && item.path === '/v1/claims');
  assert.ok(claims);
  assert.match(claims.block, /FROM claims c JOIN clients cl ON cl\.agency_id=c\.agency_id AND cl\.id=c\.client_id WHERE c\.agency_id=\$11/);
  assert.match(claims.block, /claim_policyholders cph WHERE cph\.agency_id=c\.agency_id AND cph\.claim_id=c\.id/);
});

test('all If-Match versions use the strict ETag parser', async () => {
  const source = await readFile(appPath, 'utf8');
  assert.match(source, /import \{ parseIfMatchPair, parseIfMatchVersion \} from '\.\/etag\.js'/);
  assert.equal(source.includes(`replaceAll('"','')`), false,
    'handlers must not accept unquoted numeric versions by stripping ETag quotes');
});

test('every document content writer uses the private storage guard', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const expectedWriters = [
    ['post', '/v1/claims/:claimId/document-template-artifacts/:draftId', 'storedPath=storageKey'],
    ['post', '/v1/clients/:clientId/policy-documents/upload', 'storedPath=relativeKey'],
    ['post', '/v1/clients/:clientId/policy-documents/:documentId/content', 'storedPath=relativeKey'],
    ['post', '/v1/claims/:claimId/documents/:documentId/content', 'storedPath=relativeKey'],
  ];
  for (const [method, path, compensationKey] of expectedWriters) {
    const route = routes.find((item) => item.method === method && item.path === path);
    assert.ok(route, `${method} ${path} must stay in the private storage writer inventory`);
    assert.match(route.block, /privateStorageAdapter\.write\s*\(/, `${method} ${path} must use the injected guarded private storage adapter`);
    const write = route.block.indexOf('privateStorageAdapter.write(');
    assert.ok(write > 0 && route.block.lastIndexOf(compensationKey, write) > 0,
      `${method} ${path} must record the exact cleanup key before a write that can partially persist and then reject`);
  }

  const claimExport = routes.find((item) => item.method === 'post' && item.path === '/v1/exports/claims');
  assert.ok(claimExport, 'claim CSV export must remain in the private storage writer inventory');
  const exportWrite = claimExport.block.indexOf('privateStorageAdapter.write(');
  assert.ok(exportWrite > 0 && claimExport.block.lastIndexOf('writtenExportPath=storageKey', exportWrite) > 0,
    'claim CSV export must record its exact cleanup key before a partial storage write can fail');
});

test('every lender projection stays behind mortgage visibility guards', async () => {
  const source = await readFile(appPath, 'utf8');
  const routes = apiRoutes(source);
  const route = (method, path) => {
    const found = routes.find((item) => item.method === method && item.path === path);
    assert.ok(found, `${method} ${path} must remain in the mortgage/document sink inventory`);
    return found;
  };

  const mortgageRoutes = routes.filter(({ path }) => path.endsWith('/mortgages') || path.includes('/mortgages/'));
  assert.deepEqual(mortgageRoutes.map(({ method, path }) => `${method} ${path}`), [
    'get /v1/clients/:clientId/mortgages',
    'get /v1/properties/:propertyId/mortgages',
    'post /v1/properties/:propertyId/mortgages',
    'get /v1/properties/:propertyId/mortgages/:mortgageId',
    'patch /v1/properties/:propertyId/mortgages/:mortgageId',
    'delete /v1/properties/:propertyId/mortgages/:mortgageId',
  ], 'review the guard contract when adding or removing a mortgage route');
  for (const route of mortgageRoutes) {
    assert.match(route.block, /canReadMortgageInScope\s*\(/, `${route.path} must enforce mortgage visibility`);
  }

  const projectedRoutes = routes.filter(({ block }) => /(?:SELECT|RETURNING)\s+\$\{mortgage(?:Projection|Returning)\}/.test(block));
  assert.equal(projectedRoutes.length, mortgageRoutes.length, 'raw mortgage projections belong only to the guarded mortgage routes');
  for (const route of projectedRoutes) {
    assert.match(route.block, /canReadMortgageInScope\s*\(/, `${route.path} exposes mortgage fields and must enforce mortgage visibility`);
  }

  const extractionTargets = route('get', '/v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply-targets');
  const mortgageTargetsQuery = extractionTargets.block.indexOf('m.lender_name AS "lenderName"');
  assert.ok(mortgageTargetsQuery >= 0, 'the extraction target mortgage projection remains explicitly inventoried');
  assert.match(extractionTargets.block, /mortgage_visibility='visible'/, 'the target projection must filter mortgage rows using the current role policy');
  assert.ok(extractionTargets.block.indexOf('lockCurrentAgencyCapabilities') >= 0
    && extractionTargets.block.indexOf('lockCurrentAgencyCapabilities') < mortgageTargetsQuery,
  'the role access-policy row is held before lender names are projected, serializing visibility revocation with the response');

  const extractionApply = route('post', '/v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply');
  const mortgageApplyGuard = extractionApply.block.indexOf('requireMortgageExtractionVisibility(db,request.actor,row.candidates,row.accepted_fields)');
  assert.ok(mortgageApplyGuard >= 0, 'applying mortgage candidates must recheck current role visibility');
  assert.ok(extractionApply.block.indexOf('lockCurrentAgencyCapabilities') >= 0
    && extractionApply.block.indexOf('lockCurrentAgencyCapabilities') < mortgageApplyGuard,
  'the current role policy remains locked through mortgage candidate application');
  const demoPolicySimulation=route('post','/v1/clients/:clientId/policy-documents/:documentId/simulate-demo-extraction');
  assert.ok(demoPolicySimulation.permissions.includes('clients.read')&&demoPolicySimulation.permissions.includes('documents.read')&&demoPolicySimulation.permissions.includes('documents.extract'));
  assert.match(demoPolicySimulation.block,/runtime!=='local-development'/);
  assert.match(demoPolicySimulation.block,/requireMortgageExtractionVisibility/);
  assert.match(demoPolicySimulation.block,/fileName!==SYNTHETIC_POLICY_SAMPLE\.fileName/);
  assert.match(demoPolicySimulation.block,/contentSha256!==fixtureSha256/);

  const policyDocumentRoutes = routes.filter(({ path }) => path.includes('/policy-documents/'));
  assert.ok(policyDocumentRoutes.length > 0);
  for (const route of policyDocumentRoutes) {
    if(route.path.includes('/extraction-draft-intent')){
      assert.match(route.block,/resolveManualDraftCreationIntent\(request,request\.headers\['idempotency-key'\]/);
      const start=source.indexOf('async function resolveManualDraftCreationIntent('),end=source.indexOf("  app.get('/v1/clients/:clientId/policy-documents/:documentId/extraction-draft-intent'",start),resolver=source.slice(start,end);
      assert.match(resolver,/lockCurrentAgencyCapabilities[\s\S]*lockPolicySourceClientScope[\s\S]*readableDocumentSql[\s\S]*validatePolicyExtractionReplay/,'both minimal outcome routes delegate to current source and Draft authorization');
      continue;
    }
    if (/extraction-drafts\/:draftId\/write-intent/.test(route.path)) {
      assert.match(route.block,/resolvePolicyDraftWriteIntent/);
      const start=source.indexOf('async function resolvePolicyDraftWriteIntent'),end=source.indexOf('\n  const ',start),resolver=source.slice(start,end);
      assert.match(resolver,/validatePolicyExtractionReplay/);
      const replayStart=source.indexOf('const validatePolicyExtractionReplay='),replay=source.slice(replayStart,start);
      assert.match(replay,/lockCurrentAgencyCapabilities[\s\S]*readableDocumentSql[\s\S]*requireMortgageExtractionVisibility/);
      continue;
    }
    if (/extraction-drafts/.test(route.path)) {
      assert.match(route.block, /requireMortgageExtractionVisibility|mortgage_visibility/, `${route.path} handles candidates that may contain lender details`);
      assert.match(route.block, /readableDocumentSql|canReadMortgageDocument/, `${route.path} must apply mortgage visibility to its source document`);
    }
    if (route.method === 'get' && !/extraction-drafts/.test(route.path)) {
      assert.match(route.block, /readableDocumentSql|canReadMortgageDocument/, `${route.path} must apply mortgage visibility to source-document reads`);
    }
  }

  const clientPolicyDocumentRoutes = routes.filter(({ path }) => path.startsWith('/v1/clients/:clientId/policy-documents'));
  assert.deepEqual(clientPolicyDocumentRoutes.map(({ method, path }) => `${method} ${path}`).sort(), [
    'get /v1/clients/:clientId/policy-documents',
    'get /v1/clients/:clientId/policy-documents/:documentId',
    'get /v1/clients/:clientId/policy-documents/:documentId/content',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-draft-intent',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply-targets',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/write-intent',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs/:jobId',
    'patch /v1/clients/:clientId/policy-documents/:documentId',
    'patch /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId',
    'post /v1/clients/:clientId/policy-documents',
    'post /v1/clients/:clientId/policy-documents/:documentId/content',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-draft-intent/cancel',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/review',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/submit',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/write-intent/cancel',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs/:jobId/cancel',
    'post /v1/clients/:clientId/policy-documents/:documentId/simulate-demo-extraction',
    'post /v1/clients/:clientId/policy-documents/upload',
  ], 'review every client policy-source read, content, extraction, and mutation route when adding/removing endpoints');
  const policySourceList = route('get', '/v1/clients/:clientId/policy-documents');
  assert.match(policySourceList.block, /d\.agency_id=\$1 AND d\.client_id=\$2/,
    'client policy-source metadata stays bound to the verified agency and requested client');
  assert.match(policySourceList.block, /d\.visibility_revision AS "visibilityRevision"/,
    'client policy-source rows must carry the visibility version required by archive/restore If-Match');
  assert.match(policySourceList.block, /readableDocumentSql\('d',\s*7\)/);
  assert.match(policySourceList.block, /clientScopeSql\(/);
  assert.match(policySourceList.block, /linkedClaimScopeSql\(/);
  const policySourceMetadataRead = route('get', '/v1/clients/:clientId/policy-documents/:documentId');
  assert.ok(policySourceMetadataRead.permissions.includes('clients.read'));
  assert.ok(policySourceMetadataRead.permissions.includes('documents.read'));
  assert.ok(policySourceMetadataRead.block.indexOf('lockCurrentAgencyCapabilities') < policySourceMetadataRead.block.indexOf('SELECT d.id'),
    'single policy-source metadata reads hold current capabilities before projecting fields');
  assert.match(policySourceMetadataRead.block, /lockPolicySourceClientScope\(/,
    'single policy-source reads retain the client and optional linked-claim authorization scope');
  assert.match(policySourceMetadataRead.block, /readableDocumentSql\(/);
  assert.match(policySourceMetadataRead.block, /linkedClaimScopeSql\(/);
  assert.match(policySourceMetadataRead.block, /canReadMortgageDocument\(/,
    'policy-source detail rechecks D13 Mortgage visibility before returning metadata');
  assert.match(policySourceMetadataRead.block, /cache-control','private, no-store/,
    'policy-source detail metadata is not cached across a visibility-policy change');
  const policySourceMetadataMutation = route('patch', '/v1/clients/:clientId/policy-documents/:documentId');
  assert.ok(policySourceMetadataMutation.permissions.includes('documents.write'));
  assert.match(policySourceMetadataMutation.block, /clientScopeSql\(/);
  assert.match(policySourceMetadataMutation.block, /readableDocumentSql\(/);
  assert.match(policySourceMetadataMutation.block, /linkedClaimScopeSql\(/);
  assert.match(policySourceMetadataMutation.block, /canWriteMortgageDocument\(/);
  assert.match(policySourceMetadataMutation.block, /If-Match content and visibility versions required/);
  assert.match(policySourceMetadataMutation.block, /Only internal unuploaded policy metadata or clean stored files can be archived\/restored; uploaded file details remain immutable/);
  const policySourceContent = route('get', '/v1/clients/:clientId/policy-documents/:documentId/content');
  assert.match(policySourceContent.block, /readableDocumentSql\(/);
  assert.match(policySourceContent.block, /canReadMortgageDocument\(/);
  const policyExtractionDraftDetail = route('get', '/v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId');
  assert.ok(policyExtractionDraftDetail.permissions.includes('clients.read'));
  assert.ok(policyExtractionDraftDetail.permissions.includes('documents.read'));
  assert.match(policyExtractionDraftDetail.block, /x\.agency_id=\$1 AND x\.client_id=\$2 AND x\.document_id=\$3 AND x\.id=\$4/);
  assert.match(policyExtractionDraftDetail.block, /created_by=\$11|x\.created_by=\$11/);
  assert.match(policyExtractionDraftDetail.block, /documents\.review_extraction/);
  for (const route of clientPolicyDocumentRoutes.filter(({ path }) => path.includes('/extraction-drafts'))) {
    if(route.path.includes('/write-intent')){assert.match(route.block,/resolvePolicyDraftWriteIntent/);continue;} // Shared resolver/replay and Mortgage guard chain is asserted above.
    assert.match(route.block, /requireMortgageExtractionVisibility|mortgage_visibility/,
      `${route.method} ${route.path} may expose mortgage candidates and must enforce their role policy`);
    assert.match(route.block, /readableDocumentSql|canReadMortgageDocument/,
      `${route.method} ${route.path} must re-check source-document visibility`);
  }

  const claimDocumentRoutes = routes.filter(({ path }) => path.startsWith('/v1/claims/:claimId/documents'));
  assert.deepEqual(claimDocumentRoutes.map(({ method, path }) => `${method} ${path}`), [
    'get /v1/claims/:claimId/documents',
    'get /v1/claims/:claimId/documents/:documentId',
    'get /v1/claims/:claimId/documents/:documentId/versions',
    'get /v1/claims/:claimId/documents/:documentId/versions/:artifactId/content',
    'get /v1/claims/:claimId/documents/:documentId/content',
    'put /v1/claims/:claimId/documents/:documentId/publication',
    'patch /v1/claims/:claimId/documents/:documentId',
    'post /v1/claims/:claimId/documents/:documentId/extraction-drafts',
    'post /v1/claims/:claimId/documents',
    'post /v1/claims/:claimId/documents/:documentId/content',
    'get /v1/claims/:claimId/documents/:documentId/content-upload-intent',
    'post /v1/claims/:claimId/documents/:documentId/content-upload-intent/cancel',
    'get /v1/claims/:claimId/documents/:documentId/version-creation-intent',
    'post /v1/claims/:claimId/documents/:documentId/version-creation-intent/cancel',
    'post /v1/claims/:claimId/documents/:documentId/versions',
  ], 'review mortgage/document visibility for every claim-document operation');
  for (const route of claimDocumentRoutes) {
    if(route.path.includes('/content-upload-intent')) {
      assert.match(route.block,/firstUploadIntent\(request,reply,/);
      const parentGuard=source.slice(source.indexOf('async function authorizeDocumentVersionIntent'),source.indexOf('async function verifyFirstUploadIntent'));
      const artifactGuard=source.slice(source.indexOf('async function verifyFirstUploadIntent'),source.indexOf('async function firstUploadIntent'));
      assert.match(parentGuard,/canReadClaimDocumentsInScope[\s\S]+canReadMortgageDocument[\s\S]+canReadDocumentClassification/);
      assert.match(artifactGuard,/document_version_metadata[\s\S]+canReadMortgageDocument[\s\S]+canReadDocumentClassification/);
      continue;
    }
    if(route.path.includes('/version-creation-intent')){assert.match(route.block,/resolveDocumentVersionCreationIntent/);const resolver=source.slice(source.indexOf('async function authorizeDocumentVersionIntent'),source.indexOf("app.get('/v1/claims/:claimId/documents/:documentId/version-creation-intent'"));assert.match(resolver,/canReadMortgageDocument[\s\S]*?canReadDocumentClassification/);assert.match(resolver,/document_version_metadata[\s\S]*?canReadMortgageDocument[\s\S]*?canReadDocumentClassification/);continue;}
    assert.match(route.block, /readableDocumentSql|canReadMortgageDocument|canWriteMortgageDocument/, `${route.method} ${route.path} must preserve mortgage/document visibility`);
  }
  const documentPublication=claimDocumentRoutes.find(({method,path})=>method==='put'&&path.endsWith('/publication'));
  assert.ok(documentPublication?.permissions.includes('documents.publish'));
  assert.ok(documentPublication?.permissions.includes('documents.read'),'publication returns visibility and recipient metadata, so it must honor documents.read');
  const claimExtractionRoutes=routes.filter(({path})=>path.includes('/v1/claims/:claimId/document-extraction-drafts')||path.includes('/v1/claims/:claimId/documents/:documentId/extraction-drafts'));
  const claimExtractionVisibleHelper=source.slice(source.indexOf('const claimDocExtractionVisible='),source.indexOf(';\n  const',source.indexOf('const claimDocExtractionVisible=')));
  assert.match(claimExtractionVisibleHelper,/x\.agency_id=\$1 AND x\.claim_id=\$2/,'claim extraction row lookup binds tenant and claim');
  assert.match(claimExtractionVisibleHelper,/requiredCapabilities=\[\]/,'shared extraction projection accepts operation-specific write requirements');
  assert.match(claimExtractionVisibleHelper,/\['claims\.read','documents\.read',\.\.\.requiredCapabilities\]/,'extraction projection locks required capabilities for both fresh writes and replays');
  assert.deepEqual(claimExtractionRoutes.map(({method,path})=>`${method} ${path}`).sort(),[
    'get /v1/claims/:claimId/document-extraction-drafts','get /v1/claims/:claimId/document-extraction-drafts/:draftId',
    'patch /v1/claims/:claimId/document-extraction-drafts/:draftId','post /v1/claims/:claimId/document-extraction-drafts/:draftId/apply','post /v1/claims/:claimId/document-extraction-drafts/:draftId/review',
    'post /v1/claims/:claimId/document-extraction-drafts/:draftId/submit','post /v1/claims/:claimId/documents/:documentId/extraction-drafts',
  ]);
  for(const route of claimExtractionRoutes){
    assert.match(route.block,/claimDocExtractionVisible|request\.actor\.agencyId/,'candidate extraction is tenant-scoped through the shared visibility guard');
    assert.match(route.block,/readableDocumentSql|requireMortgageExtractionVisibility|claimDocExtractionVisible/,'source documents and mortgage fields follow actor visibility through the shared source guard');
    assert.ok(route.permissions.includes('documents.read'));
    if(route.method!=='get'&&!route.path.endsWith('/documents/:documentId/extraction-drafts'))assert.match(route.block,/If-Match|reviewedBy|createdBy/,'writes use versions and independent human review');
  }
  const claimDraftCreate=claimExtractionRoutes.find(({method,path})=>method==='post'&&path.endsWith('/documents/:documentId/extraction-drafts'));
  assert.match(claimDraftCreate.block,/lockCurrentAgencyCapabilities\(db,request\.actor,\['claims\.read','documents\.read','documents\.extract'\]\)/,'fresh candidate creation retains documents.extract before reading its source');
  for(const route of claimExtractionRoutes.filter(({method,path})=>method==='patch'||path.endsWith('/submit'))){
    assert.match(route.block,/requiredCapabilities:\['documents\.extract'\]/,`${route.method} ${route.path} retains documents.extract for its fresh mutation and replay`);
  }
  const claimDraftReview=claimExtractionRoutes.find(({method,path})=>method==='post'&&path.endsWith('/review'));
  assert.match(claimDraftReview.block,/requiredCapabilities:\['documents\.review_extraction'\]/,'human review retains its dedicated capability for mutation and replay');
});

test('document sinks stay registered for portal, activity, dashboard, and workflow projections', async () => {
  const source = await readFile(appPath, 'utf8');
  const apiTests = await readFile(apiTestPath, 'utf8');
  const routes = apiRoutes(source);
  const route = (method, path) => {
    const found = routes.find((item) => item.method === method && item.path === path);
    assert.ok(found, `${method} ${path} must remain in the document-sink inventory`);
    return found;
  };

  const tenantDataSinkRoutes=routes
    .filter(({block,path})=>/\b(?:FROM|JOIN|UPDATE|INSERT\s+INTO)\s+(?:public\.)?(?:documents|audit_events|claim_document_extraction_drafts)\b/i.test(block)||path.includes('/document-extraction-drafts')||path.includes('/extraction-drafts')||/audit\(db,request,'agency\.(?:ai_policy|welcome_template|email_attachment_policy)\.updated'/.test(block))
    .map(({method,path})=>`${method} ${path}`)
    .sort();
  assert.equal(tenantDataSinkRoutes.length, 59, 'review the expected document, audit, and extraction sink count when routes change');
  assert.deepEqual(tenantDataSinkRoutes,[
    'get /v1/clients/:clientId/assets/:entity/:assetId/history',
    'get /v1/claims/:claimId/documents/:documentId/versions/:artifactId/content',

    'post /v1/claims/:claimId/documents/:documentId/versions',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/write-intent',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/write-intent/cancel',
    'delete /v1/policies/:policyId',
    'delete /v1/properties/:propertyId',
    'delete /v1/properties/:propertyId/mortgages/:mortgageId',
    'get /v1/activity',
    'get /v1/agency/audit-retention-inventory',
    'get /v1/agency/closure-assessment',
    'get /v1/claims/:claimId/activity',
    'get /v1/claims/:claimId/document-extraction-drafts',
    'get /v1/claims/:claimId/document-extraction-drafts/:draftId',
    'post /v1/claims/:claimId/document-extraction-drafts/:draftId/apply',
    'get /v1/claims/:claimId/documents',
    'get /v1/claims/:claimId/documents/:documentId',
    'get /v1/claims/:claimId/documents/:documentId/content',
    'get /v1/claims/:claimId/documents/:documentId/versions',
    'get /v1/clients/:clientId/activity',
    'get /v1/clients/:clientId/policy-documents',
    'get /v1/clients/:clientId/policy-documents/:documentId',
    'get /v1/clients/:clientId/policy-documents/:documentId/content',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply-targets',
    'get /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs',
    'get /v1/dashboard/summary',
    'get /v1/documents',
    'get /v1/portal/claims',
    'get /v1/portal/claims/:claimId/documents/:documentId/content',
    'get /v1/tasks/:taskId/activity',
    'patch /v1/agency/ai-policy',
    'patch /v1/agency/email-attachment-policy',
    'patch /v1/agency/welcome-template',
    'post /v1/agency/welcome-template/history/:version/restore',
    'post /v1/agency/ai-policy/history/:version/restore',
    'post /v1/agency/email-attachment-policy/history/:version/restore',
    'patch /v1/claims/:claimId',
    'patch /v1/claims/:claimId/document-extraction-drafts/:draftId',
    'patch /v1/claims/:claimId/documents/:documentId',
    'patch /v1/clients/:clientId/policy-documents/:documentId',
    'patch /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId',
    'post /v1/claims/:claimId/document-template-artifacts/:draftId',
    'post /v1/claims/:claimId/documents',
    'post /v1/claims/:claimId/documents/:documentId/content',
    'post /v1/claims/:claimId/documents/:documentId/extraction-drafts',
    'post /v1/claims/:claimId/document-extraction-drafts/:draftId/submit',
    'post /v1/claims/:claimId/document-extraction-drafts/:draftId/review',
    'post /v1/clients/:clientId/policy-documents',
    'post /v1/clients/:clientId/policy-documents/:documentId/content',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/review',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/submit',
    'post /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs',
    'post /v1/clients/:clientId/policy-documents/:documentId/simulate-demo-extraction',
    'post /v1/clients/:clientId/policy-documents/upload',
    'put /v1/claims/:claimId/documents/:documentId/publication',
  ].sort(), 'review every API route that reads or mutates document and audit-event rows');

  const globalActivity=route('get','/v1/activity');
  assert.ok(globalActivity.permissions.includes('audit.read_all'), 'global audit feed is admin-only');
  assert.match(globalActivity.block,/return tx\(request,async db=>/, 'global audit feed reads inside the transaction-local tenant RLS context');
  assert.match(globalActivity.block,/FROM audit_events/, 'global audit feed is part of the sensitive sink inventory');
  const clientActivity=route('get','/v1/clients/:clientId/activity');
  assert.match(clientActivity.block,/lockClientDocumentScope\(db,request\.actor,request\.params\.clientId\)/,'client activity locks the verified client before enumerating its claims');
  assert.match(clientActivity.block,/FROM claims c WHERE c\.agency_id=\$1 AND c\.client_id=\$2 ORDER BY c\.id FOR SHARE OF c/,'client activity stabilizes all linked claim assignments before projecting events');
  assert.ok(clientActivity.block.indexOf('FOR SHARE OF c')<clientActivity.block.indexOf('const candidates='),'client activity locks linked claims before reading candidate events');
  assert.match(clientActivity.block,/const lockSources=\[\['task','tasks'\],\['document','documents'\],\['claim_note','claim_notes'\],\['calendar_event','calendar_events'\]\]/,'client timeline locks every related entity type that controls event visibility');
  assert.match(clientActivity.block,/SELECT id FROM \$\{table\} WHERE agency_id=\$1 AND id=ANY\(\$2::uuid\[\]\) ORDER BY id FOR SHARE/,'client timeline locks source rows with tenant and allowlisted table scope');
  assert.match(clientActivity.block,/const current=\(await db\.query\(`\$\{select\} \$\{base\} ORDER BY e\.occurred_at DESC,e\.id DESC LIMIT \$9`/,'client timeline re-evaluates each locked candidate under current permissions before returning it');
  assert.match(clientActivity.block,/while\(candidateHasMore&&items\.length<=pageSize\)/,'client timeline scans further candidates when concurrent changes hide an earlier batch');
  assert.match(clientActivity.block,/items\.length>pageSize&&last\?encodeBoundCursor/,'client timeline cursor follows the last visible item returned to the caller');
  const taskActivity=route('get','/v1/tasks/:taskId/activity');
  assert.match(taskActivity.block,/readTaskWithLockedClaimScope\(db,request\.actor,request\.params\.taskId\)/,
    'task activity locks the current claim and task scope before reading audit events');
  assert.match(taskActivity.block,/e\.object_type='task' AND e\.object_id=\$1/,
    'task activity exposes only the authorized task event stream');
  const globalDocumentMetadata = route('get', '/v1/documents');
  assert.match(globalDocumentMetadata.block, /requirePermission\(request,reply,'documents\.read'\)/,
    'global document metadata requires the dedicated read capability');
  assert.match(globalDocumentMetadata.block, /readableDocumentSql\('d',\s*9\)/,
    'global document metadata enforces both classification and mortgage visibility');
  assert.match(globalDocumentMetadata.block, /d\.agency_id=\$1/,
    'global document metadata is explicitly tenant-bound');
  assert.match(globalDocumentMetadata.block, /c\.assignee_membership_id=\$10|c\.created_by=\$11/,
    'global document metadata follows the linked claim assignment/creator scope');
  assert.match(globalDocumentMetadata.block, /clientId:uuid/,
    'global document metadata accepts only a UUID client filter');
  assert.match(globalDocumentMetadata.block, /cl\.id=\$2/,
    'client-filtered documents remain within the joined tenant client');
  assert.match(globalDocumentMetadata.block, /claim_scope='agency_wide'/,
    'global document metadata checks the agency-wide claim-scope policy');
  assert.match(globalDocumentMetadata.block, /clientScopeSql\('cl',\s*12,\s*11,\s*10,\s*9\)/,
    'documents without a claim use the linked client visibility policy');
  assert.match(globalDocumentMetadata.block,/agency_access_policies WHERE agency_id=\$1 AND role=\$2 FOR SHARE/,
    'global document metadata stabilizes role visibility policy during projection');
  assert.match(globalDocumentMetadata.block,/lockClaimReadScopeForDocumentDownload\(db,request\.actor,item\.claimId\)/,
    'global document metadata holds claim/client scope before returning linked documents');
  assert.match(globalDocumentMetadata.block,/lockClientDocumentScope\(db,request\.actor,item\.clientId\)/,
    'global document metadata holds client scope before returning client-only documents');
  assert.match(globalDocumentMetadata.block,/SELECT id FROM documents WHERE agency_id=\$1 AND id=\$2 FOR SHARE/,
    'global document metadata keeps its selected row stable after locking its parent scope');
  assert.match(globalDocumentMetadata.block,/for\(let attempt=0;attempt<5;attempt\+\+\)/,
    'global document metadata repeats page selection when newly visible rows require scope locks');
  assert.match(globalDocumentMetadata.block,/Document list changed while access was being checked/,
    'global document metadata fails closed if a page cannot stabilize under concurrent changes');
  assert.match(globalDocumentMetadata.block, /LEFT JOIN claims c[\s\S]*?COALESCE\(c\.client_id,d\.client_id\)/,
    'global document metadata includes both claim-linked and client-only records');
  assert.match(globalDocumentMetadata.block, /d\.file_name AS "fileName"/);
  assert.doesNotMatch(globalDocumentMetadata.block, /d\.(?:content|storage_key|content_sha256)\b/,
    'global metadata listing cannot become a content or storage locator sink');

  const portalClaims = route('get', '/v1/portal/claims');
  assert.match(portalClaims.block, /listPortalClaims\s*\(/, 'portal list must pass document rows through the allowlisted projection');
  const portalDownload = route('get', '/v1/portal/claims/:claimId/documents/:documentId/content');
  for (const condition of [
    /d\.visibility='customer'/,
    /d\.classification='customer_shareable'/,
    /d\.scan_status='clean'/,
    /d\.status='available_internal'/,
    /cp\.policyholder_id=\$4/,
  ]) assert.match(portalDownload.block, condition, 'portal download must require explicit publication, clean scan, and matching policyholder');

  for (const [method, path] of [
    ['get', '/v1/dashboard/summary'],
    ['get', '/v1/clients/:clientId/activity'],
    ['get', '/v1/claims/:claimId/activity'],
  ]) {
    assert.match(route(method, path).block, /readableDocumentSql\s*\(/, `${path} must filter hidden document events`);
  }

  const workflowReadiness = route('get', '/v1/claims/:claimId/workflow');
  const claimActivity=route('get','/v1/claims/:claimId/activity');
  assert.match(claimActivity.block,/lockClaimReadScopeForDocumentDownload\(db,request\.actor,claim\.id\)/,'claim timeline holds verified claim/client scope through event projection');
  assert.ok(claimActivity.block.indexOf('lockClaimReadScopeForDocumentDownload')<claimActivity.block.indexOf('const rows='),'claim activity authorization is locked before selecting related events');
  assert.match(workflowReadiness.block, /workflowTransitionReadiness\s*\(/);
  assert.match(source, /SELECT d\.document_type FROM documents d WHERE d\.agency_id=\$1 AND d\.claim_id=\$2[\s\S]*?\$\{readableDocumentSql\('d',4\)\} FOR SHARE OF d/,
    'workflow readiness must bind tenant and claim, filter role visibility, and hold required document rows through the transition');

  const evidenceBySink = [
    ['global document metadata', 'document metadata remains internal and workflow requirements fail closed'],
    ['portal list/download', 'portal claims require a verified adapter identity and return only linked claims plus explicitly published documents'],
    ['claim/client activity', 'claim and client timelines enforce task and document visibility scopes'],
    ['policy-source extraction', 'policy extraction drafts persist per tenant with versioned human review and no automatic profile mutation'],
    ['claim document metadata/content', 'document download is role and tenant scoped, integrity checked, and audited'],
    ['mortgage document projections and dashboard activity', 'mortgage statement documents follow mortgage visibility across document APIs'],
    ['workflow readiness', 'mortgage-hidden roles cannot infer workflow readiness from a mortgage statement'],
    ['dashboard authorization', 'dashboard summary returns tenant scoped claims and only includes tasks when the actor can read them'],
  ];
  for (const [sink, title] of evidenceBySink) {
    assert.ok(apiTests.includes(`test('${title}'`), `${sink} must retain API-level negative/allowlist evidence: ${title}`);
  }

  const contentDownloads = routes.filter(({ method, path }) => method === 'get'
    && (path.includes('/documents/') || path.includes('/policy-documents/')) && path.endsWith('/content'));
  assert.deepEqual(contentDownloads.map(({ path }) => path).sort(), [
    '/v1/claims/:claimId/documents/:documentId/content',
    '/v1/claims/:claimId/documents/:documentId/versions/:artifactId/content',
    '/v1/clients/:clientId/policy-documents/:documentId/content',
    '/v1/mitigation/claims/:claimId/documents/:documentId/content',
    '/v1/portal/claims/:claimId/documents/:documentId/content',
  ], 'review every first-party document content download when adding or removing routes');
  const portalTrustGate=source.slice(source.indexOf("if (pathname.startsWith('/v1/portal/'))"),source.indexOf('    let actor;',source.indexOf("if (pathname.startsWith('/v1/portal/'))")));
  assert.match(portalTrustGate,/normalizePortalIdentity\(await resolvePortalIdentity\(request\)\)/,
    'portal document access resolves a verified policyholder identity');
  assert.match(portalTrustGate,/if \(!portalIdentity\)[\s\S]*?code\(401\)/,
    'portal document requests fail closed without a verified identity');
  for (const download of contentDownloads.filter(({ path }) => !path.startsWith('/v1/portal/')&&!path.startsWith('/v1/mitigation/'))) {
    assert.ok(download.permissions.includes('documents.read'), `${download.path} must require the document read capability`);
  }
  const partnerDownload=route('get','/v1/mitigation/claims/:claimId/documents/:documentId/content'),partnerService=await readFile(new URL('../mitigation-document-publications.js',import.meta.url),'utf8');
  assert.match(partnerDownload.block,/partnerDocuments.content\(request\)/);assert.match(source,/readContent:options=>readPrivateDocumentContent\(\{root:documentRoot/);assert.match(partnerService,/await readContent\(\{storageKey:row.storageKey,expectedSha256:row.contentSha256,expectedSize:row.byteSize\}\)/);assert.match(partnerService,/g.share_version=cp.version/);assert.match(partnerService,/g.document_version=d.content_version/);assert.match(partnerService,/g.document_visibility_revision=d.visibility_revision/);assert.match(partnerService,/d.classification='customer_shareable'/);assert.match(partnerService,/d.document_type NOT IN \('mortgage_statement','policy_source','generated_template'\)/);assert.match(partnerService,/current dedicated mitigation session/);assert.match(partnerService,/attachment; filename=/);assert.match(partnerDownload.block,/mitigationDocumentDisposition\(file.fileName\)/);assert.match(partnerDownload.block,/content-type',file.mediaType/);assert.match(partnerDownload.block,/private, no-store/);assert.match(partnerDownload.block,/nosniff/);
  for (const download of contentDownloads.filter(r=>r!==partnerDownload)) {
    assert.match(download.block, /readPrivateDocumentContent\s*\(/, `${download.path} must verify private stored content before returning bytes`);
    assert.match(download.block, /content-type['"],(?:document|artifact)\.mediaType/, `${download.path} must use the verified registered media type`);
    assert.match(download.block, /content-disposition['"],[^\n]*attachment/, `${download.path} must return document bytes as an attachment`);
    assert.match(download.block, /cache-control['"],\s*['"]private, no-store['"]/, `${download.path} must disable caching`);
    assert.match(download.block, /x-content-type-options['"],\s*['"]nosniff['"]/, `${download.path} must disable MIME sniffing`);
  }
  const claimExportDownload = route('get', '/v1/exports/:exportId/content');
  assert.ok(claimExportDownload.permissions.includes('claims.read'), 'CSV exports require current claim-read capability');
  assert.match(claimExportDownload.block, /created_by=\$2/, 'a CSV export can be downloaded only by its creator');
  assert.match(claimExportDownload.block, /status!=='ready'[\s\S]*?expiresAt/, 'CSV exports must be ready and unexpired');
  assert.match(claimExportDownload.block, /claimExportVisibleIds\(db,request\.actor,item\.claimIds\)/, 'every exported claim must remain visible at download time');
  assert.match(claimExportDownload.block, /readPrivateDocumentContent\(/, 'CSV bytes must be read through the integrity-verified private storage boundary');
  assert.match(claimExportDownload.block, /content-type['"],['"]text\/csv; charset=utf-8['"]/, 'CSV uses a fixed download content type');
  assert.match(claimExportDownload.block, /content-disposition['"],`attachment; filename="ocs-claims-/);
  assert.match(claimExportDownload.block, /cache-control['"],['"]private, no-store['"]/, 'CSV downloads must not be cached');
  assert.match(claimExportDownload.block, /x-content-type-options['"],['"]nosniff['"]/, 'CSV downloads must disable MIME sniffing');

  const templatePdf = route('post', '/v1/agency/document-template-drafts/:draftId/generate-demo-pdf');
  assert.ok(templatePdf.permissions.includes('documents.templates.manage'), 'demo PDFs require the agency template-management capability');
  assert.match(templatePdf.block, /agency_id=\$1 AND id=\$2/, 'demo PDF template reads are tenant-bound');
  assert.match(templatePdf.block, /draft\.status!=='draft'/, 'archived templates cannot generate new PDF artifacts');
  assert.match(templatePdf.block, /DOCUMENT_TEMPLATE_PREVIEW_CONTEXT/, 'generated PDF values come from the fixed synthetic context');
  assert.match(templatePdf.block, /content-type','application\/pdf'/, 'demo PDF response declares PDF content');
  assert.match(templatePdf.block, /cache-control','private, no-store'/, 'demo PDF responses must not be cached');
  assert.match(templatePdf.block, /x-content-type-options','nosniff'/, 'demo PDF responses must disable MIME sniffing');
  assert.match(templatePdf.block, /x-ocs-artifact-mode','synthetic-demo'/, 'demo PDF output is visibly marked synthetic');

  const claimContentDownload=route('get','/v1/claims/:claimId/documents/:documentId/content');
  assert.match(claimContentDownload.block,/lockClaimReadScopeForDocumentDownload\(/,
    'claim downloads must retain claim/client authorization scope while private bytes are read');
  assert.ok(claimContentDownload.block.indexOf('lockClaimReadScopeForDocumentDownload')<claimContentDownload.block.indexOf('SELECT d.id,d.claim_id AS "claimId"'),
    'claim content download must lock the authorized claim/client scope before locking the document row');
  assert.ok(claimContentDownload.block.indexOf('SELECT d.id,d.claim_id AS "claimId"')<claimContentDownload.block.indexOf('FOR SHARE OF d'),
    'claim content download must acquire its document lock only after claim scope authorization');
  assert.match(source,/const lockClaimReadScopeForDocumentDownload = async[\s\S]*?FOR SHARE OF c,cl/,
    'the claim download scope helper must serialize revocation by reassignment or client deactivation');
  const policyExtractionTargets=route('get','/v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply-targets');
  assert.match(policyExtractionTargets.block,/lockClientDocumentScope\(db,request\.actor,parent\.clientId,parent\.claimId\)/,
    'policy extraction target projections must lock the source client and linked claim before returning records');
  assert.ok(policyExtractionTargets.block.indexOf('lockClientDocumentScope')<policyExtractionTargets.block.indexOf('const source='),
    'policy extraction targets must authorize and lock the parent scope before reading candidate and target projections');
  assert.match(policyExtractionTargets.block,/FOR SHARE OF d,cl,doc/,
    'policy extraction target projections keep the approved draft and source document stable while building the response');
  const policyExtractionApply=route('post','/v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply');
  assert.match(policyExtractionApply.block,/lockClientDocumentScope\(db,request\.actor,parent\.clientId,parent\.claimId\)/,
    'policy extraction application must lock its client and linked claim before locking draft and source records');
  assert.ok(policyExtractionApply.block.indexOf('lockClientDocumentScope')<policyExtractionApply.block.indexOf('const row='),
    'policy extraction application uses the same parent-first lock order as its target projection');
  assert.match(policyExtractionApply.block,/doc\.claim_id IS NOT DISTINCT FROM \$10::uuid/,
    'policy extraction application must reject source claim reassociation between the scope probe and row lock');
  assert.match(source,/SELECT app_authorize_active_support_claim_read\(\$1,\$2,\$3,'claim\.documents\.read'\)/,
    'support claim document reads must have a separately approved JIT capability');
  const claimDocumentMetadataUpdate=route('patch','/v1/claims/:claimId/documents/:documentId');
  assert.match(claimDocumentMetadataUpdate.block,/lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)/,
    'claim document metadata writes must hold the claim/client scope while authorizing and mutating');
  assert.ok(claimDocumentMetadataUpdate.block.indexOf('lockClaimReadScopeForDocumentDownload')<claimDocumentMetadataUpdate.block.indexOf('FOR UPDATE'),
    'claim document metadata writes must lock the authorized claim/client before the document row');
  const claimDocumentCreate=route('post','/v1/claims/:claimId/documents');
  assert.match(claimDocumentCreate.block,/lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)/,
    'claim document registration must hold the claim/client scope before creating metadata');
  const claimDocumentUpload=route('post','/v1/claims/:claimId/documents/:documentId/content');
  assert.match(claimDocumentUpload.block,/lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)/,
    'claim document upload must hold the claim/client scope before locking the document row');
  assert.ok(claimDocumentUpload.block.indexOf('lockClaimReadScopeForDocumentDownload')<claimDocumentUpload.block.indexOf('FOR UPDATE OF d'),
    'claim document upload must lock the authorized claim/client before the document row');
  for(const path of ['/v1/claims/:claimId/documents','/v1/claims/:claimId/documents/:documentId','/v1/claims/:claimId/documents/:documentId/content']){
    assert.match(route('get',path).block,/canReadClaimDocumentsInScope\(/,`${path} must enforce the claim document grant independently`);
  }

  const policyContentDownload=route('get','/v1/clients/:clientId/policy-documents/:documentId/content');
  assert.match(policyContentDownload.block,/lockClientDocumentScope\(/,
    'policy downloads must retain claim-based client authorization while private bytes are read');
  assert.match(source,/const lockClientDocumentScope = async[\s\S]*?FROM claims c[\s\S]*?FOR SHARE/,
    'the policy download scope helper must lock the claim that grants client access');
  assert.match(source,/const lockClientDocumentScope = async[\s\S]*?FROM clients WHERE agency_id=\$1 AND id=\$2 AND status<>'deleted' FOR SHARE/,
    'the policy download scope helper must retain the client row until verified bytes are read');
  const policyMetadataCreate=route('post','/v1/clients/:clientId/policy-documents');
  assert.match(policyMetadataCreate.block,/lockClientDocumentScope\(db,request.actor,client.id,claimId\)/,
    'policy metadata creation must retain its client and optional claim authorization scope');
  const oneShotPolicyUpload=route('post','/v1/clients/:clientId/policy-documents/upload');
  assert.match(oneShotPolicyUpload.block,/lockClientDocumentScope\(db,request.actor,client.id\)/,
    'one-shot policy uploads must retain client authorization while private bytes are written');
  const documentStateMutators=[
    ['put','/v1/claims/:claimId/documents/:documentId/publication',/FOR UPDATE/],
    ['patch','/v1/claims/:claimId/documents/:documentId',/FOR UPDATE/],
    ['post','/v1/claims/:claimId/documents/:documentId/content',/FOR UPDATE/],
    ['patch','/v1/clients/:clientId/policy-documents/:documentId',/FOR UPDATE OF d,cl/],
    ['post','/v1/clients/:clientId/policy-documents/:documentId/content',/FOR UPDATE OF d,cl/],
    ['post','/v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply',/FOR UPDATE OF d,cl,doc/],
  ];
  for(const [method,path,lock] of documentStateMutators){
    assert.match(route(method,path).block,lock,`${method.toUpperCase()} ${path} must serialize changes against private-content downloads`);
  }
  const documentPublication=route('put','/v1/claims/:claimId/documents/:documentId/publication');
  assert.match(documentPublication.block,/lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)/,
    'document publication must retain the verified claim/client authorization scope through its mutation');
  assert.ok(documentPublication.block.indexOf('lockClaimReadScopeForDocumentDownload')<documentPublication.block.indexOf('FOR UPDATE'),
    'document publication must lock claim authorization before taking the document mutation lock');
  assert.match(source, /const readPrivateDocumentContent = async \(options\) =>[\s\S]*readPrivateStorageObjectVerified\(\{adapter:privateStorageAdapter[\s\S]*expectedSize:options\.expectedSize\}/,
    'document reads must use the injected adapter and shared integrity verifier; only explicit test injection may override it');

  const documentReceive = route('post', '/v1/claims/:claimId/documents/:documentId/content');
  const policyDocumentReceive = route('post', '/v1/clients/:clientId/policy-documents/:documentId/content');
  for(const writer of [documentReceive,policyDocumentReceive]){
    assert.ok(writer.permissions.includes('documents.write'));
    assert.ok(writer.permissions.includes('documents.read'),'an existing document upload returns its metadata projection and requires documents.read');
  }
  assert.match(documentReceive.block, /Only PDF, JPEG, and PNG files with matching file signatures are accepted/);
  assert.match(documentReceive.block, /idempotentTx\(request,'document\.content\.receive'/);
  assert.match(documentReceive.block, /privateStorageAdapter\.write\(\{storageKey:relativeKey,bytes:content\}\)/);
  assert.match(documentReceive.block, /status='quarantined',scan_status='pending'/);
});

test('registered API input validators match OpenAPI paths, queries, and JSON bodies', async () => {
  const { buildApp } = await import('../app.js');
  const routes = [];
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'local-development';
  const app = await buildApp({ pool: {}, observeRoute: (route) => routes.push(route) });
  try {
    await app.ready();
    const contract = parseYaml(await readFile(openApiPath, 'utf8'));
    const resolve = (value) => {
      let current = value;
      let depth = 0;
      while (current?.$ref?.startsWith('#/components/') && depth++ < 20) {
        current = current.$ref.slice(2).split('/').reduce((item, key) =>
          item?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], contract);
      }
      return current;
    };
    const schemaFields = (schema, depth = 0) => {
      const current = resolve(schema);
      if (!current || depth > 20) return { properties: [], required: [] };
      const inherited = (current.allOf ?? []).map((item) => schemaFields(item, depth + 1));
      const alternatives = (current.anyOf ?? current.oneOf ?? []).map((item) => schemaFields(item, depth + 1));
      const commonRequired = alternatives.length ? alternatives.map((item) => item.required).reduce((common, required) => common.filter((name) => required.includes(name))) : [];
      return {
        properties: [...new Set([...inherited.flatMap((item) => item.properties), ...alternatives.flatMap((item) => item.properties), ...Object.keys(current.properties ?? {})])].sort(),
        required: [...new Set([...inherited.flatMap((item) => item.required), ...commonRequired, ...(current.required ?? [])])].sort(),
      };
    };
    const effectiveSchema = (schema, depth = 0) => {
      const current = resolve(schema) ?? {};
      if (depth > 20 || !current.allOf) return current;
      const parts = current.allOf.map((part) => effectiveSchema(part, depth + 1));
      return {
        ...Object.assign({}, ...parts),
        ...current,
        properties: Object.assign({}, ...parts.map((part) => part.properties ?? {}), current.properties ?? {}),
        required: [...new Set([...parts.flatMap((part) => part.required ?? []), ...(current.required ?? [])])],
      };
    };
    const schemaTypes = (schema) => {
      const current = effectiveSchema(schema);
      if (current.type !== undefined) return new Set(Array.isArray(current.type) ? current.type : [current.type]);
      const alternatives = current.anyOf ?? current.oneOf;
      if (alternatives?.every((part) => effectiveSchema(part).type !== undefined)) {
        return new Set(alternatives.flatMap((part) => {
          const type = effectiveSchema(part).type;
          return Array.isArray(type) ? type : [type];
        }));
      }
      return null;
    };
    const assertContractCoversRuntimeSchema = (runtimeSchema, contractSchema, label, depth = 0) => {
      const runtime = effectiveSchema(runtimeSchema);
      const documented = effectiveSchema(contractSchema);
      if (depth > 20) return;
      const runtimeTypes = schemaTypes(runtime);
      const contractTypes = schemaTypes(documented);
      if (runtimeTypes) {
        assert.ok(contractTypes && [...contractTypes].every((type) => runtimeTypes.has(type)), `${label} must not document unsupported types`);
      }
      for (const key of ['format', 'pattern', 'const']) {
        if (runtime[key] !== undefined) assert.equal(documented[key], runtime[key], `${label} ${key}`);
      }
      for (const key of ['minLength', 'minimum', 'minItems', 'minProperties']) {
        if (runtime[key] !== undefined) assert.ok(documented[key] !== undefined && documented[key] >= runtime[key], `${label} ${key} must be at least as restrictive`);
      }
      for (const key of ['maxLength', 'maximum', 'maxItems', 'maxProperties']) {
        if (runtime[key] !== undefined) assert.ok(documented[key] !== undefined && documented[key] <= runtime[key], `${label} ${key} must be at least as restrictive`);
      }
      if (runtime.uniqueItems === true) assert.equal(documented.uniqueItems, true, `${label} must preserve uniqueItems`);
      if (runtime.enum) assert.ok(documented.enum && documented.enum.every((value) => runtime.enum.includes(value)), `${label} enum must be within the runtime allowlist`);
      if (runtime.additionalProperties === false) assert.equal(documented.additionalProperties, false, `${label} must reject unrecognized properties`);
      for (const name of runtime.required ?? []) assert.ok(documented.required?.includes(name), `${label} must document required field ${name}`);
      if (runtime.propertyNames) {
        assert.ok(documented.propertyNames, `${label} must constrain property names`);
        assertContractCoversRuntimeSchema(runtime.propertyNames, documented.propertyNames, `${label} property name`, depth + 1);
      }
      if (runtime.additionalProperties && typeof runtime.additionalProperties === 'object') {
        assert.ok(documented.additionalProperties && typeof documented.additionalProperties === 'object', `${label} must constrain additional property values`);
        assertContractCoversRuntimeSchema(runtime.additionalProperties, documented.additionalProperties, `${label} additional property`, depth + 1);
      }
      if (runtime.properties) {
        assert.ok(documented.properties, `${label} must document its properties`);
        for (const [name, child] of Object.entries(runtime.properties)) {
          assert.ok(Object.hasOwn(documented.properties, name), `${label}.${name} must be documented`);
          assertContractCoversRuntimeSchema(child, documented.properties[name], `${label}.${name}`, depth + 1);
        }
      }
      if (runtime.items) {
        assert.ok(documented.items, `${label} must document its item schema`);
        assertContractCoversRuntimeSchema(runtime.items, documented.items, `${label}[]`, depth + 1);
      }
      if((runtime.oneOf||runtime.anyOf)&&label.includes('POST /v1/auth/portal/login')){
        const alternatives=runtime.oneOf??runtime.anyOf;const documentedAlternatives=documented.oneOf??documented.anyOf;
        assert.ok(Array.isArray(documentedAlternatives),`${label} must document its alternatives`);
        for(const alternative of alternatives){
          const discriminator=resolve(alternative)?.properties?.method?.const;
          const matching=documentedAlternatives.find((candidate)=>resolve(candidate)?.properties?.method?.const===discriminator);
          assert.ok(matching,`${label} must document the ${discriminator} alternative`);
          assertContractCoversRuntimeSchema(alternative,matching,`${label}.${discriminator}`,depth+1);
        }
      }
    };
    const parameterSchemaShape = (schema) => {
      const current = resolve(schema) ?? {};
      const alternatives = current.anyOf ?? current.oneOf;
      const unionTypes = alternatives?.every((item) => Object.keys(resolve(item) ?? {}).every((key) => key === 'type'))
        ? [...new Set(alternatives.flatMap((item) => Array.isArray(resolve(item)?.type) ? resolve(item).type : [resolve(item)?.type]).filter(Boolean))].sort()
        : null;
      const shape = {};
      const type = unionTypes ?? current.type;
      if (type !== undefined) shape.type = Array.isArray(type) ? [...type].sort() : type;
      for (const key of ['format', 'pattern', 'minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'maxItems', 'uniqueItems', 'enum', 'const']) {
        if (current[key] !== undefined) shape[key] = Array.isArray(current[key]) ? [...current[key]].sort() : current[key];
      }
      return shape;
    };
    for (const route of routes.filter(({ url, method }) => url.startsWith('/v1/') && method !== 'HEAD')) {
      const path = route.url.slice(3).replace(/:([^/]+)/g, '{$1}');
      const pathItem = contract.paths[path];
      const operation = pathItem?.[route.method.toLowerCase()];
      assert.ok(operation, `${route.method} ${route.url} must have an OpenAPI operation`);
      const parameterMap = new Map();
      for (const parameter of [...(pathItem.parameters ?? []), ...(operation.parameters ?? [])].map(resolve)) {
        parameterMap.set(`${parameter?.in}:${parameter?.name}`, parameter);
      }
      const parameters = [...parameterMap.values()];
      const names = (location) => parameters.filter((item) => item?.in === location).map((item) => item.name).sort();
      const runtimePath = [...route.url.matchAll(/:([^/]+)/g)].map((item) => item[1]).sort();
      const runtimeQuery = Object.keys(route.schema?.querystring?.properties ?? {}).sort();
      assert.deepEqual(names('path'), runtimePath, `${route.method} ${route.url} path parameters`);
      assert.deepEqual(names('query'), runtimeQuery, `${route.method} ${route.url} query parameters`);
      for (const [location, properties, requiredNames] of [
        ['path', route.schema?.params?.properties ?? {}, new Set(route.schema?.params?.required ?? [])],
        ['query', route.schema?.querystring?.properties ?? {}, new Set(route.schema?.querystring?.required ?? [])],
      ]) {
        for (const [name, schema] of Object.entries(properties)) {
          const parameter = parameters.find((item) => item?.in === location && item.name === name);
          assert.deepEqual(parameterSchemaShape(parameter.schema), parameterSchemaShape(schema),
            `${route.method} ${route.url} ${location} parameter ${name} validation`);
          assert.equal(parameter.required === true, requiredNames.has(name),
            `${route.method} ${route.url} ${location} parameter ${name} requiredness`);
        }
      }

      if (route.schema?.body) {
        const requestBody = resolve(operation.requestBody);
        const media = Object.values(requestBody?.content ?? {}).map(resolve).find((item) => item?.schema);
        assert.ok(media, `${route.method} ${route.url} must document its request body`);
        assert.deepEqual(schemaFields(media.schema), schemaFields(route.schema.body), `${route.method} ${route.url} body schema`);
        assertContractCoversRuntimeSchema(route.schema.body, media.schema, `${route.method} ${route.url} body`);
      }
    }
  } finally {
    await app.close();
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
});

test('Client Claim creation recovery exposes a closed three-field identity DTO with separate lookup and fence authority',async()=>{
 const doc=parseYaml(await readFile(openApiPath,'utf8')),schema=doc.components.schemas.ClientClaimCreationIntent;
 assert.equal(schema.additionalProperties,false);assert.deepEqual(schema.required,['clientId','state','claimId']);assert.deepEqual(Object.keys(schema.properties).sort(),['claimId','clientId','state']);assert.deepEqual(schema.properties.state.enum,['unknown','created','cancelled']);
 assert.equal(doc.paths['/clients/{clientId}/claim-creation-intent'].get.operationId,'readClientClaimCreationIntent');
 assert.equal(doc.paths['/clients/{clientId}/claim-creation-intent/cancel'].post.operationId,'cancelClientClaimCreationIntent');
 const source=await readFile(appPath,'utf8'),routes=apiRoutes(source);
 assert.deepEqual([...routes.find(r=>r.path==='/v1/clients/:clientId/claim-creation-intent').permissions].sort(),['claims.read','clients.read']);
 assert.deepEqual([...routes.find(r=>r.path==='/v1/clients/:clientId/claim-creation-intent/cancel').permissions].sort(),['claims.read','claims.write','clients.read']);
});

test('Policy upload recovery has a closed minimal DTO and preserves original read/write replay authority without Client read',async()=>{
 const doc=parseYaml(await readFile(openApiPath,'utf8')),schema=doc.components.schemas.PolicySourceUploadIntent;
 assert.equal(schema.additionalProperties,false);assert.deepEqual(schema.required,['clientId','state','documentId']);assert.deepEqual(Object.keys(schema.properties).sort(),['clientId','documentId','state']);assert.deepEqual(schema.properties.state.enum,['unknown','created','cancelled']);
 assert.equal(doc.paths['/clients/{clientId}/policy-upload-intent'].get.operationId,'readPolicySourceUploadIntent');assert.equal(doc.paths['/clients/{clientId}/policy-upload-intent/cancel'].post.operationId,'cancelPolicySourceUploadIntent');
 const routes=apiRoutes(await readFile(appPath,'utf8'));for(const path of['/v1/clients/:clientId/policy-upload-intent','/v1/clients/:clientId/policy-upload-intent/cancel'])assert.deepEqual(routes.find(r=>r.path===path).permissions.sort(),['documents.read','documents.write']);
});

test('Manual draft creation outcome uses a closed four-field identity DTO and original creation authority for lookup and fence',async()=>{
 const doc=parseYaml(await readFile(openApiPath,'utf8')),schema=doc.components.schemas.ManualDraftCreationIntent;assert.equal(schema.additionalProperties,false);assert.deepEqual(schema.required,['clientId','documentId','state','draftId']);assert.deepEqual(Object.keys(schema.properties).sort(),['clientId','documentId','draftId','state']);assert.deepEqual(schema.properties.state.enum,['unknown','created','cancelled']);const path='/clients/{clientId}/policy-documents/{documentId}/extraction-draft-intent';assert.equal(doc.paths[path].get.operationId,'readManualDraftCreationIntent');assert.equal(doc.paths[path+'/cancel'].post.operationId,'cancelManualDraftCreationIntent');const routes=apiRoutes(await readFile(appPath,'utf8'));for(const r of routes.filter(r=>r.path.startsWith('/v1/clients/:clientId/policy-documents/:documentId/extraction-draft-intent')))assert.deepEqual(r.permissions.sort(),['clients.read','documents.extract','documents.read']);
});

test('support creation intent shares writer nonce lock, current capability locks, scope and minimal closed outcome',async()=>{
 const source=await readFile(appPath,'utf8'),helper=source.slice(source.indexOf('  async function resolveSupportCreationIntent('),source.indexOf("  app.get('/v1/support-tickets/creation-intent'"));
 assert.match(helper,/support\.ticket\.create:\$\{keyHash\}/);assert.match(helper,/lockCurrentAgencyCapabilities/);assert.match(helper,/readSupportTicketWithLockedClaimScope/);assert.match(helper,/ticket\.claimId!==claimId/);assert.match(helper,/agency_id=\$1 AND actor_id=\$2 AND key_hash=\$3/);assert.match(helper,/if\(!cancel\)return \{claimId,state:'unknown',ticketId:null\}/);assert.doesNotMatch(helper,/description:|subject:|request\.body\.(subject|description)/);
});

test('Claim metadata creation recovery has a closed minimal DTO, read-only authority and shared writer/fence nonce lock',async()=>{
 const doc=parseYaml(await readFile(openApiPath,'utf8')),schema=doc.components.schemas.ClaimDocumentMetadataCreationIntent;assert.equal(schema.additionalProperties,false);assert.deepEqual(schema.required,['claimId','state','documentId']);assert.deepEqual(Object.keys(schema.properties).sort(),['claimId','documentId','state']);assert.deepEqual(schema.properties.state.enum,['unknown','created','cancelled']);
 const path='/claims/{claimId}/document-creation-intent';assert.equal(doc.paths[path].get.operationId,'readClaimDocumentMetadataCreationIntent');assert.equal(doc.paths[path+'/cancel'].post.operationId,'cancelClaimDocumentMetadataCreationIntent');
 const source=await readFile(appPath,'utf8'),routes=apiRoutes(source);assert.deepEqual(routes.find(r=>r.path==='/v1/claims/:claimId/document-creation-intent').permissions,['documents.read']);assert.deepEqual(routes.find(r=>r.path==='/v1/claims/:claimId/document-creation-intent/cancel').permissions.sort(),['documents.read','documents.write']);
 const helper=source.slice(source.indexOf('  async function resolveDocumentMetadataCreationIntent('),source.indexOf("  app.get('/v1/claims/:claimId/document-creation-intent'"));assert.match(helper,/document\.metadata\.create:\$\{keyHash\}/);assert.match(helper,/canReadMortgageDocument/);assert.match(helper,/canReadDocumentClassification/);assert.match(helper,/if\(!cancel\)return \{claimId,state:'unknown',documentId:null\}/);assert.doesNotMatch(helper,/file_name|fileName:|responseBody:/);
});

test('Historical content serves only an exact artifact with current authority, own AV, locked storage and minimized audit',async()=>{const source=await readFile(appPath,'utf8'),routes=apiRoutes(source),route=routes.find(r=>r.path==='/v1/claims/:claimId/documents/:documentId/versions/:artifactId/content');assert.deepEqual(route.permissions,['documents.read']);assert.match(route.block,/lockStorageReferenceClass[\s\S]*lockCurrentAgencyCapability[\s\S]*lockClaimReadScopeForDocumentDownload[\s\S]*FOR SHARE[\s\S]*app_read_document_version_content/);assert.equal((route.block.match(/canReadMortgageDocument/g)||[]).length,2);assert.equal((route.block.match(/canReadDocumentClassification/g)||[]).length,2);assert.match(route.block,/artifact.scanOutcome!=='clean'/);assert.match(route.block,/lockPrivateStorageReferenceRead[\s\S]*storageKey:artifact.storageKey,expectedSha256:artifact.contentSha256,expectedSize:artifact.byteSize/);assert.match(route.block,/document.version_content_downloaded[\s\S]*artifactId:artifact.id,byteSize:content.length/);assert.match(route.block,/etag',`"\$\{artifact.id\}"`/);const sql=await readFile(new URL('../db/migrations/432_document_version_content_read.sql',import.meta.url),'utf8');assert.match(sql,/OWNER TO ocs_backup_retention_guard/);assert.match(sql,/v.agency_id=public.app_current_agency\(\) AND v.document_id=p_document_id AND v.id=p_artifact_id/);assert.match(sql,/s.artifact_id=v.id/);assert.ok(!/GRANT SELECT[\s\S]*TO ocs_app/.test(sql));});

test('Family review capability helper remains delegated to the existing Admin and agency.access.manage gate',async()=>{const source=await readFile(appPath,'utf8');assert.match(source,/const familyAdmin=[^\n]+retentionAdminOnly\(request,reply/);assert.match(source,/const retentionAdminOnly=[^\n]+request\.actor\.role==='agency_admin'&&requirePermission\(request,reply,'agency\.access\.manage'\)/);const routes=apiRoutes(source).filter(r=>r.path.startsWith('/v1/agency/documents/:documentId/retention-'));assert.equal(routes.length,19);assert.ok(routes.every(r=>r.permissions.includes('agency.access.manage')))});
