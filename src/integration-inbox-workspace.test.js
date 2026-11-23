import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  clearIntegrationInboxRecords,
  integrationInboxAccessDenied,
  integrationInboxContextKey,
  integrationInboxClaimSearchQuery,
  integrationInboxClaimSearchIsCurrent,
  integrationInboxEventLabel,
  mergeIntegrationInboxClaimSearchResults,
  integrationInboxProviderLabel,
  integrationInboxQuery,
  integrationInboxReadFailure,
  reconcileIntegrationInboxReadResults,
  integrationInboxStatusLabel,
  unmatchedEmailNextStep,
} from './integration-inbox-workspace.js';

test('unmatched synthetic email intake resumes only incomplete, unassociated classification states', () => {
  assert.equal(unmatchedEmailNextStep(null), 'receive');
  assert.equal(unmatchedEmailNextStep({ status: 'received' }), 'triage');
  assert.equal(unmatchedEmailNextStep({ status: 'needs_review', candidateClaimIds: [] }), 'draft');
  assert.equal(unmatchedEmailNextStep({ status: 'needs_review', candidateClaimIds: ['claim-demo'] }), 'skip');
  assert.equal(unmatchedEmailNextStep({ status: 'drafted' }), 'complete');
  for (const status of ['associated', 'ignored', 'unexpected']) assert.equal(unmatchedEmailNextStep({ status }), 'skip');
});

test('integration inbox access revocation clears tenant records and fences in-flight pages', () => {
  const state = {
    request: 7, draftRequest: 3, mutationRequest: 4, actor: 'admin-a', status: 'needs_review', provider: 'gmail', query: 'Policyholder private search', connections: [{ id: 'connection-demo' }], events: [{ id: 'event-demo' }],
    drafts: [{ id: 'draft-demo' }], claims: [{ id: 'claim-demo' }], cursor: 'events-cursor', draftCursor: 'draft-cursor',
    reviewCandidates: new Map([['event-demo', ['claim-demo']]]), resolveClaims: new Map([['event-demo', 'claim-demo']]), claimSearches: new Map([['event-demo', { query: 'private', items: [{ id: 'claim-demo' }] }]]), preparedEmailApprovals: new Map([['email-demo', 'approval-demo']]),
    error: 'stale', message: 'stale', loaded: true, loading: true, eventsMoreLoading: true, draftsMoreLoading: true, claimsLoading: true, busy: 'event-demo', accessDenied: true, readErrors: { drafts: 'stale' },
  };
  clearIntegrationInboxRecords(state, 'adjuster-a');
  assert.equal(state.request, 8);assert.equal(state.draftRequest, 4);assert.equal(state.mutationRequest, 5);assert.equal(state.actor, 'adjuster-a');
  for (const key of ['connections', 'events', 'drafts', 'claims']) assert.deepEqual(state[key], []);
  for (const key of ['cursor', 'draftCursor']) assert.equal(state[key], null);
  for (const key of ['error', 'message', 'busy']) assert.equal(state[key], '');
  assert.equal(state.reviewCandidates.size, 0);assert.equal(state.resolveClaims.size, 0);
  assert.equal(state.preparedEmailApprovals.size, 0);
  assert.equal(state.loaded, false);assert.equal(state.loading, false);assert.equal(state.eventsMoreLoading, false);assert.equal(state.draftsMoreLoading, false);assert.equal(state.claimsLoading, false);assert.equal(state.accessDenied, false);
  assert.deepEqual(state.readErrors, {});
  assert.equal(state.query,'','free-text search must not cross agency boundaries');
  assert.equal(state.status,'needs_review','the enum status filter is non-sensitive UI state');
  assert.equal(state.provider,'gmail','the enum provider filter is non-sensitive UI state');
});

test('integration inbox draft pagination fences responses after refresh or authorization changes', async () => {
  const source = await readFile(new URL('./integration-inbox-workspace.js', import.meta.url), 'utf8');
  const drafts = source.match(/async function loadDrafts\(\{ append = false \} = \{\}\) \{[\s\S]*?\n  \}\n\n  function activate/)?.[0] ?? '';
  assert.notEqual(drafts, '', 'draft pagination loader should exist');
  assert.match(drafts, /const request = \+\+state\.draftRequest/);
  assert.match(drafts, /request === state\.draftRequest && currentActor === actor\(\) && state\.actor === currentActor && canManage\(\) && !state\.accessDenied/);
  assert.match(source, /function clearIntegrationInboxRecords\(state, nextActor = ''\) \{\s*state\.request\+\+;\s*state\.draftRequest\+\+/);
  assert.match(source, /async function load\(\{ append = false, refreshDrafts = !append \} = \{\}\) \{[\s\S]*?if \(refreshDrafts\) \{ state\.draftRequest\+\+/);
});

test('event refresh and pagination preserve a separately paginated classification-draft list', async () => {
  const source = await readFile(new URL('./integration-inbox-workspace.js', import.meta.url), 'utf8');
  const loader = source.match(/async function load\(\{ append = false, refreshDrafts = !append \} = \{\}\) \{[\s\S]*?\n  \}\n\n  const selectField/)?.[0] ?? '';
  assert.notEqual(loader, '', 'the inbox loader should expose independent draft refresh behavior');
  assert.match(loader, /refreshDrafts \? api\('\/v1\/agency\/integration-inbox\/drafts\?limit=25'\) : Promise\.resolve\(\{ items: state\.drafts, nextCursor: state\.draftCursor \}\)/);
  assert.match(loader, /reconcileIntegrationInboxReadResults\(\{\s*current: state, results, append, refreshDrafts/);
  assert.match(source, /else if \(name === 'drafts' && refreshDrafts\) \{\s*next\.drafts = Array\.isArray\(page\.items\) \? page\.items : \[\];\s*next\.draftCursor = typeof page\.nextCursor === 'string' && page\.nextCursor \? page\.nextCursor : null;/);
  assert.match(loader, /state\.eventsMoreLoading = false/);
  assert.match(source, /state\.events = \[\]; state\.cursor = null; state\.loaded = false; void load\(\{ refreshDrafts: false \}\)/);
  assert.match(source, /if \(!canManage\(\) \|\| state\.draftsMoreLoading\) return/);
  assert.match(source, /state\.draftsMoreLoading = true/);
  assert.match(source, /state\.draftsMoreLoading = false; render\(\)/);
  assert.doesNotMatch(source, /state\.moreLoading/);
});

test('integration inbox cache identity includes selected agency and staff boundary cleanup invalidates it', async () => {
  const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const contextKey = demo.match(/function localIntegrationInboxContextKey\(\)\{[^\n]*/)?.[0] ?? '';
  assert.notEqual(contextKey, '', 'integration inbox context key should exist');
  for (const field of ['selectedAgency?.agencyId', 'snapshot.mode', 'integrationInboxContextKey({', 'accessManage:localApiCapabilityDecision', 'claimsRead:localApiCapabilityDecision', 'claimsWrite:localApiCapabilityDecision']) assert.ok(contextKey.includes(field), `context key should include ${field}`);
  assert.match(demo, /actor:localIntegrationInboxContextKey/);
  const clearWorkspace = demo.match(/function clearStaffClaimsWorkspace\(\{preservePersonalViews=false\}=\{\}\)[^\n]*/)?.[0] ?? '';
  assert.match(clearWorkspace, /localIntegrationInboxWorkspace\?\.authorizationChanged\(\)/);
  const base={actor:'admin-a',mode:'workspace-unavailable',agencyId:'agency-a',membershipId:'member-a',role:'Admin',accessManage:'allowed',claimsRead:'allowed',claimsWrite:'allowed'};
  const key=integrationInboxContextKey(base);
  for(const [field,value] of [['agencyId','agency-b'],['membershipId','member-b'],['mode','agency-selection-required'],['accessManage','denied'],['claimsRead','denied'],['claimsWrite','denied']]){
    assert.notEqual(integrationInboxContextKey({...base,[field]:value}),key,`changing ${field} must invalidate the cache`);
  }
});

test('synthetic attachment intake uses fixed metadata, the tenant policy version, and local quarantine only', async () => {
  const source = await readFile(new URL('./integration-inbox-workspace.js', import.meta.url), 'utf8');
  const fixtures = source.match(/const EMAIL_ATTACHMENT_FIXTURES = Object\.freeze\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';
  assert.notEqual(fixtures, '', 'only enumerated synthetic attachment metadata is accepted');
  for (const name of ['policy-demo.pdf', 'estimate-demo.pdf', 'photo-demo.jpg', 'correspondence-demo.pdf']) assert.ok(fixtures.includes(name));
  assert.doesNotMatch(fixtures, /base64|gmail\.googleapis\.com/i);
  const intake = source.match(/async function simulateEmailAttachmentIntake\([\s\S]*?\n  \}/)?.[0] ?? '';
  assert.notEqual(intake, '', 'the Inbox exposes a connected local intake action');
  assert.match(intake, /canManage\(\)/);
  assert.match(intake, /email-attachment-policy\/evaluate-demo/);
  assert.match(intake, /email-attachment-quarantines/);
  assert.match(intake, /policy\.version/);
  assert.match(intake, /metadataOnly !== true/);
  assert.match(intake, /containsFileBytes !== false/);
  assert.match(intake, /if \(!evaluated\.accepted\)/);
  assert.doesNotMatch(intake, /gmail\.googleapis\.com|upload/i);
  assert.match(source, /dataset\.inboxAction = 'attachment-intake'/);
});

test('integration inbox workspace is loaded on demand with visible loading and retry states', async () => {
  const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.doesNotMatch(demo, /import\s*\{\s*createIntegrationInboxWorkspace/,
    'the integration inbox implementation should not be part of the initial static graph');
  const loader = demo.match(/function loadLocalIntegrationInboxWorkspaceModule\(root\)\{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.notEqual(loader, '', 'on-demand loader should exist');
  assert.match(loader, /import\('\.\/integration-inbox-workspace\.js'\)/);
  assert.match(loader, /setAttribute\('role','status'\)/, 'module loading should be announced accessibly');
  assert.match(loader, /setAttribute\('role','alert'\)/, 'module load errors should be announced');
  assert.match(loader, /retry\.addEventListener\('click'/, 'load errors should offer a retry action');
  const renderer = demo.match(/function renderIntegrationAdminActions\(\)\s*\{[\s\S]*?(?=\nfunction )/)?.[0] ?? '';
  assert.match(renderer, /else loadLocalIntegrationInboxWorkspaceModule\(inboxRoot\)/,
    'the module should load when the integrations screen is active');
});

test('integration inbox mutations fence late responses and finalizers after tenant changes', async () => {
  const source = await readFile(new URL('./integration-inbox-workspace.js', import.meta.url), 'utf8');
  assert.match(source, /mutationRequest: 0/);
  assert.match(source, /state\.mutationRequest\+\+/);
  const mutationMethods=['createProposal','simulate','triage','resolve','rejectDraft'];
  for(const name of mutationMethods){
    const method=source.match(new RegExp(`async function ${name}\\([\\s\\S]*?\\n  \\}`))?.[0]??'';
    assert.notEqual(method,'',`${name} should exist`);
    assert.match(method,/const mutation=beginMutation\(\)/,`${name} should capture workspace generation`);
    assert.match(method,/if\(!mutation\.isCurrent\(\)\)return/,`${name} should discard late responses`);
    assert.match(method,/finally\s*\{\s*if\(mutation\.isCurrent\(\)\)/,`${name} should not clear another tenant's busy state`);
  }
});

test('denied draft pagination clears the entire inbox snapshot instead of retaining hidden rows', async () => {
  const source = await readFile(new URL('./integration-inbox-workspace.js', import.meta.url), 'utf8');
  const drafts = source.match(/async function loadDrafts\([\s\S]*?\n  \}\n\n  function activate/)?.[0] ?? '';
  assert.notEqual(drafts, '', 'draft pagination loader should exist');
  assert.match(drafts, /integrationInboxAccessDenied\(error\)/);
  assert.match(drafts, /clearActorData\(currentActor\)[\s\S]*state\.accessDenied\s*=\s*true/);
  assert.match(source, /const clearActorData = nextActor => \{\s*clearIntegrationInboxRecords\(state, nextActor\);/);
});

test('classification approval changes refresh the linked integration inbox draft state', async () => {
  const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const changeApproval = demo.match(/async function changeLocalApprovalStatus\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.notEqual(changeApproval, '', 'approval decision handler should exist');
  assert.match(changeApproval, /result\.body\.actionType==='email_classification'[\s\S]*?localIntegrationInboxWorkspace\?\.load\(\)/);
});

test('inbox authorization failures recognize hidden-resource responses', () => {
  assert.equal(integrationInboxAccessDenied({ status: 401 }), true);
  assert.equal(integrationInboxAccessDenied({ status: 403 }), true);
  assert.equal(integrationInboxAccessDenied({ status: 404 }), true);
  assert.equal(integrationInboxAccessDenied({ status: 500 }), false);
  assert.equal(integrationInboxAccessDenied(new Error('network unavailable')), false);
});

test('inbox read failures use fixed panel recovery copy and distinguish access revocation from transient failure', () => {
  assert.deepEqual(integrationInboxReadFailure({ status: 403, message: 'sensitive tenant detail' }), {
    kind: 'access_denied', message: 'El servidor negó el acceso; se borraron los datos de esta vista.',
  });
  assert.deepEqual(integrationInboxReadFailure({ status: 503, message: 'database-secret' }), {
    kind: 'retryable', message: 'No se pudo cargar este panel. Los demás paneles disponibles siguen utilizables; vuelve a intentar la carga.',
  });
  assert.deepEqual(integrationInboxReadFailure(new Error('network detail')), {
    kind: 'retryable', message: 'No se pudo cargar este panel. Los demás paneles disponibles siguen utilizables; vuelve a intentar la carga.',
  });
});

test('inbox read reconciliation retains successful panels, retries failed panels, and deduplicates appended events', () => {
  const current = {
    connections: [{ id: 'old-connection' }], events: [{ id: 'event-a' }], cursor: 'cursor-old',
    drafts: [{ id: 'old-draft' }], draftCursor: 'draft-old', claims: [{ id: 'old-claim' }], readErrors: {},
  };
  const results = [
    { status: 'fulfilled', value: { items: [{ id: 'connection-new' }] } },
    { status: 'fulfilled', value: { items: [{ id: 'event-a' }, { id: 'event-b' }], nextCursor: 'cursor-next' } },
    { status: 'rejected', reason: Object.assign(new Error('private database detail'), { status: 503 }) },
    { status: 'rejected', reason: new Error('private network detail') },
  ];
  const next = reconcileIntegrationInboxReadResults({ current, results, append: true, refreshDrafts: true });
  assert.deepEqual(next.connections, [{ id: 'connection-new' }]);
  assert.deepEqual(next.events, [{ id: 'event-a' }, { id: 'event-b' }]);
  assert.equal(next.cursor, 'cursor-next');
  assert.deepEqual(next.drafts, []);
  assert.equal(next.draftCursor, null);
  assert.deepEqual(next.claims, []);
  assert.deepEqual(Object.keys(next.readErrors).sort(), ['claims', 'drafts']);
  assert.equal(JSON.stringify(next.readErrors).includes('private'), false);
});

test('inbox read reconciliation preserves unrefreshed drafts and denies mixed snapshots after access revocation', () => {
  const current = { connections: [], events: [{ id: 'prior' }], cursor: 'next', drafts: [{ id: 'draft-a' }], draftCursor: 'draft-next', claims: [], readErrors: { drafts: 'retry drafts' } };
  const fulfilled = { status: 'fulfilled', value: { items: [{ id: 'fresh' }], nextCursor: null } };
  const untouchedDrafts = reconcileIntegrationInboxReadResults({ current, results: [fulfilled, fulfilled, fulfilled, fulfilled], refreshDrafts: false });
  assert.deepEqual(untouchedDrafts.drafts, current.drafts);
  assert.equal(untouchedDrafts.draftCursor, current.draftCursor);
  assert.equal(untouchedDrafts.readErrors.drafts, 'retry drafts');
  const denied = reconcileIntegrationInboxReadResults({ current, results: [fulfilled, { status: 'rejected', reason: { status: 404 } }, fulfilled, fulfilled] });
  assert.equal(denied.accessDenied, true);
  assert.equal(denied.error, integrationInboxReadFailure({ status: 404 }).message);
  assert.equal(Object.hasOwn(denied, 'events'), false, 'a denied read does not return a partial snapshot to render');
});

test('inbox refresh settles each read panel independently but clears every projection on access denial', async () => {
  const source = await readFile(new URL('./integration-inbox-workspace.js', import.meta.url), 'utf8');
  const loader = source.match(/async function load\(\{ append = false, refreshDrafts = !append \} = \{\}\) \{[\s\S]*?\n  \}\n\n  const selectField/)?.[0] ?? '';
  assert.notEqual(loader, '', 'the primary inbox loader should exist');
  assert.match(loader, /Promise\.allSettled\(/, 'a transient failure in one projection must not reject the other reads');
  assert.match(loader, /const results = await Promise\.allSettled\(/);
  assert.match(loader, /reconcileIntegrationInboxReadResults\(\{\s*current: state, results, append, refreshDrafts/);
  assert.match(loader, /if \(reconciled\.accessDenied\) \{\s*clearActorData\(currentActor\);[\s\S]*?state\.accessDenied = true/);
  const helper = source.match(/export function reconcileIntegrationInboxReadResults\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.notEqual(helper, '', 'projection recovery policy should be directly executable in tests');
  assert.match(helper, /integrationInboxReadFailure\(result\.reason\)\.kind === 'access_denied'/);
  assert.match(source, /state\.readErrors\.connections/);
  assert.match(source, /state\.readErrors\.events/);
  assert.match(source, /state\.readErrors\.drafts/);
  assert.match(source, /No se cargó la lista inicial de claims/);
  assert.match(source, /Hay paneles sin actualizar/);
});

test('integration inbox filters build only the local allowlisted query dimensions', () => {
  const query = integrationInboxQuery({ status: 'needs_review', provider: 'gmail', cursor: 'opaque/cursor', limit: 40 });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(query)), {
    limit: '40', status: 'needs_review', provider: 'gmail', cursor: 'opaque/cursor',
  });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(integrationInboxQuery({ provider: 'gmail', demoSourceMessageId: 'email-demo-new-lead-form', limit: 1 }))), {
    limit: '1', provider: 'gmail', demoSourceMessageId: 'email-demo-new-lead-form',
  });
  assert.equal(integrationInboxQuery(), 'limit=25');
});

test('integration inbox claim search is bounded, searchable, paginated, and only includes approved query fields', () => {
  const query = new URLSearchParams(integrationInboxClaimSearchQuery({ query: 'Maria claim 82', cursor: 'opaque/cursor', limit: 100 }));
  assert.deepEqual(Object.fromEntries(query), { q: 'Maria claim 82', sort: 'client_asc', limit: '25', cursor: 'opaque/cursor' });
  assert.equal(integrationInboxClaimSearchQuery({ query: '  PA-104  ', limit: 8 }), 'q=PA-104&sort=client_asc&limit=8');
  assert.throws(() => integrationInboxClaimSearchQuery({ query: ' ' }), /2 to 100/);
  assert.throws(() => integrationInboxClaimSearchQuery({ query: 'x'.repeat(101) }), /2 to 100/);
});

test('integration inbox claim search merges pages once and replaces results for a new search', () => {
  const first = [{ id: 'claim-a', claimNumber: 'OCS-A' }, { id: 'claim-b', claimNumber: 'OCS-B' }];
  const page = [{ id: 'claim-b', claimNumber: 'OCS-B updated' }, { id: 'claim-c', claimNumber: 'OCS-C' }];
  assert.deepEqual(mergeIntegrationInboxClaimSearchResults(first, page, true), [first[0], first[1], page[1]]);
  assert.deepEqual(mergeIntegrationInboxClaimSearchResults(first, [{ id: 'claim-z' }], false), [{ id: 'claim-z' }]);
  assert.deepEqual(mergeIntegrationInboxClaimSearchResults([], [{ name: 'invalid-no-id' }], true), []);
});

test('integration inbox lookup responses are valid only for the same query, actor, role, tenant, permission, and pending event', () => {
  const current = { request: 4, activeRequest: 4, query: 'Maria', activeQuery: ' Maria ', actor: 'admin-a@agency-a', activeActor: 'admin-a@agency-a', stateActor: 'admin-a@agency-a', canManage: true, canReview: true, accessDenied: false, hasEvent: true };
  assert.equal(integrationInboxClaimSearchIsCurrent(current), true);
  for (const change of [
    { activeRequest: 5 }, { activeQuery: 'Robert' }, { activeActor: 'admin-a@agency-b' },
    { stateActor: 'admin-a@agency-b' }, { canManage: false }, { canReview: false }, { accessDenied: true }, { hasEvent: false },
  ]) assert.equal(integrationInboxClaimSearchIsCurrent({ ...current, ...change }), false, JSON.stringify(change));
});

test('integration inbox review can discover claims beyond the initial page and preserve selected IDs through search results', async () => {
  const source = await readFile(new URL('./integration-inbox-workspace.js', import.meta.url), 'utf8');
  assert.match(source, /lookupInput\.dataset\.inboxClaimSearch = event\.id/);
  assert.match(source, /lookupInput\.addEventListener\('keydown', keyEvent => \{ if \(keyEvent\.key === 'Enter'\) \{ keyEvent\.preventDefault\(\); void searchClaims\(event\.id\); \} \}\)/);
  assert.match(source, /dataset\.inboxAction = 'search-claims'/);
  assert.match(source, /dataset\.inboxAction = 'more-claims'/);
  assert.match(source, /La búsqueda no encontró coincidencias/);
  assert.match(source, /searchStatus\.setAttribute\('role', 'status'\)/);
  assert.match(source, /api\(`\/v1\/claims\?\$\{integrationInboxClaimSearchQuery\(\{ query, cursor, limit: 25 \}\)\}`\)/);
  assert.match(source, /integrationInboxClaimSearchIsCurrent\(\{[\s\S]*?accessDenied: state\.accessDenied[\s\S]*?hasEvent: state\.events\.some/);
  assert.match(source, /const current = getEventCandidates\(event\);[\s\S]*?const choicesById = new Map\(\[\.\.\.state\.claims\.slice\(0, 100\), \.\.\.lookup\.items\]/);
  assert.match(source, /candidateIds\.map\(id => \{ const claim = knownClaims\.get\(id\) \|\| \{ id, claimNumber: id\.slice\(0, 8\), clientName: 'Candidato seleccionado' \}/);
  assert.match(source, /state\.reviewCandidates\.set\(form\.dataset\.inboxTriageForm, \[\.\.\.target\.selectedOptions\]\.map\(item => item\.value\)\)/);
  assert.match(source, /state\.claimSearches\?\.clear\(\)/);
});

test('integration inbox search filters as the user types and preserves focus and caret', async () => {
  const source = await readFile(new URL('./integration-inbox-workspace.js', import.meta.url), 'utf8');
  assert.match(source, /const searchQuery = state\.query\.trim\(\)\.toLowerCase\(\)/);
  assert.match(source, /root\.addEventListener\('input',[\s\S]*?target\.matches\('\[name="query"\]'\)[\s\S]*?state\.query = target\.value/);
  assert.match(source, /const selectionStart = target\.selectionStart;\s*const selectionEnd = target\.selectionEnd;\s*render\(\);\s*const refreshed = root\.querySelector\('\[name="query"\]'\);\s*refreshed\?\.focus\(\{ preventScroll: true \}\);\s*if \(refreshed && selectionStart !== null && selectionEnd !== null\) refreshed\.setSelectionRange\(selectionStart, selectionEnd\)/);
  assert.doesNotMatch(source, /target\.matches\('\[name="query"\]'\)\) \{ state\.query = target\.value\.trim\(\); render\(\); \}/);
});

test('integration inbox labels cover providers, event types, and review states safely', () => {
  assert.equal(integrationInboxProviderLabel('google_sheets'), 'Google Sheets');
  assert.equal(integrationInboxProviderLabel('unexpected'), 'Proveedor desconocido');
  assert.equal(integrationInboxEventLabel('gmail.message.received'), 'Email recibido');
  assert.equal(integrationInboxEventLabel('untrusted.provider.event'), 'Evento sintético');
  assert.equal(integrationInboxStatusLabel('needs_review'), 'Revisión pendiente');
  assert.equal(integrationInboxStatusLabel('unexpected'), 'Estado desconocido');
});

test('integration inbox UI uses injected local API, bounded metadata, and explicit human decisions', async () => {
  const source = await readFile(new URL('./integration-inbox-workspace.js', import.meta.url), 'utf8');
  assert.match(source, /fetchImpl\(path, options\)/);
  assert.doesNotMatch(source, /fetch\s*\(\s*['"`]https?:/);
  assert.match(source, /No contiene mensaje ni adjunto/);
  assert.match(source, /candidateClaimIds: selected/);
  assert.match(source, /associate_claim/);
  assert.match(source, /pending de clasificación humana|borrador vacío/i);
  assert.match(source, /dataset\.inboxAction = 'reject-draft'/);
  assert.match(source, /\['pending_classification', 'submitted_for_review'\]\.includes\(draft\.status\) && canReview\(\)/);
  assert.match(source, /if-match': `"\$\{draft\.version\}"`/);
  assert.match(source, /Se conservará el registro de auditoría/);
  assert.match(source, /target\.name === 'status' \? 'status' : 'provider'/);
  assert.match(source, /event\.demoSourceMessageId && canOpenEmailFixture\(\) && typeof openEmailFixture === 'function'/);
  assert.match(source, /sourceEvent = state\.events\.find\(event => event\.id === draft\.eventId\)/);
  assert.match(source, /Simular email sin coincidencia/);
  assert.match(source, /const UNMATCHED_EMAIL_FIXTURES = Object\.freeze\(/);
  assert.match(source, /async function simulateUnmatchedEmail\(connectionId\)/);
  assert.match(source, /sha256\(`ocs-synthetic-unmatched-email:\$\{connectionId\}:\$\{sourceMessageId\}`\)/);
  assert.match(source, /let nextStep = unmatchedEmailNextStep\(currentEvent\)/);
  assert.match(source, /if \(nextStep === 'triage'\)[\s\S]*if \(nextStep === 'draft'\)/);
  assert.match(source, /api\(`\/v1\/email-matches\/\$\{encodeURIComponent\(fixtureId\)\}`\)/);
  assert.match(source, /api\(`\/v1\/agency\/integration-inbox\?\$\{integrationInboxQuery\(\{ provider: 'gmail', demoSourceMessageId: fixtureId, limit: 1 \}\)\}`\)/);
  assert.match(source, /if \(!association\.claimId\) \{ sourceMessageId = fixtureId; currentEvent = prior \|\| null; break; \}/);
  assert.match(source, /candidateClaimIds: \[\]/);
  assert.match(source, /decision: 'create_draft'/);
  assert.match(source, /No se guardó contenido ni se contactó un servicio externo/);
  assert.match(source, /prepareEmailClassification/);
  assert.match(source, /async function prepareClassification\(eventId, button\)/);
  assert.match(source, /Preparar propuesta de clasificación/);
  assert.match(source, /Abrir esta propuesta/);
  assert.match(source, /Crear borrador cliente \+ claim/);
  assert.match(source, /hasEmailIntakeDraft\(sourceEvent\.demoSourceMessageId\)/);
  assert.match(source, /no se prepara otra ruta de clasificación en paralelo/);
  assert.match(source, /openEmailClassificationApproval/);
  assert.match(source, /preparedEmailApprovals\.set\(event\.demoSourceMessageId, prepared\.id\)/);
  assert.match(source, /linkedDraft\?\.approvalId \|\| state\.preparedEmailApprovals\.get/);
  assert.match(source, /action === 'open-email-approval'.*openEmailClassificationApproval/);
  assert.match(source, /Propuesta local preparada; requiere claim y envío a revisión en Aprobaciones/);
  assert.match(source, /linkedDraft\?\.status === 'pending_classification'/);
  assert.match(source, /action === 'unmatched-email'.*simulateUnmatchedEmail/);
  assert.match(source, /action === 'prepare-classification'.*prepareClassification/);
  assert.match(source, /Abrir email sintético del borrador/);
  assert.match(source, /error\.status = response\.status/);
  assert.match(source, /clearActorData\(currentActor\);[\s\S]*state\.accessDenied = integrationInboxAccessDenied\(error\);[\s\S]*render\(\)/);
  assert.match(source, /function authorizationChanged\(\)[\s\S]*clearActorData\(actor\(\) \|\| ''\)/);
  assert.match(source, /if \(state\.accessDenied && canManage\(\)\)/);
  assert.match(source, /openEmailFixture\(button\.dataset\.sourceMessageId, button\)/);
  const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(demo, /openEmailFixture:openSyntheticEmailFixture/);
  assert.match(demo, /function openSyntheticEmailFixture\(sourceMessageId,sourceButton\)/);
  assert.match(demo, /localEmailMatchRecords\.request\+\+;localEmailMatchRecords\.busy=false;localEmailMatchRecords\.moreBusy=false;localEmailMatchRecords\.loaded=false;localEmailMatchRecords\.nextCursor=null/);
  assert.match(demo, /loadLocalEmailMatchRecords\(\{refresh:true\}\)/);
  assert.match(demo, /state\.roleDemo = role;\s*syncLocalCustomerAgencyContext\(\);\s*invalidateLocalDocumentLibrary\(true\);\s*localIntegrationInboxWorkspace\?\.authorizationChanged\(\)/);
  assert.match(demo, /ocs:capabilities-updated',(\(\)|event)=>\{\s*localIntegrationInboxWorkspace\?\.authorizationChanged\(\)/);
});
