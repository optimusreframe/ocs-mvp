import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./staff-claim-document-panel.js', import.meta.url), 'utf8');
const redactDeniedExtractionReview = source.match(/function redactDeniedExtractionReview\(message, \{ claimsWrite = false \} = \{\}\) \{[\s\S]*?\n  \}/)?.[0] ?? '';
const handleDeniedExtractionReview = source.match(/async function handleDeniedExtractionReview\(message, options = \{\}\) \{[\s\S]*?\n  \}/)?.[0] ?? '';
const reviewExtraction = source.match(/async function reviewExtraction\(draft, decision, acceptedFields, reviewNote\) \{[\s\S]*?\n  \}/)?.[0] ?? '';
const applyExtraction = source.match(/async function applyExtraction\(draft, appliedFields\) \{[\s\S]*?\n  \}/)?.[0] ?? '';

const draft = Object.freeze({ id: 'draft-extraction-a', status: 'pending_review', version: 3, acceptedFields: ['claim.lossType'], candidates: { claim: { lossType: { value: 'water' } } } });

function makeRunner(client) {
  const state = {
    capabilities: ['claims.read', 'claims.write', 'documents.read', 'documents.extract', 'documents.review_extraction'],
    extractionDrafts: [draft], extractionLoading: false, extractionReview: draft.id, extractionApply: draft.id,
    busy: false, error: '', message: '',
  };
  let extractionGeneration = 0;
  let disposed = false;
  let reloads = 0;
  let claimUpdates = 0;
  const run = new Function('client', 'state', 'render', 'onClaimUpdated', 'globalThis', 'loadExtractionDrafts', 't', `
const familyBusy=()=>false,intakeBusy=()=>false,artifactBusy=()=>false,metadataBusy=()=>false,artifacts=null;

    let extractionGeneration = 0, disposed = false;
    const claimId = 'claim-extraction-permission-a', clientId = 'client-extraction-permission-a';
    const hasCapability = capability => state.capabilities.includes(capability);
    const canReadExtraction = () => hasCapability('claims.read') && hasCapability('documents.read');
    const canProposeExtraction = () => canReadExtraction() && hasCapability('documents.extract');
    const canReviewExtraction = () => canReadExtraction() && hasCapability('documents.review_extraction');
    const canApplyExtraction = () => canReviewExtraction() && hasCapability('claims.write') && typeof client.applyClaimDocumentExtractionDraft === 'function';
    const hasExtractionAction = () => hasCapability('documents.extract') || hasCapability('documents.review_extraction');
    function handleUnauthorized() {}
    ${redactDeniedExtractionReview}
    ${handleDeniedExtractionReview}
    ${reviewExtraction}
    ${applyExtraction}
    return { reviewExtraction, applyExtraction, get state() { return state; } };
  `)(client, state, () => {}, () => { claimUpdates++; }, { confirm: () => true }, async () => { reloads++; }, value => value);
  return { run, state, get reloads() { return reloads; }, get claimUpdates() { return claimUpdates; } };
}

test('review 403 removes review controls and keeps the authorized extraction read projection', async () => {
  const denied = Object.assign(new Error('Review is no longer authorized.'), { status: 403 });
  const result = makeRunner({ async reviewClaimDocumentExtractionDraft() { throw denied; } });
  const { run, state } = result;
  await run.reviewExtraction(draft, 'approve', ['claim.lossType'], '');
  assert.equal(state.capabilities.includes('documents.review_extraction'), false);
  assert.equal(state.capabilities.includes('documents.extract'), true);
  assert.equal(state.capabilities.includes('documents.read'), true);
  assert.equal(state.extractionReview, '');
  assert.deepEqual(state.extractionDrafts, [draft]);
  assert.match(state.error, /Review is no longer authorized/);
  assert.equal(result.reloads, 1);
  assert.equal(state.busy, false);
});

test('apply 403 removes review and claim-write permissions but retains authorized document reads', async () => {
  const denied = Object.assign(new Error('Apply is no longer authorized.'), { status: 403 });
  const result = makeRunner({
    async read() { return { status: 'open', version: 7 }; },
    async applyClaimDocumentExtractionDraft() { throw denied; },
  });
  const { run, state } = result;
  await run.applyExtraction(draft, ['claim.lossType']);
  assert.equal(state.capabilities.includes('documents.review_extraction'), false);
  assert.equal(state.capabilities.includes('claims.write'), false);
  assert.equal(state.capabilities.includes('documents.extract'), true);
  assert.equal(state.capabilities.includes('documents.read'), true);
  assert.equal(state.extractionApply, '');
  assert.deepEqual(state.extractionDrafts, [draft]);
  assert.match(state.error, /Apply is no longer authorized/);
  assert.equal(result.reloads, 1);
  assert.equal(state.busy, false);
});

test('permission revoked while claim is loading prevents extraction apply from being dispatched', async () => {
  let releaseClaimRead;
  let applyCalls = 0;
  const pendingRead = new Promise(resolve => { releaseClaimRead = resolve; });
  const result = makeRunner({
    read() { return pendingRead; },
    async applyClaimDocumentExtractionDraft() { applyCalls++; },
  });
  const { run, state } = result;
  const pendingApply = run.applyExtraction(draft, ['claim.lossType']);
  state.capabilities = state.capabilities.filter(capability => capability !== 'claims.write');
  releaseClaimRead({ status: 'open', version: 7 });
  await pendingApply;
  assert.equal(applyCalls, 0);
  assert.equal(state.capabilities.includes('documents.review_extraction'), false);
  assert.equal(state.capabilities.includes('claims.write'), false);
  assert.equal(state.capabilities.includes('documents.read'), true);
  assert.match(state.error, /permission to apply fields is no longer available|permiso para aplicar campos/i);
  assert.equal(result.reloads, 1);
  assert.equal(state.busy, false);
});

test('authorized extraction review remains confirmed and refreshes the draft projection', async () => {
  let reviewCalls = 0;
  const result = makeRunner({ async reviewClaimDocumentExtractionDraft() { reviewCalls++; } });
  const { run, state } = result;
  await run.reviewExtraction(draft, 'approve', ['claim.lossType'], '');
  assert.equal(reviewCalls, 1);
  assert.equal(result.reloads, 1);
  assert.match(state.message, /Campos aprobados/);
  assert.equal(state.busy, false);
});
