import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import{selectApiTestFiles}from'../../server/test/api-test-file-selection.js';
import path from 'node:path';

const root = process.cwd();
const appFile = 'server/app.js';
const testsFile = 'server/test/api.test.js';
const registeredApiTests=new Set(selectApiTestFiles((await readdir(path.join(root,'server/test'))).filter(name=>name.endsWith('.test.js')),undefined).map(name=>'server/test/'+name));
const outputFile = 'tasks/acceptance/AC14_ROUTE_INVENTORY_2026-11-08.json';
const app = await readFile(path.join(root, appFile), 'utf8');
const tests = await readFile(path.join(root, testsFile), 'utf8');

// Literal matching misses helper-built URLs, so enumerate those routes explicitly.
const extractionRouteReviews = [
  ['POST /v1/tasks/:taskId/reopen','task reopening preserves agency claim and client parents and completed checklist with one minimized replayable transition','dedicated tasks.reopen action exercises three parent kinds, preserved checklist, ETags, one minimized audit/idempotency record and current-state replay; companion tests cover denied capabilities, scopes, deleted parents, raw input and concurrent revocation; no staging evidence'],
  ['POST /v1/clients/:clientId/policy-documents/:documentId/simulate-demo-extraction','policy extraction drafts persist per tenant with versioned human review and no automatic profile mutation','the local-only route accepts the canonical generated fixture after clean scan, creates an idempotent draft with demo provenance, and the synthetic journey requires independent human review and explicit versioned apply; no provider is invoked'],
  ['POST /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs','policy extraction job API stays disabled by default and supports scoped enqueue, replay, read, and cancellation when explicitly enabled','enqueue, replay, read, and cancellation are exercised with the optional worker disabled by default'],
  ['GET /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs','policy extraction job API stays disabled by default and supports scoped enqueue, replay, read, and cancellation when explicitly enabled','job reads remain bound to the current synthetic tenant, client, and source document'],
  ['GET /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts','policy extraction drafts persist per tenant with versioned human review and no automatic profile mutation','draft inbox filters and mortgage visibility are tested without auto-applying candidate fields'],
  ['GET /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId','policy extraction drafts persist per tenant with versioned human review and no automatic profile mutation','draft detail and replay recheck tenant/source integrity and mortgage visibility'],
  ['POST /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts','policy extraction drafts persist per tenant with versioned human review and no automatic profile mutation','creation validates synthetic candidates and persists a versioned human-review draft'],
  ['PATCH /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId','policy extraction drafts persist per tenant with versioned human review and no automatic profile mutation','editing uses current version, source integrity, and visibility guards'],
  ['POST /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/submit','policy extraction drafts persist per tenant with versioned human review and no automatic profile mutation','submission changes only the local draft lifecycle and requires review before application'],
  ['POST /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/review','policy extraction drafts persist per tenant with versioned human review and no automatic profile mutation','review requires capabilities and records a local human decision; accepted values are not applied automatically'],
  ['GET /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply-targets','policy extraction drafts persist per tenant with versioned human review and no automatic profile mutation','apply targets are scoped and filtered by current mortgage visibility'],
  ['POST /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply','policy extraction drafts persist per tenant with versioned human review and no automatic profile mutation','application is an explicit reviewed action with relationship and version checks'],
  ['GET /v1/claims/:claimId/document-extraction-drafts','claim document extraction is tenant-scoped, versioned, independently reviewed, and never auto-applies candidates','claim extraction draft listing is tenant scoped and returns only reviewable candidates'],
  ['GET /v1/claims/:claimId/document-extraction-drafts/:draftId','claim document extraction is tenant-scoped, versioned, independently reviewed, and never auto-applies candidates','draft detail is bound to its claim, source document, and current role'],
  ['POST /v1/claims/:claimId/documents/:documentId/extraction-drafts','claim document extraction is tenant-scoped, versioned, independently reviewed, and never auto-applies candidates','candidate creation preserves source/claim scope and requires an independent review'],
  ['PATCH /v1/claims/:claimId/document-extraction-drafts/:draftId','claim document extraction is tenant-scoped, versioned, independently reviewed, and never auto-applies candidates','draft editing is versioned and revalidates tenant, claim, and document scope'],
  ['POST /v1/claims/:claimId/document-extraction-drafts/:draftId/submit','claim document extraction is tenant-scoped, versioned, independently reviewed, and never auto-applies candidates','submission remains a local pending-review transition'],
  ['POST /v1/claims/:claimId/document-extraction-drafts/:draftId/review','claim document extraction is tenant-scoped, versioned, independently reviewed, and never auto-applies candidates','review is a distinct role-gated decision and does not apply extracted values'],
  ['POST /v1/claims/:claimId/document-extraction-drafts/:draftId/apply','claim document extraction is tenant-scoped, versioned, independently reviewed, and never auto-applies candidates','application requires explicit approval and current source/claim versions'],
].map(([key,testName,disposition])=>[key,{testName,disposition}]);
const notesRouteReviews = [
  ['GET /v1/claims/:claimId/notes','inaccessible client and claim IDs have the same observable 404 shape as unknown IDs','foreign and unknown claim-note lists have the same hidden-resource response; note-content authorization is separately covered by role tests'],
  ['POST /v1/claims/:claimId/notes','claim notes are internal, versioned, audited without text, and restricted by role','note creation is capability and classification gated, idempotent, versioned, and audit text is minimized'],
  ['GET /v1/claims/:claimId/notes/:noteId','revoking notes.read hides note projections and blocks edits that would return hidden content','note detail hides internal content after current notes.read revocation'],
  ['PATCH /v1/claims/:claimId/notes/:noteId','revoking notes.read hides note projections and blocks edits that would return hidden content','note edits require current notes.read because PATCH returns the protected note projection'],
  ['GET /v1/clients/:clientId/notes','inaccessible client and claim IDs have the same observable 404 shape as unknown IDs','foreign and unknown client-note lists have the same hidden-resource response; client-wide aggregation also checks current note scope'],
].map(([key,testName,disposition])=>[key,{testName,disposition}]);
const activityRouteReviews = [
  ['GET /v1/agency/retention-holds/:holdId/events','retention hold history and release hide foreign tenant IDs exactly like unknown IDs','foreign and unknown hold-history IDs return equivalent hidden-resource responses without mutation, audit, or idempotency writes'],
  ['GET /v1/tasks/:taskId/activity','task activity is minimized, paginated, permission checked, and actor scoped','activity fields are allowlisted and paginated; current tasks.read and actor scope are enforced, with cross-agency task hiding additionally covered by the row-level security test'],
].map(([key,testName,disposition])=>[key,{testName,disposition}]);
const calendarEventRouteReviews = [
  ['GET /v1/calendar/events/:eventId','row-level security isolates claim lists and hides cross-agency IDs','foreign and unknown event IDs return equivalent 404 responses; denied detail reads expose no foreign event'],
  ['PATCH /v1/calendar/events/:eventId','row-level security isolates claim lists and hides cross-agency IDs','foreign and unknown event updates return equivalent 404 responses and do not change the foreign event or add audit'],
  ['DELETE /v1/calendar/events/:eventId','row-level security isolates claim lists and hides cross-agency IDs','foreign and unknown event cancellations return equivalent 404 responses and do not change the foreign event or add audit'],
].map(([key,testName,disposition])=>[key,{testName,disposition}]);
const claimRelationshipHistoryReviews = [
  ['GET /v1/claims/:claimId/relationship-history','claim relationship history hides foreign tenant rows and restore probes','claim history for a foreign ID and an unknown claim have equivalent 404 projections and lengths'],
  ['POST /v1/claims/:claimId/relationship-history/:historyId/restore','claim relationship history hides foreign tenant rows and restore probes','foreign and unknown history IDs are indistinguishable under both a foreign and accessible claim; claims, history and audit remain unchanged'],
].map(([key,testName,disposition])=>[key,{testName,disposition}]);
const membershipHistoryReviews = [
  ['GET /v1/agency/members/:membershipId/history','agency admins can manage only existing tenant memberships with versioning, audit, and lockout protection','foreign and unknown membership histories have equivalent 404 responses; history omits identity PII and stored label text'],
  ['GET /v1/agency/members/:membershipId/licenses/:licenseId/history','adjuster license child actions hide foreign tenant IDs under a local membership','foreign and unknown license history IDs under an accessible local membership return equivalent 404 responses'],
].map(([key,testName,disposition])=>[key,{testName,disposition}]);
const reviewedRoutes = {
  'GET /v1/agency/documents/:documentId/retention-review-command': {testFile:'server/test/document-family-review-http.test.js',testName:'HTTP owned review intents reconcile unknown and durable cancellation for request and decision without duplicate audits',disposition:'T2220 synthetic HTTP/PG: original actor/member identity, durable fence or existing commit, no duplicate audits or late POST; no browser/staging/production.'},
  'POST /v1/agency/documents/:documentId/retention-review-command/cancel': {testFile:'server/test/document-family-review-http.test.js',testName:'HTTP owned review intents reconcile unknown and durable cancellation for request and decision without duplicate audits',disposition:'T2220 synthetic HTTP/PG: original actor/member identity, durable fence or existing commit, no duplicate audits or late POST; no browser/staging/production.'},
  "GET /v1/agency/documents/:documentId/retention-evidence": {testFile:'server/test/document-family-review-http.test.js',testName:'Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types',disposition:'T2217 synthetic HTTP/PG: active Admin, safe bounded projections, independent observation review, empty audits and stable identities; no browser, storage effects, staging or production evidence.'},
  "GET /v1/agency/documents/:documentId/retention-evidence/:evidenceId": {testFile:'server/test/document-family-review-http.test.js',testName:'Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types',disposition:'T2217 synthetic HTTP/PG: active Admin, safe bounded projections, independent observation review, empty audits and stable identities; no browser, storage effects, staging or production evidence.'},
  "GET /v1/agency/documents/:documentId/retention-reviews": {testFile:'server/test/document-family-review-http.test.js',testName:'Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types',disposition:'T2217 synthetic HTTP/PG: active Admin, safe bounded projections, independent observation review, empty audits and stable identities; no browser, storage effects, staging or production evidence.'},
  "POST /v1/agency/documents/:documentId/retention-reviews": {testFile:'server/test/document-family-review-http.test.js',testName:'Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types',disposition:'T2217 synthetic HTTP/PG: active Admin, safe bounded projections, independent observation review, empty audits and stable identities; no browser, storage effects, staging or production evidence.'},
  "GET /v1/agency/documents/:documentId/retention-reviews/:requestId": {testFile:'server/test/document-family-review-http.test.js',testName:'Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types',disposition:'T2217 synthetic HTTP/PG: active Admin, safe bounded projections, independent observation review, empty audits and stable identities; no browser, storage effects, staging or production evidence.'},
  "POST /v1/agency/documents/:documentId/retention-reviews/:requestId/decisions": {testFile:'server/test/document-family-review-http.test.js',testName:'Admin HTTP evidence/review workflow has safe metadata, independent planning decision, bounded lists and six minimized audit types',disposition:'T2217 synthetic HTTP/PG: active Admin, safe bounded projections, independent observation review, empty audits and stable identities; no browser, storage effects, staging or production evidence.'},
  "GET /v1/claims/:claimId/documents/:documentId/versions/:artifactId/content":{"testFile":"server/test/document-version-content-http.test.js","testName":"Historical content returns clean A while current B is quarantined, by exact artifact and snapshot headers","disposition":"T2208 reviewed exact artifact delivery: own terminal AV/private integrity, current parent and snapshot authority; companions test tenant/role/Mortgage/classification, unavailable/rejected, lifecycle, no fallback, audit rollback and actual PostgreSQL lock races. Synthetic HTTP/PG/FS only; no browser, staging or production inference."},
  "GET /v1/claims/:claimId/documents/:documentId/content-upload-intent":{"testFile": "server/test/claim-document-content-upload-intent-http.test.js", "testName": "first upload receipt after a lost HTTP 201 and purged snapshot identifies the exact original after replacement", "disposition": "Current document and historical artifact permissions, same claim, agency, actor and membership as the first upload. Local HTTP and PostgreSQL verification."},
  "POST /v1/claims/:claimId/documents/:documentId/content-upload-intent/cancel":{"testFile": "server/test/claim-document-content-upload-intent-http.test.js", "testName": "a reviewed future fence blocks the late original POST while leaving a fresh nonce free to upload", "disposition": "Current document read and write permissions, the original membership and nonce lock; a prior admitted upload retains its original artifact. Local HTTP and PostgreSQL verification."},
  "GET /v1/claims/:claimId/documents/:documentId/version-creation-intent":{"testFile": "server/test/document-version-intent-http.test.js", "testName": "Committed version intent resolves its exact historical artifact after snapshot purge and later versions without writes", "disposition": "T2205 manual mapping: exact durable artifact, current parent/snapshot authority, GET without business effects, opaque IDs only; companion tests exercise revoked writes, hidden snapshots and foreign/deleted parents. No browser/staging/production inference."},
  "POST /v1/claims/:claimId/documents/:documentId/version-creation-intent/cancel":{"testFile": "server/test/document-version-intent-http.test.js", "testName": "Unknown version intent is read-only and a durable future fence blocks late byte submission", "disposition": "T2205 manual mapping: same writer nonce lock, future-only barrier, current read/write scope, exact committed receipt wins; companion PostgreSQL races prove both orders, no late bytes and empty audit. No external action or product acceptance inferred."},

  "POST /v1/claims/:claimId/documents/:documentId/versions":{"testFile": "server/test/document-version-intake-http.test.js", "testName": "Document-only scoped capabilities allow version intake while foreign and unknown parent probes stay hidden", "disposition": "T2204 manually maps the new binary version command to focused HTTP/PG scope and nonce tests; companion cases verify quarantine, artifact-bound AV, lifecycle, bytes and rollback. No browser, AV efficacy, staging or production certificate."},
  "POST /v1/agency/invitation-draft-write-intents/:kind/cancel":{"testFile": "server/test/invitation-draft-write-intent-http.test.js", "testName": "current draft read and minimal reference enforce target, role, tenant and active owner with no recipient in outcome", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "GET /v1/agency/members/:membershipId/label-restore-intent":{"testFile": "server/test/membership-label-restore-intent-http.test.js", "testName": "label restore future fence is repeatable and does not restore or undo a membership", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/agency/members/:membershipId/label-restore-intent/cancel":{"testFile": "server/test/membership-label-restore-intent-http.test.js", "testName": "label restore future fence is repeatable and does not restore or undo a membership", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "GET /v1/agency/members/:membershipId/license-write-intents/:kind":{"testFile": "server/test/adjuster-license-write-intent-http.test.js", "testName": "license update and restore receipts remain bound to original versions/history and preserve no-op facts after purge", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/agency/members/:membershipId/license-write-intents/:kind/cancel":{"testFile": "server/test/adjuster-license-write-intent-http.test.js", "testName": "license update and restore receipts remain bound to original versions/history and preserve no-op facts after purge", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/agency/document-template-drafts/:draftId/sources/creation-outcome":{"testFile": "server/test/template-source-http.test.js", "testName": "creation outcome and durable cancel fence recover actor nonce without uploading again", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/agency/document-template-drafts/:draftId/sources/creation-cancel":{"testFile": "server/test/template-source-http.test.js", "testName": "creation outcome and durable cancel fence recover actor nonce without uploading again", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/agency/document-template-drafts/:draftId/sources/:assetId/lifecycle":{"testFile": "server/test/template-source-http.test.js", "testName": "source HTTP intake, exact replay, lifecycle and verified inventory preserve quarantine and closed DTOs", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/agency/document-template-drafts/:draftId/sources/:assetId/inventory":{"testFile": "server/test/template-source-http.test.js", "testName": "source HTTP intake, exact replay, lifecycle and verified inventory preserve quarantine and closed DTOs", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/agency/document-template-drafts/:draftId/source-bindings":{"testFile": "server/test/template-binding-http.test.js", "testName": "HTTP source binding atomically advances template and returns original snapshot on exact replay", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/agency/document-template-drafts/:draftId/source-bindings/outcome":{"testFile": "server/test/template-binding-http.test.js", "testName": "HTTP source binding atomically advances template and returns original snapshot on exact replay", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/agency/document-template-drafts/:draftId/source-bindings/cancel":{"testFile": "server/test/template-binding-http.test.js", "testName": "HTTP source binding atomically advances template and returns original snapshot on exact replay", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/claims/:claimId/document-template-artifact-intents/:draftId/cancel":{"testFile": "server/test/staff-claim-template-artifacts-http.test.js", "testName": "real Core unknown reload offers only outcome and fence, never a reconstructed retry", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "GET /v1/claims/:claimId/command-write-record/:kind":{"testFile": "server/test/claim-command-write-intent-http.test.js", "testName": "Claim intent current parent and original owner binding are required; deleted Client hides both result and current projection", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "GET /v1/claims/:claimId/command-write-intents/:kind":{"testFile": "server/test/claim-command-write-intent-http.test.js", "testName": "Claim intent current parent and original owner binding are required; deleted Client hides both result and current projection", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/claims/:claimId/command-write-intents/:kind/cancel":{"testFile": "server/test/claim-command-write-intent-http.test.js", "testName": "Claim intent current parent and original owner binding are required; deleted Client hides both result and current projection", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "GET /v1/claims/:claimId/update-write-record":{"testFile": "server/test/claim-update-write-intent-http.test.js", "testName": "Claim PATCH requires current read/write, original owner, active membership and exact parent even for replay", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "GET /v1/claims/:claimId/update-write-intent":{"testFile": "server/test/claim-update-write-intent-http.test.js", "testName": "Claim PATCH requires current read/write, original owner, active membership and exact parent even for replay", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/claims/:claimId/update-write-intent/cancel":{"testFile": "server/test/claim-update-write-intent-http.test.js", "testName": "Claim PATCH requires current read/write, original owner, active membership and exact parent even for replay", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "GET /v1/claims/:claimId/document-creation-intent":{"testFile": "server/test/claim-document-creation-intent-http.test.js", "testName": "Future cancellation is durable and audited once, blocks all late metadata bodies and matches UUID case", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},
  "POST /v1/claims/:claimId/document-creation-intent/cancel":{"testFile": "server/test/claim-document-creation-intent-http.test.js", "testName": "Future cancellation is durable and audited once, blocks all late metadata bodies and matches UUID case", "disposition": "T2200 reconciles inherited helper-built URL mapping against registered focused HTTP family evidence; linked scenario and companion cases cover this outcome/fence family. Manual source review only, not a route-shape heuristic, browser, staging or production certificate."},

  "GET /v1/claims/:claimId/documents/:documentId/versions": {testFile:'server/test/document-version-history-read-http.test.js',testName:'Version history exposes only authorized observation metadata with opaque identity and no private payload or writes',disposition:'T2200 synthetic HTTP/PG; current parent and snapshot classification/Mortgage guards, filtering before pagination, bound opaque cursor, revocation and private-table grants. No browser, staging or production evidence.'},
  "GET /v1/calendar/events/:eventId/write-intent":{"testName": "Calendar command outcome observer covers minimal update and cancellation lookups and durable future fences", "disposition": "Reviewed helper-built URL; the runtime observer validates the closed six-field outcome for both transports, and registered calendar-write-intent-http.test.js covers actor/current target/original and applied parent/version, queued revocation and legacy/expiry. Manual source mapping does not claim the route-shaped literal heuristic or staging."},
  "POST /v1/calendar/events/:eventId/write-intent/cancel":{"testName": "Calendar command outcome observer covers minimal update and cancellation lookups and durable future fences", "disposition": "Reviewed helper-built URL; runtime observer covers a future fence, registered dedicated HTTP races prove one durable winner and no Event/Portal mutation, actor RLS/empty audit/rollback. Manual source mapping does not claim the route-shaped literal heuristic or staging."},
  "GET /v1/claims/:claimId/portal-requests/:requestId/write-intent":{"testFile": "server/test/staff-portal-write-intent-http.test.js", "testName": "Portal write intent resolves unknown and fences a late appointment without body persistence", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "POST /v1/claims/:claimId/portal-requests/:requestId/write-intent/cancel":{"testFile": "server/test/staff-portal-write-intent-http.test.js", "testName": "Cancel wins before late valid schedule, is idempotent and records only an owned minimal fence and empty audit", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "POST /v1/claims/:claimId/note-write-intent/cancel":{"testFile": "server/test/note-write-intent-http.test.js", "testName": "Note future fence is durable, actor-scoped and blocks late changed payload without persisting note content", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "POST /v1/clients/:clientId/policyholder-write-intent/cancel":{"testFile": "server/test/policyholder-write-intent-http.test.js", "testName": "Policyholder fences for all three operations win before late submissions, are idempotent and contain no names or raw nonce", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "POST /v1/clients/:clientId/asset-write-intent/cancel":{"testFile": "server/test/staff-client-asset-write-intent-http.test.js", "testName": "Create and update fences win before late writers, are idempotent and do not save address or policy payload", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "POST /v1/properties/:propertyId/mortgage-write-intent/cancel":{"testFile": "server/test/staff-mortgage-write-intent-http.test.js", "testName": "Future create/update fencing is idempotent and late writers fail; only empty reviewed fence audit persists", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "GET /v1/clients/:clientId/claim-creation-intent":{"testFile": "server/test/client-claim-creation-recovery-http.test.js", "testName": "Client-scoped Claim creation lookup is minimal and read-only for an unknown nonce", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "POST /v1/clients/:clientId/claim-creation-intent/cancel":{"testFile": "server/test/client-claim-creation-recovery-http.test.js", "testName": "Client Claim creation future fence blocks a late original writer without creating a Claim", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "POST /v1/clients/:clientId/task-creation-intent/cancel":{"testFile": "server/test/client-task-creation-recovery-http.test.js", "testName": "Direct Client future fence is durable, minimal and cannot be adopted by another Client or actor", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "GET /v1/tasks/:taskId/write-intent":{"testFile": "server/test/task-write-intent-http.test.js", "testName": "Task reopen fence requires its current extra capability while read-only outcome does not", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "POST /v1/tasks/:taskId/write-intent/cancel":{"testFile": "server/test/task-write-intent-http.test.js", "testName": "Task reopen fence requires its current extra capability while read-only outcome does not", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "POST /v1/clients/:clientId/policy-upload-intent/cancel":{"testFile": "server/test/policy-source-upload-intent-http.test.js", "testName": "Policy upload future fence blocks a late original writer without a Document or receipt", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "POST /v1/clients/:clientId/policy-documents/:documentId/extraction-draft-intent/cancel":{"testFile": "server/test/policy-extraction-create-intent-http.test.js", "testName": "Manual draft future fence is durable/idempotent and blocks a late original creation without candidates", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "GET /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/write-intent":{"testFile": "server/test/policy-draft-write-intent-http.test.js", "testName": "Original workspace SDK consumes minimal command outcomes and fences without a payload or resend", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},
  "POST /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/write-intent/cancel":{"testFile": "server/test/policy-draft-write-intent-http.test.js", "testName": "Original workspace SDK consumes minimal command outcomes and fences without a payload or resend", "disposition": "Local focused HTTP evidence for this outcome/fence family; explicit scenario mapping, not a new browser, staging or production certificate. Other branches remain bounded by the full API suite."},

  ...Object.fromEntries(["GET /v1/shared-claim-views/:viewId/grants","DELETE /v1/shared-claim-views/:viewId/grants/:grantId","GET /v1/shared-client-views/:viewId/grants","DELETE /v1/shared-client-views/:viewId/grants/:grantId"].map(key=>[key,{testFile:'server/test/staff-shared-view-publish-api.test.js',testName:key.startsWith('DELETE')?'Shared grant revocation API waits for an authorized read and its audit failure rolls back the terminal change and snapshot':'Shared recipient and grant lists paginate only minimal current eligible metadata, with parent-bound cursors and no delegation',disposition:'Imported focal API suite exercises owner grant listing and revocation, current authority, cursor binding, rollback and spent creation nonces; synthetic H only, no browser/staging evidence'}])),
  ...Object.fromEntries([["PATCH /v1/shared-claim-views/:viewId","Shared content API replaces and tombstones only owned current configuration without erasing grant history"],["DELETE /v1/shared-claim-views/:viewId","Shared content API replaces and tombstones only owned current configuration without erasing grant history"],["POST /v1/shared-claim-views/:viewId/grants","Shared regrant API uses a new terminal-history row and durable parent-bound receipt without restoring a revoked grant"],["GET /v1/shared-claim-views/:viewId/grants/creation-intent","Shared grant intent is write-free on lookup and cancels late regrant without consuming another parent or entity nonce"],["POST /v1/shared-claim-views/:viewId/grants/creation-intent/cancel","Shared grant intent is write-free on lookup and cancels late regrant without consuming another parent or entity nonce"],["PATCH /v1/shared-client-views/:viewId","Shared content API replaces and tombstones only owned current configuration without erasing grant history"],["DELETE /v1/shared-client-views/:viewId","Shared content API replaces and tombstones only owned current configuration without erasing grant history"],["POST /v1/shared-client-views/:viewId/grants","Shared regrant API uses a new terminal-history row and durable parent-bound receipt without restoring a revoked grant"],["GET /v1/shared-client-views/:viewId/grants/creation-intent","Shared grant intent is write-free on lookup and cancels late regrant without consuming another parent or entity nonce"],["POST /v1/shared-client-views/:viewId/grants/creation-intent/cancel","Shared grant intent is write-free on lookup and cancels late regrant without consuming another parent or entity nonce"]].map(([key,testName])=>[key,{testFile:'server/test/staff-shared-view-mutations-api.test.js',testName,disposition:'Imported focal API file exercises both entities, versioned edit/tombstone, new grant rows, durable parent-bound lookup/cancel, observed races, holds and audit rollback; H only, no browser/staging evidence'}])),
  ...Object.fromEntries(['GET /v1/shared-claim-views/:viewId','GET /v1/shared-client-views/:viewId'].map(key=>[key,{testFile:'server/test/staff-shared-view-read-api.test.js',testName:'Shared readers return minimal authorized DTOs and owned/received keyset pages without row, ACL or private preference authority',disposition:'focused isolated API file imported by api.test.js; actual GET helper exercises both entity paths and current owner/recipient DTOs, unknown/other-role denials and ETag; companion tests cover foreign tenant, grant/owner/requester revocation, both lock orders and empty-page cursor advancement; configuration only, no N/staging evidence'}])),
  ...Object.fromEntries(['GET /v1/client-views/:viewId','PATCH /v1/client-views/:viewId','DELETE /v1/client-views/:viewId'].map(key=>[key,{testName:'personal Client views hide another member and tenant like unknown IDs without changing their state',disposition:'own Staff preference under clients.read; Admin has no foreign preference grant; foreign/unknown reads and writes equivalent404 with state/audit unchanged; separate API tests prove current authorization/replay/nonce locks; no N or production evidence'}])),
  ...Object.fromEntries(['GET /v1/claim-views/:viewId','PATCH /v1/claim-views/:viewId','DELETE /v1/claim-views/:viewId'].map(key=>[key,{testName:'personal Claim views hide another member and tenant like unknown IDs without changing their state',disposition:'personal membership-owned configuration; Admin cannot read another member; foreign and unknown GET/PATCH/DELETE are equivalent404 with state/audit preserved; create/list stay own-scope; separate API file covers replay/locks/quota/audit; no staging evidence'}])),
  ...Object.fromEntries(extractionRouteReviews),
  ...Object.fromEntries(notesRouteReviews),
  ...Object.fromEntries(activityRouteReviews),
  ...Object.fromEntries(calendarEventRouteReviews),
  ...Object.fromEntries(claimRelationshipHistoryReviews),
  ...Object.fromEntries(membershipHistoryReviews),
  'GET /v1/agency/members/:membershipId/licenses': {
    testName: 'adjuster license routes hide a foreign parent membership like unknown IDs',
    disposition: 'foreign and unknown membership license lists return the same hidden-resource response; tenant A cannot see tenant B license records under a foreign parent membership',
  },
  'POST /v1/agency/members/:membershipId/licenses': {
    testName: 'adjuster license routes hide a foreign parent membership like unknown IDs',
    disposition: 'foreign and unknown parent memberships return equivalent create responses; the tenant B license, history, audit and tenant A idempotency outcomes remain unchanged',
  },
  'PATCH /v1/agency/members/:membershipId/licenses/:licenseId': {
    testName: 'adjuster license child actions hide foreign tenant IDs under a local membership',
    disposition: 'foreign and unknown license IDs beneath an accessible membership return equivalent hidden-resource responses; foreign license state, history, audit and denied idempotency outcomes remain unchanged',
  },
  'PUT /v1/finance/source-rows/:sourceRowId/annotation': {
    testName: 'accounting source mirror is immutable and reconciliation annotations are tenant-scoped and versioned',
    disposition: 'local reconciliation upserts require finance.reconcile, tenant and source snapshot scope, If-Match, and idempotency; foreign and unknown IDs are hidden equivalently without changing the read-only source mirror',
  },
  'DELETE /v1/finance/source-rows/:sourceRowId/annotation': {
    testName: 'accounting source mirror is immutable and reconciliation annotations are tenant-scoped and versioned',
    disposition: 'local annotation deletion is versioned, idempotent, hold-aware, and tenant scoped; foreign and unknown IDs are hidden equivalently without changing the source mirror',
  },
  'POST /v1/agency/email-attachment-quarantines/:quarantineId/transitions': {
    testName: 'synthetic attachment quarantine is tenant-scoped, Admin-only, versioned, append-only, and soft-deleted',
    disposition: 'simulated quarantine transitions enforce Admin role, agency scope, If-Match and idempotency; foreign and unknown IDs are equivalent and denied actions persist no replay outcome',
  },
  'PATCH /v1/agency/support-grants/:grantId/review': {
    testName: 'agency support grant actions hide foreign tenant IDs like unknown grants',
    disposition: 'foreign and unknown review requests return equivalent 404s; tenant B grant status, version, reviewer, event log and audit remain unchanged',
  },
  'PATCH /v1/agency/support-grants/:grantId/revoke': {
    testName: 'agency support grant actions hide foreign tenant IDs like unknown grants',
    disposition: 'foreign and unknown revocations return equivalent 404s; tenant B grant status, version, event log and audit remain unchanged',
  },
  'PATCH /v1/agency/retention-policy-drafts/:draftId': {
    testName: 'retention policy draft actions hide foreign tenant IDs and preserve the source draft',
    disposition: 'foreign and unknown draft edits return equivalent hidden-resource responses and leave policy values, status, version, audit, approvals and idempotency unchanged',
  },
  'GET /v1/agency/retention-policy-drafts/:draftId/preview': {
    testName: 'retention policy draft actions hide foreign tenant IDs and preserve the source draft',
    disposition: 'foreign and unknown retention previews return equivalent hidden-resource responses without exposing the draft or creating local effects',
  },
  'GET /v1/agency/automation-rules/:ruleId': {
    testName: 'automation proposal creation hides a foreign agency rule like an unknown rule ID',
    disposition: 'foreign and unknown rule detail reads have the same hidden-resource response under an Admin actor from another tenant',
  },
  'PATCH /v1/agency/automation-rules/:ruleId': {
    testName: 'automation proposal creation hides a foreign agency rule like an unknown rule ID',
    disposition: 'foreign and unknown rule edits return equivalent 404s; owner rule values/version, audit and tenant A idempotency remain unchanged',
  },
  'POST /v1/agency/automation-rules/:ruleId/dry-run': {
    testName: 'automation proposal creation hides a foreign agency rule like an unknown rule ID',
    disposition: 'foreign and unknown rule previews return equivalent hidden-resource responses and do not create preview-run history in the requesting tenant',
  },
  'POST /v1/agency/automation-rules/:ruleId/proposals': {
    testName: 'automation proposal creation hides a foreign agency rule like an unknown rule ID',
    disposition: 'foreign and unknown rules return equivalent responses and create no approval proposal or idempotency outcome',
  },
  'PATCH /v1/agency/mitigation-partners/:partnerId': {
    testName: 'mitigation partner updates hide a foreign agency partner like an unknown partner ID',
    disposition: 'foreign and unknown partner updates return equivalent hidden-resource responses; owner partner fields/version, audit history, and requesting-tenant idempotency remain unchanged',
  },
  'GET /v1/agency/custom-fields/:fieldId': {
    testName: 'custom field definition reads and updates hide a foreign agency field like an unknown field ID',
    disposition: 'foreign and unknown field reads have equivalent hidden-resource responses with no definition metadata disclosed',
  },
  'PATCH /v1/agency/custom-fields/:fieldId': {
    testName: 'custom field definition reads and updates hide a foreign agency field like an unknown field ID',
    disposition: 'foreign and unknown updates have equivalent responses; owner field/schema/version, audit history and denied idempotency outcomes remain unchanged',
  },
  'GET /v1/clients/:clientId/custom-fields': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown client custom-field collections return equivalent hidden-resource responses under the same tenant and role',
  },
  'PATCH /v1/clients/:clientId/custom-fields': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown client custom-field updates return equivalent hidden-resource responses without modifying the owner record',
  },
  'GET /v1/claims/:claimId/custom-fields': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown claim custom-field collections return equivalent hidden-resource responses under the same tenant and role',
  },
  'PATCH /v1/claims/:claimId/custom-fields': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown claim custom-field updates return equivalent responses; owner custom values/version/audit and tenant A idempotency remain unchanged',
  },
  'PATCH /v1/agency/invitation-drafts/:draftId': {
    testName: 'invitation draft update and cancellation hide a foreign tenant draft like an unknown draft ID',
    disposition: 'foreign and unknown edits return equivalent hidden-resource responses; owner invite fields/version/audit and tenant A idempotency remain unchanged',
  },
  'DELETE /v1/agency/invitation-drafts/:draftId': {
    testName: 'invitation draft update and cancellation hide a foreign tenant draft like an unknown draft ID',
    disposition: 'confirmed cancellation against a foreign draft matches an unknown ID; the owner draft stays unsent and unchanged with no audit or replay outcome',
  },
  'GET /v1/agency/document-template-drafts/:draftId': {
    testName: 'document template reads, edits, previews, and PDF generation hide a foreign agency draft like an unknown ID',
    disposition: 'foreign and unknown template reads have equivalent hidden-resource responses with no template content disclosed',
  },
  'PATCH /v1/agency/document-template-drafts/:draftId': {
    testName: 'document template reads, edits, previews, and PDF generation hide a foreign agency draft like an unknown ID',
    disposition: 'foreign and unknown edits return equivalent responses; owner template content/version, audit history, and tenant A idempotency remain unchanged',
  },
  'POST /v1/agency/document-template-drafts/:draftId/preview': {
    testName: 'document template reads, edits, previews, and PDF generation hide a foreign agency draft like an unknown ID',
    disposition: 'foreign and unknown preview requests match; the denied request does not expose rendered content or append owner audit history',
  },
  'GET /v1/import-center/sync-checkpoints/:source/page-review': {
    testName: 'synthetic import checkpoint state is tenant-scoped, versioned, replay-safe, and provider-disconnected',
    disposition: 'a foreign-only checkpoint is hidden like an uninitialized source; the single current-review read returns the same tenant-local empty result',
  },
  'GET /v1/import-center/sync-checkpoints/:source/page-reviews': {
    testName: 'synthetic import checkpoint state is tenant-scoped, versioned, replay-safe, and provider-disconnected',
    disposition: 'paginated review history remains agency scoped; tenant A receives the same empty result for a review owned only by tenant B and an uninitialized source',
  },
  'POST /v1/import-center/sync-checkpoints/:source/page-review': {
    testName: 'synthetic import checkpoint state is tenant-scoped, versioned, replay-safe, and provider-disconnected',
    disposition: 'foreign and unknown checkpoint classification attempts return equivalent hidden-resource responses and create no local review, audit, or idempotency record',
  },
  'PATCH /v1/import-center/sync-checkpoints/:source/page-review': {
    testName: 'synthetic import checkpoint state is tenant-scoped, versioned, replay-safe, and provider-disconnected',
    disposition: 'field-decision attempts against a foreign-only checkpoint are hidden like unknown sources and leave the owner review unchanged',
  },
  'PATCH /v1/import-center/sync-checkpoints/:source': {
    testName: 'synthetic import checkpoint state is tenant-scoped, versioned, replay-safe, and provider-disconnected',
    disposition: 'foreign and unknown checkpoint state transitions return equivalent hidden-resource responses without mutation, audit, or idempotency effects',
  },
  'GET /v1/clients/:clientId/policyholders': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown client policyholder collections are compared under the same role and tenant; the fixture is synthetic and contains no contact fields',
  },
  'POST /v1/clients/:clientId/policyholders': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'creating beneath a foreign client matches an unknown client and does not create a policyholder in the owner tenant',
  },
  'PATCH /v1/clients/:clientId/policyholders/:policyholderId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign policyholder IDs beneath accessible and foreign clients match unknown IDs; denied updates leave owner fields, version, audit, and idempotency state unchanged',
  },
  'DELETE /v1/clients/:clientId/policyholders/:policyholderId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign policyholder IDs beneath accessible and foreign clients match unknown IDs; denied deletes preserve the owner record and add no audit or idempotency outcome',
  },
  'GET /v1/claims/:claimId/policyholders': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown claim policyholder lists return equivalent hidden-resource responses',
  },
  'POST /v1/claims/:claimId/transitions': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown claim transitions are compared; the foreign claim stage/status/version, owner audit, and caller idempotency records remain unchanged',
  },
  'POST /v1/auth/portal/login/:agencyId': {
    testName: 'AC-14 portal login timing diagnostic compares both foreign credential methods to unknown values',
    disposition: 'both first-factor methods return the same public 401 shape for a foreign synthetic identity and unknown credentials; failed attempts create no challenge, session, or delivery intent',
  },
  'POST /v1/approvals/:approvalId/decision': {
    testName: 'approving every external-action proposal type changes only its local approval record',
    disposition: 'approving email, SMS, call, payment, signature, workflow and portal proposals only changes local approval state and adds no execution effects',
  },
  'POST /v1/approvals/:approvalId/apply-internal-task': {
    testName: 'approval requests are persisted, tenant scoped, versioned, and never execute external effects',
    disposition: 'apply accepts only an explicitly approved AI proposal scoped to internalTask and creates a tenant-local task under current role/version guards',
  },
  'POST /v1/approvals/:approvalId/apply-client-claim-intake': {
    testName: 'approved synthetic unmatched email intake creates a tenant-scoped client and claim once, then leaves a local welcome draft',
    disposition: 'apply requires human approval, creates local records once, marks externalServices false and leaves Welcome as a draft',
  },
  'POST /v1/approvals/:approvalId/apply-signature-packet': {
    testName: 'signature proposal approval prepares one immutable internal packet and never creates a legal signature or outbound action',
    disposition: 'foreign and unknown approval IDs return the same hidden-resource response with no owner mutation or replay outcome; valid preparation revalidates approved source/version and signer eligibility, stores one immutable tenant packet, and has no legal signature or outbound effect',
  },
  'GET /v1/signature-packets/:packetId': {
    testName: 'signature proposal approval prepares one immutable internal packet and never creates a legal signature or outbound action',
    disposition: 'foreign and unknown packet IDs return equivalent hidden-resource responses; detail rechecks approved proposal linkage, claim access, and tenant scope',
  },
  'GET /v1/claims/:claimId/signature-assignees': {
    testName: 'signature proposals bind a clean claim document version and active linked signers without contact or delivery content',
    disposition: 'foreign and unknown claim IDs return equivalent hidden-resource responses; signer choices are limited to active tenant admins and current region-licensed adjusters within caller claim scope',
  },
  'POST /v1/portal-delivery/reviews/:intentId/decision': {
    testName: 'portal delivery review decisions hide a foreign intent exactly like an unknown intent',
    disposition: 'human reconciliation is tenant scoped, audited, versioned, and does not retry an ambiguous provider result',
  },
  'POST /v1/portal-delivery/provider-credentials/:requestId/decision': {
    testName: 'portal provider credential review stays inactive until a tenant-bound worker records fresh verification evidence',
    disposition: 'provider credential operations require independent tenant review and foreign request IDs match unknown IDs',
  },
  'POST /v1/portal-delivery/key-registrations/:requestId/decision': {
    testName: 'portal delivery first-key registration requires a distinct administrator and an unchanged configured key commitment',
    disposition: 'key lifecycle approval requires a distinct reviewer, current version and atomic ledger update with minimized event content',
  },
  'POST /v1/portal-delivery/key-changes/:requestId/decision': {
    testName: 'portal delivery key lifecycle changes require a distinct agency reviewer and apply atomically with a minimized ledger',
    disposition: 'foreign and unknown key-change decisions match; a foreign key stays active at its existing version and receives no owner ledger event or caller replay; valid local approval remains separately tested with independent review',
  },
  'GET /v1/claims/:claimId/workflow': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'the route is exercised in the GET readCases loop; foreign and unknown claims must return equivalent Problem Details, headers and body lengths, with no workflow readiness leaked across tenant scope',
  },
  'POST /v1/agency/support-access-policy/history/:version/restore': {
    testName: 'support-access policy history is tenant-bound, immutable, paginated, and restores with confirmation',
    disposition: 'restore uses the published version route, requires expected policy version and explicit confirmation, and appends a new immutable revision rather than rewriting history',
  },
  'POST /v1/agency/custom-fields/:fieldId/backfills': {
    testName: 'custom field backfills require independent review and apply atomically with values erased after decision',
    disposition: 'backfill creation is a tenant-scoped draft; replay hides staged values and application waits for a distinct reviewer',
  },
  'PATCH /v1/clients/:clientId': {
    testName: 'client contact edits atomically invalidate only the changed contact verification and app role cannot forge verification state',
    disposition: 'profile edits use expected versions, invalidate the changed contact proof atomically, and reject caller attempts to mark contact data verified',
  },
  'POST /v1/clients/:clientId/contact-verification-challenges': {
    testName: 'contact challenge verification hides foreign challenges behind the same tenant-scoped 404 as unknown challenges',
    disposition: 'challenge creation is bound to the current tenant/client/contact and foreign IDs remain indistinguishable from unknown IDs',
  },
  'POST /v1/clients/:clientId/contact-verification-challenges/:challengeId/verify': {
    testName: 'contact challenge verification hides foreign challenges behind the same tenant-scoped 404 as unknown challenges',
    disposition: 'verification attempts for foreign and unknown challenges match; denied requests do not consume attempts or write owner audit history',
  },
  'GET /v1/properties/:propertyId': {
    testName: 'customer, property, policy, mortgage, and claim form one relationship-safe journey',
    disposition: 'property detail remains tenant-scoped and bound to the linked client lifecycle in the full customer-policy-mortgage-claim journey',
  },
  'GET /v1/policies/:policyId': {
    testName: 'customer, property, policy, mortgage, and claim form one relationship-safe journey',
    disposition: 'policy detail remains tenant-scoped and linked to its property/client; policy identifiers are not exposed in returned projections',
  },
  'GET /v1/claims/:claimId/assignees': {
    testName: 'assignment enforces regional adjuster licensing',
    disposition: 'assignee choices are restricted to eligible tenant members with active licensing for the claim region',
  },
  'POST /v1/claims/:claimId/assignments': {
    testName: 'assignment enforces regional adjuster licensing',
    disposition: 'assignment writes require current claim scope, eligible agency member and current regional license; denied candidates do not change ownership',
  },
  'POST /v1/agency/integration-connections/:connectionId/demo-events': {
    testName: 'integration inbox API persists metadata-only synthetic events with role and tenant checks',
    disposition: 'synthetic event ingestion is tenant/admin scoped; foreign connection IDs match unknown IDs without writing an event, audit, or idempotency outcome; payload metadata is minimized and no provider is called',
  },
  'GET /v1/approvals/:approvalId': {
    testName: 'approval inbox reads, updates, and idempotent retries retain current capabilities',
    disposition: 'approval detail is tenant-scoped and rechecks current read capability before returning the protected projection',
  },
  'PATCH /v1/approvals/:approvalId': {
    testName: 'approval inbox reads, updates, and idempotent retries retain current capabilities',
    disposition: 'approval edits require current capability and expected version; same-key retries return the committed projection without duplicate history',
  },
  'POST /v1/approvals/:approvalId/submit': {
    testName: 'approval requests are persisted, tenant scoped, versioned, and never execute external effects',
    disposition: 'submission is a versioned tenant-local draft transition; it does not send or execute the proposed external action',
  },
  'POST /v1/approvals/:approvalId/cancel': {
    testName: 'revoking approvals.write blocks replay of an already completed approval cancellation',
    disposition: 'cancellation replay rechecks current approvals.write; after revocation the call is denied and stored approval history remains unchanged',
  },
  'GET /v1/tasks/:taskId': {
    testName: 'task update uses ETags, idempotent writes, allowed states, and audit',
    disposition: 'task reads are tenant- and claim-scoped; update tests use the authorized task projection to establish the exact resource and version',
  },
  'GET /v1/tasks/:taskId/checklist': {
    testName: 'required task checklists are scoped, versioned, audited, and gate completion',
    disposition: 'checklist reads are limited to the authorized task and active/archive view; required steps gate completion',
  },
  'POST /v1/tasks/:taskId/checklist-items': {
    testName: 'required task checklists are scoped, versioned, audited, and gate completion',
    disposition: 'step creation uses the authorized task scope, validates order/content and produces one versioned audit event',
  },
  'PATCH /v1/tasks/:taskId/checklist-items/:itemId': {
    testName: 'task completion racing a required checklist update stays serialized and recoverable',
    disposition: 'checklist updates use item version and serialize with task completion; the concurrent result cannot leave completion inconsistent with required steps',
  },
  'PATCH /v1/tasks/:taskId': {
    testName: 'task update uses ETags, idempotent writes, allowed states, and audit',
    disposition: 'task edits use current ETag and idempotency; invalid transitions and stale versions preserve the task and audit state',
  },
  'GET /v1/portal/claims/:claimId/welcome': {
    testName: 'policyholder portal access and customer documents follow the versioned claim relationship',
    disposition: 'Welcome is scoped to the current policyholder-claim relationship; after unlink it matches an unknown claim',
  },
  'POST /v1/portal/claims/:claimId/requests': {
    testName: 'policyholder portal access and customer documents follow the versioned claim relationship',
    disposition: 'request creation rechecks portal identity and claim relationship inside its transaction; post-unlink denial leaves no request, audit or idempotency outcome',
  },
  'GET /v1/portal/claims/:claimId/requests': {
    testName: 'policyholder portal access and customer documents follow the versioned claim relationship',
    disposition: 'request listing is bound to the current policyholder relationship and matches an unknown claim after unlink',
  },
  'GET /v1/portal/claims/:claimId/appointments': {
    testName: 'OIDC staff authorization-code flow verifies synthetic tokens, creates a revocable session, and ignores demo actor headers',
    disposition: 'appointments are returned only through the verified claim relationship; scheduling rejects foreign requests without creating calendar effects',
  },
  'GET /v1/clients/:clientId/mortgages': {
    testName: 'client mortgage list waits for concurrent client deletion before returning addresses',
    disposition: 'client-level mortgage projections recheck the linked client lifecycle under lock before exposing mortgage fields',
  },
  'GET /v1/properties/:propertyId/mortgages': {
    testName: 'mortgage field policy fails closed and CRUD is tenant-scoped, versioned, idempotent, and audited',
    disposition: 'property mortgage reads are scoped and hidden roles receive no mortgage projection; the test covers CRUD under the field visibility policy',
  },
  'POST /v1/properties/:propertyId/mortgages': {
    testName: 'mortgage field policy fails closed and CRUD is tenant-scoped, versioned, idempotent, and audited',
    disposition: 'mortgage creation requires current visibility, tenant/property scope and versioned idempotent audit handling',
  },
  'GET /v1/properties/:propertyId/mortgages/:mortgageId': {
    testName: 'mortgage field policy fails closed and CRUD is tenant-scoped, versioned, idempotent, and audited',
    disposition: 'mortgage detail is scoped to the parent property and current mortgage visibility',
  },
  'PATCH /v1/properties/:propertyId/mortgages/:mortgageId': {
    testName: 'mortgage field policy fails closed and CRUD is tenant-scoped, versioned, idempotent, and audited',
    disposition: 'mortgage update uses tenant/property scope, expected version, idempotency and audit under current visibility',
  },
  'DELETE /v1/properties/:propertyId/mortgages/:mortgageId': {
    testName: 'mortgage field policy fails closed and CRUD is tenant-scoped, versioned, idempotent, and audited',
    disposition: 'mortgage deletion preserves linked-record rules and tenant-scoped lifecycle auditing',
  },
  'DELETE /v1/clients/:clientId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown client deletion IDs match across Problem Details fields and headers; client state and audit history remain unchanged',
  },
  'POST /v1/clients/:clientId/restore': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown client restore IDs match; the owner record, audit trail and idempotency records remain unchanged',
  },
  'DELETE /v1/properties/:propertyId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown property deletion IDs match; owner status/version and audit count remain unchanged',
  },
  'PATCH /v1/properties/:propertyId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown property updates match; owner fields/version, audit history, and replay records remain unchanged',
  },
  'DELETE /v1/policies/:policyId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown policy deletion IDs match; owner status/version and audit count remain unchanged',
  },
  'PATCH /v1/policies/:policyId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown policy updates match; owner fields/version, audit history, and replay records remain unchanged',
  },
  'PATCH /v1/claims/:claimId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown claim updates match; owner state/version and audit history remain unchanged and denied writes leave no replay records',
  },
  'PATCH /v1/agency/members/:membershipId': {
    testName: 'agency admins can manage only existing tenant memberships with versioning, audit, and lockout protection',
    disposition: 'foreign and unknown membership updates match; owner role/status/version, immutable history, audit and idempotency outcomes remain unchanged',
  },
  'PATCH /v1/agency/retention-holds/:holdId/release': {
    testName: 'retention hold history and release hide foreign tenant IDs exactly like unknown IDs',
    disposition: 'foreign and unknown releases match; the active owner hold/version/history remain unchanged and denied actions write no owner audit or caller replay',
  },
  'GET /v1/support-tickets/:ticketId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'a tenant A administrator receives the same 404 shape for a tenant B support ticket and an unknown ticket ID',
  },
  'PATCH /v1/support-tickets/:ticketId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown support-ticket updates match; owner content, version and audit history remain unchanged',
  },
  'GET /v1/agency/automation-scheduled-actions/:actionId/events': {
    testName: 'automation rules persist as tenant drafts with ETags, idempotency, audit, and preview-only dry-run',
    disposition: 'foreign action history is an empty page equivalent to unknown history and omits owner metadata',
  },
  'POST /v1/agency/automation-scheduled-actions/:actionId/cancel': {
    testName: 'automation rules persist as tenant drafts with ETags, idempotency, audit, and preview-only dry-run',
    disposition: 'foreign cancellation matches unknown ID across Problem Details and security headers; state and lifecycle history remain unchanged',
  },
  'POST /v1/agency/integration-inbox/:eventId/triage': {
    testName: 'integration inbox API persists metadata-only synthetic events with role and tenant checks',
    disposition: 'foreign and unknown event triage produce the same hidden-resource error without state, audit or idempotency changes',
  },
  'POST /v1/agency/integration-inbox/:eventId/resolve': {
    testName: 'integration inbox API persists metadata-only synthetic events with role and tenant checks',
    disposition: 'foreign and unknown event resolution produce the same hidden-resource error without state, audit or idempotency changes',
  },
  'POST /v1/agency/integration-inbox/drafts/:draftId/reject': {
    testName: 'integration inbox API persists metadata-only synthetic events with role and tenant checks',
    disposition: 'foreign and unknown draft rejection match while event/draft status, audit and idempotency records remain unchanged',
  },
  'GET /v1/exports/:exportId/content': {
    testName: 'claim export download hides a foreign-tenant artifact exactly like an unknown export',
    disposition: 'foreign and unknown artifact downloads match across Problem Details, response length and security headers; artifact metadata stays unchanged',
  },
  'GET /v1/exports/claims/jobs/:jobId': {
    testName: 'claim export jobs hide foreign-tenant detail and cancellation exactly like unknown jobs',
    disposition: 'foreign and unknown job detail responses match across Problem Details and security headers',
  },
  'POST /v1/exports/claims/jobs/:jobId/cancel': {
    testName: 'claim export jobs hide foreign-tenant detail and cancellation exactly like unknown jobs',
    disposition: 'foreign and unknown job cancellation responses match; owner state, audit and idempotency remain unchanged',
  },
  'DELETE /v1/exports/:exportId': {
    testName: 'claim export list and revoke hide a foreign-tenant artifact exactly like an unknown export',
    disposition: 'foreign and unknown revocation responses match; owner artifact metadata, audit and idempotency remain unchanged',
  },
  'GET /v1/email-matches/:sourceMessageId': {
    testName: 'synthetic inbox claim associations are tenant scoped, versioned, and never store email content',
    disposition: 'foreign source keys project like absent keys; visible claim references are capability and assignment scoped',
  },
  'PUT /v1/email-matches/:sourceMessageId': {
    testName: 'synthetic inbox claim associations are tenant scoped, versioned, and never store email content',
    disposition: 'foreign and unknown claim links match across Problem Details and security headers, preserving association history and idempotency state',
  },
  'GET /v1/phone-matches/:sourceActivityId': {
    testName: 'synthetic phone claim associations are tenant scoped, versioned, paginated, and content-free',
    disposition: 'foreign source keys project like absent keys; direct associations are rechecked against current assignment scope',
  },
  'PUT /v1/phone-matches/:sourceActivityId': {
    testName: 'synthetic phone claim associations are tenant scoped, versioned, paginated, and content-free',
    disposition: 'foreign and unknown claim/source links match across Problem Details and security headers without association, audit or idempotency writes',
  },
  'GET /v1/claims/:claimId': {
    testName: 'AC-14 claim and client denial timing diagnostic interleaves foreign and unknown identifiers',
    disposition: 'foreign and unknown claim detail reads return the same 404 while timing is reported only as a local aggregate diagnostic',
  },
  'GET /v1/claims/:claimId/summary': {
    testName: 'AC-14 claim and client denial timing diagnostic interleaves foreign and unknown identifiers',
    disposition: 'foreign and unknown claim summary reads return the same 404 while timing is reported only as a local aggregate diagnostic',
  },
  'GET /v1/claims/:claimId/activity': {
    testName: 'activity projections refresh notes.read after a concurrent capability revocation',
    disposition: 'claim activity rechecks notes.read across a concurrent revocation and reveals the note only if the read linearized before revocation committed',
  },
  'GET /v1/clients/:clientId/activity': {
    testName: 'activity projections refresh notes.read after a concurrent capability revocation',
    disposition: 'client activity rechecks notes.read across a concurrent revocation and reveals the note only if the read linearized before revocation committed',
  },
  'GET /v1/clients/:clientId': {
    testName: 'AC-14 claim and client denial timing diagnostic interleaves foreign and unknown identifiers',
    disposition: 'foreign and unknown client profile reads return the same 404 while timing is reported only as a local aggregate diagnostic',
  },
  'GET /v1/claims/:claimId/documents': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown claim document lists return the same inaccessible-resource response',
  },
  'PATCH /v1/claims/:claimId/documents/:documentId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign document metadata edits under an inaccessible claim match unknown document IDs; source bytes/metadata remain unchanged',
  },
  'GET /v1/import-center/claimwizard-export-absences': {
    testFile:'server/test/claimwizard-export-end-worker.test.js',
    testName:'worker commits the terminal receipt and cursor together and a fresh reader recovers both generations',
    disposition:'Foreign and unavailable generations return the same conflict; a continuation requires the current membership, agency and verified generation pair.',
  },
  'POST /v1/import-center/provider-sync-proposals/:proposalId/conversion-intent/cancel': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'cancelling a foreign conversion intent returns the same inaccessible-resource response as an unknown proposal',
  },
  'GET /v1/import-center/provider-sync-proposals/:proposalId/reconciliation/rows/:rowNumber/resolution': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown omitted ordinals produce equivalent hidden-resource responses under the same authority',
  },
  'PUT /v1/import-center/provider-sync-proposals/:proposalId/reconciliation/rows/:rowNumber/resolution': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown omitted ordinals produce equivalent hidden-resource responses under the same authority',
  },
  'GET /v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception/correction/target-status': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'reading the verified destination status for a foreign and a missing origin yields equivalent hidden-resource responses',
  },
  'GET /v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception/correction': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown exception corrections under the same authority have equivalent hidden-resource responses',
  },
  'PUT /v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception/correction': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown exception corrections under the same authority have equivalent hidden-resource responses',
  },
  'GET /v1/import-center/provider-sync-proposals/:proposalId/exceptions': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown proposals return equivalent hidden-resource responses for exception history and admission',
  },
  'GET /v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown proposals return equivalent hidden-resource responses for exception history and admission',
  },
  'PUT /v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown proposals return equivalent hidden-resource responses for exception history and admission',
  },
  'GET /v1/import-center/provider-sync-proposals/:proposalId/reconciliation': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown proposal selections yield the same resource denial for the requested batch',
  },
  'GET /v1/import-center/provider-sync-proposals/:proposalId/conversion-intent': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'the reviewed conversion boundary matches foreign and missing proposal responses and preserves agency batch counts',
  },
  'POST /v1/import-center/provider-sync-proposals/:proposalId/convert-reviewed': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'the reviewed conversion boundary matches foreign and missing proposal responses and preserves agency batch counts',
  },
  'POST /v1/import-center/provider-sync-proposals/:proposalId/preview': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown provider proposal previews return the same inaccessible-resource response',
  },
  'POST /v1/import-center/provider-sync-proposals/:proposalId/convert': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown conversions match; they create no local batch/conversion, audit or idempotency record',
  },
  'GET /v1/import-center/batches/:batchId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown Import Center batch details return the same inaccessible-resource response',
  },
  'GET /v1/import-center/batches/:batchId/reversal-preview': {
    testName: 'authorized human converts provider proposals once and reconciles draft, applied, reversed, and replayed lineage',
    disposition: 'approved synthetic provider imports expose a reversible preview only after apply; reversal eligibility is asserted before the local batch is reversed',
  },
  'POST /v1/import-center/batches/:batchId/submit': {
    testName: 'authorized human converts provider proposals once and reconciles draft, applied, reversed, and replayed lineage',
    disposition: 'a reviewed synthetic import draft transitions to pending on submit and to applied only after a separate reviewer decision',
  },
  'POST /v1/import-center/batches/:batchId/cancel': {
    testName: 'authorized human converts provider proposals once and reconciles draft, applied, reversed, and replayed lineage',
    disposition: 'a synthetic import draft can be cancelled; linked proposal state and replay reflect the cancelled batch',
  },
  'POST /v1/import-center/batches/:batchId/decision': {
    testName: 'authorized human converts provider proposals once and reconciles draft, applied, reversed, and replayed lineage',
    disposition: 'independent reviewer approval applies the submitted synthetic import and updates its linked proposal lineage',
  },
  'POST /v1/import-center/batches/:batchId/reverse': {
    testName: 'authorized human converts provider proposals once and reconciles draft, applied, reversed, and replayed lineage',
    disposition: 'eligible applied synthetic imports can be reversed with preserved source lineage and no replayed claim creation',
  },
  'GET /v1/agency/workflow-drafts/:draftId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown workflow draft details return the same hidden-resource response',
  },
  'PATCH /v1/agency/workflow-drafts/:draftId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown draft edits match; source workflow state/version and audit remain unchanged',
  },
  'POST /v1/agency/workflow-drafts/:draftId/preview': {
    testName: 'workflow studio stores tenant draft graphs with guarded preview and no claim activation',
    disposition: 'workflow preview reports reachability and publish eligibility while asserting that it does not alter claim runtime or trigger external effects',
  },
  'POST /v1/agency/workflow-drafts/:draftId/publish': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown workflow publication attempts match and leave the foreign draft unchanged',
  },
  'POST /v1/agency/workflow-versions/:workflowId/rollback': {
    testName: 'workflow history rollback appends a new version and leaves existing claims pinned',
    disposition: 'foreign and unknown workflow rollback errors match across Problem Details and security headers; workflow history, audit and idempotency stay unchanged',
  },
  'POST /v1/agency/custom-field-backfills/:backfillId/submit': {
    testName: 'custom field backfill actions hide another tenant draft like unknown IDs',
    disposition: 'foreign and unknown submit actions return equivalent hidden-resource responses; the foreign draft, tenant audit, and denied idempotency state remain unchanged',
  },
  'POST /v1/agency/custom-field-backfills/:backfillId/decision': {
    testName: 'custom field backfill actions hide another tenant draft like unknown IDs',
    disposition: 'foreign and unknown decision actions return equivalent hidden-resource responses; the foreign draft, tenant audit, and denied idempotency state remain unchanged',
  },
  'POST /v1/agency/custom-field-backfills/:backfillId/cancel': {
    testName: 'custom field backfill actions hide another tenant draft like unknown IDs',
    disposition: 'foreign and unknown cancel actions return equivalent hidden-resource responses; the foreign draft, tenant audit, and denied idempotency state remain unchanged',
  },
  'GET /v1/agency/custom-field-backfills/:backfillId': {
    testName: 'custom field backfill actions hide another tenant draft like unknown IDs',
    disposition: 'foreign and unknown backfill details return equivalent hidden-resource responses and tenant A lists exclude the tenant B draft',
  },
  'POST /v1/claims/:claimId/documents/:documentId/content': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown claim-document uploads are indistinguishable; source metadata, audit, idempotency, and private storage remain untouched',
  },
  'POST /v1/claims/:claimId/document-template-artifacts/:draftId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown claim/template combinations match; denied generation creates no document, provenance, audit, idempotency outcome, or private object',
  },
  'POST /v1/claims/:claimId/documents': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown claim metadata creation return the same hidden-resource response and create no document, audit, or idempotency outcome',
  },
  'PATCH /v1/agency/access-policies/:role': {
    testName: 'mortgage-hidden roles cannot register, receive, or replay policy-source documents',
    disposition: 'Admin changes mortgage visibility with If-Match; hidden permission is rechecked on subsequent policy-source operations and restores in teardown',
  },
  'GET /v1/clients/:clientId/policy-documents': {
    testName: 'client policy intake accepts an optional policy/claim link, isolates scope, and keeps uploaded bytes quarantined',
    disposition: 'client policy-source listing is tenant/client scoped and omits metadata from mortgage-hidden roles',
  },
  'GET /v1/clients/:clientId/policy-documents/:documentId': {
    testName: 'mortgage-hidden roles cannot register, receive, or replay policy-source documents',
    disposition: 'hidden policy-source detail matches an unknown document and does not expose metadata; current visibility is rechecked after revocation',
  },
  'PATCH /v1/clients/:clientId/policy-documents/:documentId': {
    testName: 'client policy intake accepts an optional policy/claim link, isolates scope, and keeps uploaded bytes quarantined',
    disposition: 'metadata mutation is tenant/client scoped, versioned and serialized with linked claim lifecycle; uploaded-byte metadata stays immutable',
  },
  'POST /v1/clients/:clientId/policy-documents': {
    testName: 'mortgage-hidden roles cannot register, receive, or replay policy-source documents',
    disposition: 'hidden roles cannot register policy-source metadata; denied registration creates no row; replay rechecks current visibility',
  },
  'POST /v1/clients/:clientId/policy-documents/upload': {
    testName: 'mortgage-hidden roles cannot register, receive, or replay policy-source documents',
    disposition: 'hidden roles are denied before the private-storage receive boundary; the policy does not permit a blind intake',
  },
  'POST /v1/clients/:clientId/policy-documents/:documentId/content': {
    testName: 'mortgage-hidden roles cannot register, receive, or replay policy-source documents',
    disposition: 'hidden roles cannot attach bytes to existing policy-source metadata and no quarantine object or metadata mutation is created',
  },
  'GET /v1/clients/:clientId/policy-documents/:documentId/content': {
    testName: 'policy extraction drafts persist per tenant with versioned human review and no automatic profile mutation',
    disposition: 'policy-source bytes are withheld from mortgage-hidden roles and returned only to an authorized Admin after clean scan',
  },
  'POST /v1/platform/contact-challenge-key-requests/:requestId/cancel': {
    testName: 'OIDC staff authorization-code flow verifies synthetic tokens, creates a revocable session, and ignores demo actor headers',
    disposition: 'non-requester cancellation is compared with an unknown ID; key request state and append-only lifecycle history remain unchanged',
  },
  'POST /v1/platform/contact-challenge-key-requests/:requestId/decision': {
    testName: 'OIDC staff authorization-code flow verifies synthetic tokens, creates a revocable session, and ignores demo actor headers',
    disposition: 'a requester cannot self-approve; an independent operator review updates the request with an append-only reviewer event',
  },
  'PATCH /v1/platform/operators/:principalId': {
    testName: 'OIDC staff authorization-code flow verifies synthetic tokens, creates a revocable session, and ignores demo actor headers',
    disposition: 'operator updates require the global operator capability and an expected version; last active manager protection survives concurrent demotion',
  },
  'PATCH /v1/platform/support-grants/:grantId/activate': {
    testName: 'OIDC staff authorization-code flow verifies synthetic tokens, creates a revocable session, and ignores demo actor headers',
    disposition: 'a requester cannot activate a grant requested by another principal; foreign and unknown IDs match and source status/events/audit remain unchanged',
  },
  'PATCH /v1/platform/support-grants/:grantId/revoke': {
    testName: 'OIDC staff authorization-code flow verifies synthetic tokens, creates a revocable session, and ignores demo actor headers',
    disposition: 'a requester cannot revoke a grant requested by another principal; foreign and unknown IDs match and source status/events/audit remain unchanged',
  },
  'GET /v1/claims/:claimId/documents/:documentId': {
    testName: 'document download is role and tenant scoped, integrity checked, and audited',
    disposition: 'document detail enforces role and tenant scope; the same test coordinates claim reassignment against detail reads',
  },
  'GET /v1/claims/:claimId/documents/:documentId/content': {
    testName: 'document download is role and tenant scoped, integrity checked, and audited',
    disposition: 'download checks current document permission, claim assignment, classification, scan/status and hash; reassignment waits for active private reads and follow-up reads are denied',
  },
  'PUT /v1/claims/:claimId/documents/:documentId/publication': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign publication probes match unknown document IDs and preserve audience, revision, audit and idempotency state',
  },
  'GET /v1/portal/claims/:claimId/documents/:documentId/content': {
    testName: 'policyholder portal access and customer documents follow the versioned claim relationship',
    disposition: 'after unlink, portal download matches an unknown claim and does not expose document bytes to the former policyholder',
  },
  'POST /v1/agency/welcome-template/history/:version/restore': {
    testName: 'agency welcome template is editable with optimistic concurrency and remains local',
    disposition: 'version selects history inside the authenticated agency singleton; it is not a tenant identifier',
  },
  'POST /v1/agency/email-attachment-policy/history/:version/restore': {
    testName: 'incoming email attachment policy stays local, disabled by default, admin-only, and versioned',
    disposition: 'version selects history inside the authenticated agency singleton; it is not a tenant identifier',
  },
  'POST /v1/agency/ai-policy/history/:version/restore': {
    testName: 'AI policy settings are tenant-scoped proposals with execution disabled, admin-only, versioned, idempotent, and audited',
    disposition: 'version selects history inside the authenticated agency singleton; it is not a tenant identifier',
  },
  'PUT /v1/agency/ai-usage/reconciliations/:reservationId': {
    testName: 'AI usage reservations are tenant-bound, budget-atomic, idempotent, and settle from a versioned rate snapshot',
    disposition: 'foreign and unknown provider-started reservations have equivalent responses and replays; denied reviews create no idempotency outcome, and accepted reviews remain append-audited, versioned, and unable to mutate the immutable cost ledger',
  },
  'GET /v1/agency/retention-policy-drafts/:draftId/approval': {
    testName: 'retention policy draft actions hide foreign tenant IDs and preserve the source draft',
    disposition: 'foreign and unknown draft identifiers are compared in the tenant-scoped API test',
  },
  'POST /v1/agency/retention-policy-drafts/:draftId/approve': {
    testName: 'retention policy draft actions hide foreign tenant IDs and preserve the source draft',
    disposition: 'foreign and unknown draft identifiers are compared in the tenant-scoped API test',
  },
  'POST /v1/agency/members/:membershipId/history/:version/restore-label': {
    testName: 'agency admins can manage only existing tenant memberships with versioning, audit, and lockout protection',
    disposition: 'label-history restoration is checked for stale and current versions, expected restored state, terminal revocation, and replay behavior',
  },
  'POST /v1/agency/members/:membershipId/licenses/:licenseId/history/:version/restore': {
    testName: 'agency admins manage versioned adjuster licenses with recoverable history, terminal revocation, and tenant isolation',
    disposition: 'confirmed license-history restore reactivates the prior snapshot with version checks; missing, stale, inactive-member, overlap and terminal cases are rejected',
  },
  'POST /v1/agency/document-template-drafts/:draftId/generate-demo-pdf': {
    testName: 'document template reads, edits, previews, and PDF generation hide a foreign agency draft like an unknown ID',
    disposition: 'foreign and unknown demo-PDF generation return equivalent hidden-resource responses; no artifact mode or owner audit is emitted, and the template remains unchanged',
  },
  'GET /v1/agency/automation-rules/:ruleId/versions': {
    testName: 'automation rule lists and actions do not expose another tenant rule',
    disposition: 'foreign and unknown rule identifiers are compared across tenant rule reads and actions',
  },
  'POST /v1/agency/automation-rules/:ruleId/versions/:version/rollback': {
    testName: 'automation rule lists and actions do not expose another tenant rule',
    disposition: 'foreign and unknown rule identifiers are compared for rollback; foreign history/state is checked',
  },
  'PATCH /v1/agency/role-capabilities/:role': {
    testName: 'role capability history is tenant-bound, immutable, paginated, and restores as a new version',
    disposition: 'role is selected inside the verified agency; the route does not accept a tenant identifier',
  },
  'GET /v1/agency/role-capabilities/:role/history': {
    testName: 'role capability history is tenant-bound, immutable, paginated, and restores as a new version',
    disposition: 'role/history is selected inside the verified agency and rejects access through another membership',
  },
  'POST /v1/agency/role-capabilities/:role/history/:version/restore': {
    testName: 'role capability history is tenant-bound, immutable, paginated, and restores as a new version',
    disposition: 'role/history is selected inside the verified agency and rejects access through another membership',
  },
  'GET /v1/agency/access-policies/:role/history': {
    testName: 'access policy history is tenant-scoped, immutable, confirmed, versioned, and safely restorable',
    disposition: 'role/history is selected inside the verified agency and cursor scope is role-bound',
  },
  'POST /v1/agency/access-policies/:role/history/:version/restore': {
    testName: 'access policy history is tenant-scoped, immutable, confirmed, versioned, and safely restorable',
    disposition: 'role/history is selected inside the verified agency; restore requires confirmation and version match',
  },
  'GET /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs/:jobId': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown policy extraction job identifiers are compared under an accessible client/source',
  },
  'POST /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs/:jobId/cancel': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown policy extraction job cancellation is compared and foreign job state is preserved',
  },
  'GET /v1/claims/:claimId/portal-requests': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown claim portal-request lists use the same inaccessible-resource response',
  },
  'PATCH /v1/claims/:claimId/portal-requests/:requestId': {
    testName: 'staff portal request capabilities serialize list, update, and appointment replays with revocation',
    disposition: 'claim and request ownership plus current role capability are rechecked across update/replay; revocation cannot leave a stale write authorized',
  },
  'POST /v1/claims/:claimId/portal-requests/:requestId/schedule': {
    testName: 'scheduling a portal appointment hides a foreign request and creates no local calendar state',
    disposition: 'foreign and unknown portal requests match and denied scheduling creates no calendar event or audit record',
  },
  'GET /v1/claims/:claimId/mitigation-requests': {
    testName: 'inaccessible client and claim IDs have the same observable 404 shape as unknown IDs',
    disposition: 'foreign and unknown claim mitigation-request lists use the same inaccessible-resource response',
  },
  'PATCH /v1/claims/:claimId/mitigation-requests/:requestId': {
    testName: 'staff cannot update a mitigation request from another tenant claim',
    disposition: 'foreign and unknown request updates match while source status, response, version, and audit remain unchanged',
  },
  'GET /v1/claims/:claimId/mitigation-shares': {
    testName: 'agency administers Mitigation shares with tenant scope, version checks, expiry, revocation, and audit',
    disposition: 'share listings bind partner, claim, and agency; inaccessible claim IDs do not expose share metadata',
  },
  'POST /v1/claims/:claimId/mitigation-shares': {
    testName: 'agency administers Mitigation shares with tenant scope, version checks, expiry, revocation, and audit',
    disposition: 'share creation requires tenant-owned claim and partner and leaves no cross-tenant relationship on denial',
  },
  'PATCH /v1/claims/:claimId/mitigation-shares/:partnerId': {
    testName: 'agency administers Mitigation shares with tenant scope, version checks, expiry, revocation, and audit',
    disposition: 'share updates require current tenant scope and version; foreign records are not mutated or audited',
  },
  'POST /v1/mitigation/claims/:claimId/requests': {
    testName: 'Mitigation portal requests are isolated to explicitly shared work orders and return only their own responses',
    disposition: 'partner request intake requires an active, claim-specific share and exposes only its own request responses',
  },
  'GET /v1/mitigation/claims/:claimId/requests': {
    testName: 'Mitigation portal requests are isolated to explicitly shared work orders and return only their own responses',
    disposition: 'partner request reads require an active, claim-specific share and remain isolated from other work orders',
  },
};
const directTestLinkedReviews = new Set([
  ...extractionRouteReviews.map(([key])=>key),
  ...notesRouteReviews.map(([key])=>key),
  ...activityRouteReviews.map(([key])=>key),
  ...calendarEventRouteReviews.map(([key])=>key),
  ...claimRelationshipHistoryReviews.map(([key])=>key),
  ...membershipHistoryReviews.map(([key])=>key),
  'GET /v1/agency/members/:membershipId/licenses',
  'POST /v1/agency/members/:membershipId/licenses',
  'PATCH /v1/agency/members/:membershipId/licenses/:licenseId',
  'POST /v1/agency/members/:membershipId/history/:version/restore-label',
  'POST /v1/agency/members/:membershipId/licenses/:licenseId/history/:version/restore',
  'POST /v1/auth/portal/login/:agencyId',
  'GET /v1/claims/:claimId/documents/:documentId/content',
  'PATCH /v1/properties/:propertyId',
  'PATCH /v1/policies/:policyId',
  'PATCH /v1/claims/:claimId',
  'PATCH /v1/agency/members/:membershipId',
  'PATCH /v1/agency/retention-holds/:holdId/release',
  'GET /v1/claims/:claimId/portal-requests',
  'PUT /v1/finance/source-rows/:sourceRowId/annotation',
  'DELETE /v1/finance/source-rows/:sourceRowId/annotation',
  'POST /v1/agency/email-attachment-quarantines/:quarantineId/transitions',
  'PATCH /v1/agency/support-grants/:grantId/review',
  'PATCH /v1/agency/support-grants/:grantId/revoke',
  'PATCH /v1/agency/retention-policy-drafts/:draftId',
  'GET /v1/agency/retention-policy-drafts/:draftId/preview',
  'GET /v1/agency/automation-rules/:ruleId',
  'PATCH /v1/agency/automation-rules/:ruleId',
  'POST /v1/agency/automation-rules/:ruleId/dry-run',
  'POST /v1/agency/automation-rules/:ruleId/proposals',
  'PATCH /v1/agency/mitigation-partners/:partnerId',
  'GET /v1/agency/custom-fields/:fieldId',
  'PATCH /v1/agency/custom-fields/:fieldId',
  'PATCH /v1/agency/invitation-drafts/:draftId',
  'DELETE /v1/agency/invitation-drafts/:draftId',
  'GET /v1/agency/document-template-drafts/:draftId',
  'PATCH /v1/agency/document-template-drafts/:draftId',
  'POST /v1/agency/document-template-drafts/:draftId/preview',
  'POST /v1/agency/document-template-drafts/:draftId/generate-demo-pdf',
  'POST /v1/agency/workflow-drafts/:draftId/preview',
  'POST /v1/agency/access-policies/:role/history/:version/restore',
  'PUT /v1/agency/ai-usage/reconciliations/:reservationId',
  'GET /v1/import-center/sync-checkpoints/:source/page-review',
  'GET /v1/import-center/sync-checkpoints/:source/page-reviews',
  'POST /v1/import-center/sync-checkpoints/:source/page-review',
  'PATCH /v1/import-center/sync-checkpoints/:source/page-review',
  'PATCH /v1/import-center/sync-checkpoints/:source',
  'GET /v1/clients/:clientId/policyholders',
  'POST /v1/clients/:clientId/policyholders',
  'PATCH /v1/clients/:clientId/policyholders/:policyholderId',
  'DELETE /v1/clients/:clientId/policyholders/:policyholderId',
  'GET /v1/claims/:claimId/policyholders',
  'POST /v1/claims/:claimId/transitions',
  'GET /v1/claims/:claimId',
  'GET /v1/claims/:claimId/summary',
  'GET /v1/claims/:claimId/activity',
  'GET /v1/clients/:clientId/activity',
  'GET /v1/clients/:clientId',
  'PATCH /v1/claims/:claimId/portal-requests/:requestId',
  'POST /v1/agency/custom-field-backfills/:backfillId/submit',
  'POST /v1/agency/custom-field-backfills/:backfillId/decision',
  'POST /v1/agency/custom-field-backfills/:backfillId/cancel',
  'GET /v1/agency/custom-field-backfills/:backfillId',
  'POST /v1/claims/:claimId/documents/:documentId/content',
  'POST /v1/claims/:claimId/document-template-artifacts/:draftId',
  'POST /v1/claims/:claimId/documents',
  'POST /v1/portal-delivery/key-changes/:requestId/decision',
  'POST /v1/claims/:claimId/portal-requests/:requestId/schedule',
  'GET /v1/claims/:claimId/mitigation-requests',
  'PATCH /v1/claims/:claimId/mitigation-requests/:requestId',
  'GET /v1/claims/:claimId/mitigation-shares',
  'POST /v1/claims/:claimId/mitigation-shares',
  'PATCH /v1/claims/:claimId/mitigation-shares/:partnerId',
  'POST /v1/mitigation/claims/:claimId/requests',
  'GET /v1/mitigation/claims/:claimId/requests',
  'POST /v1/agency/support-access-policy/history/:version/restore',
  'POST /v1/agency/custom-fields/:fieldId/backfills',
  'PATCH /v1/clients/:clientId',
  'POST /v1/clients/:clientId/contact-verification-challenges',
  'POST /v1/clients/:clientId/contact-verification-challenges/:challengeId/verify',
  'GET /v1/properties/:propertyId',
  'GET /v1/policies/:policyId',
  'GET /v1/claims/:claimId/assignees',
  'POST /v1/claims/:claimId/assignments',
  'POST /v1/agency/integration-connections/:connectionId/demo-events',
  'GET /v1/claims/:claimId/signature-assignees',
  'GET /v1/signature-packets/:packetId',
  'POST /v1/approvals/:approvalId/apply-signature-packet',
  'GET /v1/approvals/:approvalId',
  'PATCH /v1/approvals/:approvalId',
  'POST /v1/approvals/:approvalId/submit',
  'POST /v1/approvals/:approvalId/cancel',
  'GET /v1/tasks/:taskId',
  'GET /v1/tasks/:taskId/checklist',
  'POST /v1/tasks/:taskId/checklist-items',
  'PATCH /v1/tasks/:taskId/checklist-items/:itemId',
  'PATCH /v1/tasks/:taskId',
  'POST /v1/platform/contact-challenge-key-requests/:requestId/decision',
  'POST /v1/platform/contact-challenge-key-requests/:requestId/cancel',
  'PATCH /v1/platform/operators/:principalId',
  'PATCH /v1/platform/support-grants/:grantId/activate',
  'PATCH /v1/platform/support-grants/:grantId/revoke',
  'GET /v1/portal/claims/:claimId/welcome',
  'GET /v1/portal/claims/:claimId/documents/:documentId/content',
  'POST /v1/portal/claims/:claimId/requests',
  'GET /v1/portal/claims/:claimId/requests',
  'GET /v1/agency/workflow-drafts/:draftId',
  'PATCH /v1/agency/workflow-drafts/:draftId',
  'POST /v1/agency/workflow-drafts/:draftId/publish',
  'POST /v1/agency/workflow-versions/:workflowId/rollback',
  'GET /v1/agency/automation-scheduled-actions/:actionId/events',
  'POST /v1/agency/automation-scheduled-actions/:actionId/cancel',
  'GET /v1/clients/:clientId/custom-fields',
  'PATCH /v1/clients/:clientId/custom-fields',
  'GET /v1/claims/:claimId/custom-fields',
  'PATCH /v1/claims/:claimId/custom-fields',
  'POST /v1/import-center/provider-sync-proposals/:proposalId/conversion-intent/cancel',
  'GET /v1/import-center/provider-sync-proposals/:proposalId/reconciliation/rows/:rowNumber/resolution',
  'PUT /v1/import-center/provider-sync-proposals/:proposalId/reconciliation/rows/:rowNumber/resolution',
  'GET /v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception/correction/target-status',
  'GET /v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception/correction',
  'PUT /v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception/correction',
  'GET /v1/import-center/provider-sync-proposals/:proposalId/exceptions',
  'GET /v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception',
  'PUT /v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception',
  'GET /v1/import-center/provider-sync-proposals/:proposalId/reconciliation',
  'GET /v1/import-center/provider-sync-proposals/:proposalId/conversion-intent',
  'POST /v1/import-center/provider-sync-proposals/:proposalId/convert-reviewed',
  'POST /v1/import-center/provider-sync-proposals/:proposalId/preview',
  'POST /v1/import-center/provider-sync-proposals/:proposalId/convert',
  'GET /v1/import-center/batches/:batchId',
  'GET /v1/import-center/batches/:batchId/reversal-preview',
  'POST /v1/import-center/batches/:batchId/submit',
  'POST /v1/import-center/batches/:batchId/cancel',
  'POST /v1/import-center/batches/:batchId/decision',
  'POST /v1/import-center/batches/:batchId/reverse',
  'DELETE /v1/clients/:clientId',
  'POST /v1/clients/:clientId/restore',
  'GET /v1/claims/:claimId/documents',
  'GET /v1/claims/:claimId/documents/:documentId',
  'PUT /v1/claims/:claimId/documents/:documentId/publication',
  'PATCH /v1/claims/:claimId/documents/:documentId',
  'DELETE /v1/properties/:propertyId',
  'DELETE /v1/policies/:policyId',
  'GET /v1/clients/:clientId/mortgages',
  'GET /v1/properties/:propertyId/mortgages',
  'POST /v1/properties/:propertyId/mortgages',
  'GET /v1/properties/:propertyId/mortgages/:mortgageId',
  'PATCH /v1/properties/:propertyId/mortgages/:mortgageId',
  'DELETE /v1/properties/:propertyId/mortgages/:mortgageId',
  'GET /v1/exports/claims/jobs/:jobId',
  'POST /v1/exports/claims/jobs/:jobId/cancel',
  'DELETE /v1/exports/:exportId',
  'GET /v1/exports/:exportId/content',
  'GET /v1/claims/:claimId/workflow',
  'GET /v1/support-tickets/:ticketId',
  'PATCH /v1/support-tickets/:ticketId',
  'POST /v1/agency/integration-inbox/:eventId/triage',
  'POST /v1/agency/integration-inbox/:eventId/resolve',
  'POST /v1/agency/integration-inbox/drafts/:draftId/reject',
  'GET /v1/email-matches/:sourceMessageId',
  'PUT /v1/email-matches/:sourceMessageId',
  'GET /v1/phone-matches/:sourceActivityId',
  'PUT /v1/phone-matches/:sourceActivityId',
  'POST /v1/approvals/:approvalId/apply-client-claim-intake',
  'POST /v1/portal-delivery/reviews/:intentId/decision',
  'POST /v1/approvals/:approvalId/decision',
  'POST /v1/approvals/:approvalId/apply-internal-task',
  'GET /v1/clients/:clientId/policy-documents',
  'GET /v1/clients/:clientId/policy-documents/:documentId',
  'PATCH /v1/clients/:clientId/policy-documents/:documentId',
  'POST /v1/clients/:clientId/policy-documents',
  'POST /v1/clients/:clientId/policy-documents/upload',
  'POST /v1/clients/:clientId/policy-documents/:documentId/content',
  'GET /v1/clients/:clientId/policy-documents/:documentId/content',
  'GET /v1/portal/claims/:claimId/appointments',
  'POST /v1/agency/welcome-template/history/:version/restore',
  'POST /v1/agency/email-attachment-policy/history/:version/restore',
  'POST /v1/agency/ai-policy/history/:version/restore',
  'POST /v1/portal-delivery/key-registrations/:requestId/decision',
  'POST /v1/portal-delivery/provider-credentials/:requestId/decision',
  'GET /v1/agency/retention-policy-drafts/:draftId/approval',
  'POST /v1/agency/retention-policy-drafts/:draftId/approve',
  'GET /v1/agency/automation-rules/:ruleId/versions',
  'POST /v1/agency/automation-rules/:ruleId/versions/:version/rollback',
  'PATCH /v1/agency/role-capabilities/:role',
  'GET /v1/agency/role-capabilities/:role/history',
  'POST /v1/agency/role-capabilities/:role/history/:version/restore',
  'PATCH /v1/agency/access-policies/:role',
  'GET /v1/agency/access-policies/:role/history',
  'GET /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs/:jobId',
  'POST /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs/:jobId/cancel',
]);

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patternForRoute = route => new RegExp(route.split('/').map(segment => (
  // Param values may appear as `${id}` in a template URL or as a concrete
  // synthetic value (for example `/role-capabilities/adjuster`) in a test.
  segment.startsWith(':') ? String.raw`(?:\$\{[^}]+\}|['"]\s*\+\s*[A-Za-z_$][\w$.]*(?:\[[^\]\n]{1,80}\])?(?:\s*\+\s*['"])?|[A-Za-z0-9._~%-]+)` : escapeRegExp(segment)
)).join('/'));
const testDeclarations = [...tests.matchAll(/test\(\s*(['"])(.*?)\1/g)].map(declaration => ({
  name: declaration[2],
  index: declaration.index,
  line: tests.slice(0, declaration.index).split('\n').length,
}));
const testContextForOffset = offset => [...testDeclarations].reverse().find(test => test.index <= offset) ?? null;
const expandTestUrlAliases = source => {
  const assignments = [...source.matchAll(/(?:\b(?:const|let)\s+|,\s*)([A-Za-z_$][\w$]*)\s*=\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g)];
  const values = new Map();
  for (let pass = 0; pass < assignments.length; pass += 1) {
    let changed = false;
    for (const assignment of assignments) {
      const [, name, literal] = assignment;
      const content = literal.slice(1, -1);
      const resolved = content.replace(/\$\{([A-Za-z_$][\w$]*)\}/g, (expression, reference) => values.get(reference) ?? expression);
      if (!values.has(name) || values.get(name) !== resolved) { values.set(name, resolved); changed = true; }
    }
    if (!changed) break;
  }
  const expanded = source.replace(/\$\{([A-Za-z_$][\w$]*)\}/g, (expression, reference) => values.get(reference) ?? expression);
  return `${source}\n${expanded}\n${[...values].map(([name, value]) => `${name}=${value}`).join('\n')}`;
};
const testContainsRequestEvidence = (method, route, testName) => {
  const declarationIndex = testDeclarations.findIndex(test => test.name === testName);
  if (declarationIndex < 0) return false;
  const declaration = testDeclarations[declarationIndex];
  const end = testDeclarations[declarationIndex + 1]?.index ?? tests.length;
  const testSource = expandTestUrlAliases(tests.slice(declaration.index, end));
  const methodPattern = new RegExp(`method\\s*:\\s*['"]${method}['"]`);
  return methodPattern.test(testSource) && patternForRoute(route).test(testSource);
};
const focusedCorpus=await Promise.all([...registeredApiTests].filter(file=>file!==testsFile).map(async file=>{const source=await readFile(path.join(root,file),'utf8');const declarations=[...source.matchAll(/test\(\s*(['"])(.*?)\1/g)].map(m=>({name:m[2],index:m.index,line:source.slice(0,m.index).split('\n').length}));return{file,source,declarations};}));
const findPathShapeReferences = route => {
  const pattern = patternForRoute(route);
  const matcher = new RegExp(pattern.source, 'g');
  const references = new Map();
  let found;
  while ((found = matcher.exec(tests))) {
    const context = testContextForOffset(found.index);
    if (context) references.set(context.name, { testName: context.name, testLine: context.line });
  }
  if(!references.size)for(const item of focusedCorpus){const matcher=new RegExp(pattern.source,'g');let found;while((found=matcher.exec(item.source))){const context=[...item.declarations].reverse().find(test=>test.index<=found.index);if(context)references.set(item.file+':'+context.name,{testName:context.name,testLine:context.line,evidenceFile:item.file});}if(references.size>=8)break;}
  return [...references.values()].slice(0, 8);
};
const routePattern = /app\.(get|post|patch|put|delete)\(\s*(['"])(\/v1\/[^'"]+)\2/gi;
// Checkpoint reconciliation: helper-built positive response cases already present in the current API suite.
Object.assign(reviewedRoutes,{
  "GET /v1/agency/documents/:documentId/retention-consent-command": {
    "testName": "Durable family consent and command fences exercise the global OpenAPI observer with actual native sources",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "GET /v1/agency/documents/:documentId/retention-consent-preview": {
    "testName": "Durable family consent and command fences exercise the global OpenAPI observer with actual native sources",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "GET /v1/agency/documents/:documentId/retention-consents/:requestId": {
    "testName": "Durable family consent and command fences exercise the global OpenAPI observer with actual native sources",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "GET /v1/agency/documents/:documentId/retention-plans": {
    "testName": "Durable family consent and command fences exercise the global OpenAPI observer with actual native sources",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "GET /v1/agency/documents/:documentId/retention-plans/:planId": {
    "testName": "Durable family consent and command fences exercise the global OpenAPI observer with actual native sources",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "GET /v1/carriers/:carrierId": {
    "testName": "Carrier catalog, durable outcomes and asset lineage exercise positive responses in the global OpenAPI collector",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "GET /v1/carriers/:carrierId/versions": {
    "testName": "Carrier catalog, durable outcomes and asset lineage exercise positive responses in the global OpenAPI collector",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "PATCH /v1/carriers/:carrierId": {
    "testName": "Carrier catalog, durable outcomes and asset lineage exercise positive responses in the global OpenAPI collector",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "POST /v1/agency/documents/:documentId/retention-consent-command/cancel": {
    "testName": "Durable family consent and command fences exercise the global OpenAPI observer with actual native sources",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "POST /v1/agency/documents/:documentId/retention-consents/:requestId/decisions": {
    "testName": "Durable family consent and command fences exercise the global OpenAPI observer with actual native sources",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "POST /v1/agency/documents/:documentId/retention-consents/:requestId/revoke": {
    "testName": "Durable family consent and command fences exercise the global OpenAPI observer with actual native sources",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "POST /v1/agency/logo-assets/:assetId/scan-lifecycle": {
    "testName": "agency Admin logo intake routes enforce closed references and current authority",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "POST /v1/claims/:claimId/mitigation-document-command/cancel": {
    "testName": "Explicit Partner document publication operations have current closed positive OpenAPI coverage",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "POST /v1/claims/:claimId/mitigation-request-write-intent/cancel": {
    "testName": "Mitigation request durable outcome future fence and exact read exercise closed positive OpenAPI responses",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "POST /v1/claims/:claimId/mitigation-share-write-intent/cancel": {
    "testName": "Mitigation share durable outcome and future fence exercise closed positive responses in the global OpenAPI collector",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "POST /v1/finance/source-rows/:sourceRowId/annotation-write-intents/:kind/cancel": {
    "testName": "financial annotation original command lookup and future fence expose only scoped references",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  },
  "POST /v1/mitigation/claims/:claimId/request-creation-intent/cancel": {
    "testName": "External Mitigation creation recovery returns closed current-owner positive OpenAPI metadata",
    "disposition": "Current closed positive OpenAPI response is exercised by the registered central API test, including helper-built URLs; this reference does not independently establish tenant-isolation or staging coverage."
  }
});
const routes = [];
let match;
while ((match = routePattern.exec(app))) {
  const method = match[1].toUpperCase();
  const route = match[3];
  if (!route.includes(':') && route!=='/v1/import-center/claimwizard-export-absences') continue;
  const key = `${method} ${route}`;
  const line = app.slice(0, match.index).split('\n').length;
  const explicit = reviewedRoutes[key];
  const testReferences = findPathShapeReferences(route);
  const literalMatch = testReferences.length > 0;
  if (explicit) {
    const evidenceSource=explicit.testFile?await readFile(path.join(root,explicit.testFile),'utf8'):tests;
    if(explicit.testFile)assert.ok(tests.includes("import './"+path.basename(explicit.testFile)+"'")||registeredApiTests.has(explicit.testFile),`${key} focused evidence is registered in the API suite`);
    assert.match(evidenceSource, new RegExp(`test\\(['"]${escapeRegExp(explicit.testName)}['"]`), `${key} evidence test exists`);
    if (directTestLinkedReviews.has(key)) assert.ok(testContainsRequestEvidence(method, route, explicit.testName), `${key} evidence test contains a matching method and route-shaped request`);
  }
  routes.push({
    method,
    route,
    appLine: line,
    scope: route.startsWith('/v1/platform/') ? 'platform-operator'
      : route.startsWith('/v1/portal/') ? 'policyholder-session'
      : route.startsWith('/v1/mitigation/') ? 'mitigation-share'
      : route.startsWith('/v1/auth/') ? 'authentication-boundary'
      : 'verified-agency-or-resource',
    evidenceKind: explicit ? 'manual-review' : literalMatch ? 'path-shape-match' : 'unmapped',
    ...(explicit ? { testName: explicit.testName, review: explicit.disposition, ...(explicit.testFile?{evidenceFile:explicit.testFile}:{}),
      ...(directTestLinkedReviews.has(key) ? { requestEvidence: 'method-and-route-shape' } : {}) }
      : literalMatch ? { evidenceFile: testReferences[0]?.evidenceFile??testsFile, candidateTestReferences: testReferences, evidenceLimit: 'a generated URL path has this shape inside these test contexts; method/assertion linkage is not independently established by this matcher' }
      : {}),
  });
}

const routeKeys = new Set(routes.map(route => `${route.method} ${route.route}`));
const staleReviewEntries = Object.keys(reviewedRoutes).filter(key => !routeKeys.has(key));
const unmapped = routes.filter(route => route.evidenceKind === 'unmapped');
assert.deepEqual(staleReviewEntries, [], 'manual route reviews must still correspond to registered routes');
assert.deepEqual(unmapped.map(({ method, route }) => `${method} ${route}`), [], 'every dynamic route needs at least a path-shape match or explicit review');

const inventory = {
  generatedAt: new Date().toISOString(),
  source: { app: appFile, apiTests: testsFile },
  routeCount: routes.length,
  evidenceCounts: routes.reduce((counts, route) => {
    counts[route.evidenceKind] = (counts[route.evidenceKind] ?? 0) + 1;
    return counts;
  }, {}),
  limitations: [
    'This inventory includes dynamic /v1 routes and the ClaimWizard export comparison with generation selectors; it is not a complete route authorization proof.',
    'path-shape-match confirms a matching URL shape appears in central or explicitly registered focused API test source; it does not establish method/assertion linkage or tenant-isolation proof.',
    'requestEvidence=method-and-route-shape confirms the named test contains both method and URL shape; it does not prove the request result or replace staging validation.',
    'other manual-review entries record a reviewed test reference and scope rationale; they do not replace timing or staging validation.',
  ],
  routes,
};
await writeFile(path.join(root, outputFile), `${JSON.stringify(inventory, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({
  output: outputFile,
  routeCount: inventory.routeCount,
  evidenceCounts: inventory.evidenceCounts,
  unmapped: unmapped.length,
  externalConnections: false,
}, null, 2)}\n`);
