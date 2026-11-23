import { fail } from './errors.js';

const VALUE_TYPES = new Set(['string', 'number', 'boolean']);
const OWNERS = new Set(['source', 'ocs', 'human']);
const CONFLICT_POLICIES = new Set(['source_wins', 'ocs_wins', 'manual_review']);

function isAllowedValue(value) {
  return value === null || (VALUE_TYPES.has(typeof value) && (typeof value !== 'number' || Number.isFinite(value)) && (typeof value !== 'string' || value.length <= 1000));
}

function isVersion(value) {
  return value === null || (typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value));
}

function sameValue(left, right) {
  return Object.is(left, right);
}

/**
 * Classify field-level drift between an imported baseline, an incoming source
 * revision, and current OCS values. This function never applies or returns data.
 */
export function classifyImportRevision({ previousSourceVersion = null, sourceVersion = null, fields = [] } = {}) {
  if (!isVersion(previousSourceVersion) || !isVersion(sourceVersion)) fail('invalid_import_revision', 'Source revisions must be bounded opaque identifiers.');
  if (!Array.isArray(fields) || fields.length > 100) fail('invalid_import_revision_fields', 'Revision comparison supports up to 100 mapped fields.');
  const seen = new Set();
  for (const field of fields) {
    if (!field || typeof field !== 'object' || Array.isArray(field) || typeof field.key !== 'string' || !/^[a-z][a-z0-9_]{1,47}$/.test(field.key) || seen.has(field.key)) fail('invalid_import_revision_fields', 'Every revision field needs a unique allowlisted key.');
    seen.add(field.key);
    if (!['baselineValue', 'sourceValue', 'ocsValue'].every((key) => Object.hasOwn(field, key) && isAllowedValue(field[key]))) fail('invalid_import_revision_fields', 'Revision fields must contain bounded scalar baseline, source, and OCS values.');
    if (!OWNERS.has(field.owner) || !CONFLICT_POLICIES.has(field.conflictPolicy)) fail('invalid_import_revision_policy', 'Each field needs an explicit owner and conflict policy.');
  }

  const versionState = !sourceVersion ? 'source_revision_missing' : !previousSourceVersion ? 'baseline_revision_missing' : sourceVersion === previousSourceVersion ? 'same_revision' : 'new_revision';
  const results = fields.map((field) => {
    if (versionState === 'source_revision_missing' || versionState === 'baseline_revision_missing') return { key: field.key, owner: field.owner, conflictPolicy: field.conflictPolicy, state: 'needs_review', recommendation: 'manual_review', requiresReview: true };
    const sourceChanged = !sameValue(field.sourceValue, field.baselineValue);
    const ocsChanged = !sameValue(field.ocsValue, field.baselineValue);
    if (!sourceChanged && !ocsChanged) return { key: field.key, owner: field.owner, conflictPolicy: field.conflictPolicy, state: 'unchanged', recommendation: 'no_change', requiresReview: false };
    if (sourceChanged && !ocsChanged) return { key: field.key, owner: field.owner, conflictPolicy: field.conflictPolicy, state: versionState === 'same_revision' ? 'revision_mismatch' : 'source_only_change', recommendation: 'review_source_candidate', requiresReview: true };
    if (!sourceChanged && ocsChanged) return { key: field.key, owner: field.owner, conflictPolicy: field.conflictPolicy, state: 'ocs_only_change', recommendation: field.owner === 'ocs' ? 'preserve_ocs_value' : 'manual_review', requiresReview: field.owner !== 'ocs' };
    if (sameValue(field.sourceValue, field.ocsValue)) return { key: field.key, owner: field.owner, conflictPolicy: field.conflictPolicy, state: 'converged_change', recommendation: 'no_change', requiresReview: false };
    const recommendation = field.owner === 'source' && field.conflictPolicy === 'source_wins' ? 'review_source_candidate'
      : field.owner === 'ocs' && field.conflictPolicy === 'ocs_wins' ? 'preserve_ocs_value' : 'manual_review';
    return { key: field.key, owner: field.owner, conflictPolicy: field.conflictPolicy, state: 'divergent_conflict', recommendation, requiresReview: true };
  });
  const counts = results.reduce((value, field) => ({
    unchanged: value.unchanged + Number(field.state === 'unchanged'),
    sourceOnly: value.sourceOnly + Number(field.state === 'source_only_change'),
    ocsOnly: value.ocsOnly + Number(field.state === 'ocs_only_change'),
    converged: value.converged + Number(field.state === 'converged_change'),
    conflicts: value.conflicts + Number(field.state === 'divergent_conflict' || field.state === 'revision_mismatch'),
    review: value.review + Number(field.requiresReview),
  }), { unchanged: 0, sourceOnly: 0, ocsOnly: 0, converged: 0, conflicts: 0, review: 0 });
  return { versionState, sourceVersionChanged: versionState === 'new_revision', automaticApply: false, fields: results, counts };
}

const REVISION_SOURCES = new Set(['ClaimWizard', 'Airtable', 'Google Sheets']);
const SYNTHETIC_REVISION_FIELDS = Object.freeze([
  { key: 'claim_stage', baselineValue: 'reported', sourceValue: 'reported', ocsValue: 'reported', owner: 'source', conflictPolicy: 'source_wins' },
  { key: 'loss_type', baselineValue: 'water', sourceValue: 'wind', ocsValue: 'water', owner: 'source', conflictPolicy: 'manual_review' },
  { key: 'property_region', baselineValue: 'FL', sourceValue: 'FL', ocsValue: 'GA', owner: 'ocs', conflictPolicy: 'ocs_wins' },
  { key: 'assignment_status', baselineValue: 'pending', sourceValue: 'approved', ocsValue: 'under_review', owner: 'human', conflictPolicy: 'manual_review' },
]);
const REVIEW_DECISIONS = new Set(['accept_source', 'keep_ocs']);

export function createSyntheticImportPageReview({ agencyId, source, checkpoint, expectedCheckpointVersion, now = new Date() } = {}) {
  if (typeof agencyId !== 'string' || !agencyId || !REVISION_SOURCES.has(source)
    || !checkpoint || checkpoint.agencyId !== agencyId || checkpoint.source !== source
    || !Number.isInteger(expectedCheckpointVersion) || checkpoint.version !== expectedCheckpointVersion
    || checkpoint.status !== 'ready' || typeof checkpoint.cursor !== 'string' || !/^fixture-[A-Za-z0-9._:-]{1,120}$/.test(checkpoint.cursor)
    || !Number.isInteger(checkpoint.pageCount) || checkpoint.pageCount < 0) {
    fail('invalid_import_page_review_scope', 'A current, ready synthetic checkpoint is required for page classification.');
  }
  const previousSourceVersion = `rev-${checkpoint.pageCount + 1}`;
  const sourceVersion = `rev-${checkpoint.pageCount + 2}`;
  const classification = classifyImportRevision({ previousSourceVersion, sourceVersion, fields: SYNTHETIC_REVISION_FIELDS });
  const reviewFields = classification.fields.map(({ key, owner, conflictPolicy, state, recommendation, requiresReview }) => ({ key, owner, conflictPolicy, state, recommendation, requiresReview }));
  const pendingFieldCount = classification.counts.review;
  const time = new Date(now).getTime();
  if (!Number.isFinite(time)) fail('invalid_import_page_review_time', 'Page review time is invalid.');
  return {
    agencyId, source, cursor: checkpoint.cursor, checkpointVersion: checkpoint.version,
    pageKey: `fixture-page-${checkpoint.version}-${checkpoint.pageCount + 1}`, sourceVersion, versionState: classification.versionState,
    counts: classification.counts, fields: reviewFields, decisions: {}, pendingFieldCount, resolvedFieldCount: 0,
    status: pendingFieldCount ? 'pending_review' : 'ready_to_advance', version: 1,
    updatedAt: new Date(time).toISOString(), externalServices: false,
  };
}

export function resolveSyntheticImportPageReview({ review, agencyId, source, expectedVersion, fieldKey, decision, now = new Date() } = {}) {
  if (!review || review.agencyId !== agencyId || review.source !== source || !REVISION_SOURCES.has(source)) fail('import_page_review_scope_mismatch', 'The page review belongs to another agency or source.');
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) fail('invalid_import_page_review_version', 'An expected page review version is required.');
  const nowMs = new Date(now).getTime();
  if (!Number.isFinite(nowMs)) fail('invalid_import_page_review_time', 'Page review time is invalid.');
  if (review.version !== expectedVersion) fail('import_page_review_version_conflict', 'The page review changed; reload it before deciding.', 409);
  if (!['pending_review', 'ready_to_advance'].includes(review.status)) fail('import_page_review_not_open', 'This page review is no longer open.', 409);
  const field = review.fields?.find(item => item.key === fieldKey && item.requiresReview === true);
  if (!field || !REVIEW_DECISIONS.has(decision)) fail('invalid_import_page_review_decision', 'Choose a review-required field and a supported local decision.');
  const decisions = { ...(review.decisions || {}) };
  if (Object.hasOwn(decisions, fieldKey)) {
    if (decisions[fieldKey] === decision) return { review, replayed: true };
    fail('import_page_review_decision_conflict', 'A recorded field decision cannot be changed in place.', 409);
  }
  decisions[fieldKey] = decision;
  const resolvedFieldCount = Object.keys(decisions).length;
  const pendingFieldCount = Math.max(0, review.counts.review - resolvedFieldCount);
  return {
    review: { ...review, decisions, resolvedFieldCount, pendingFieldCount, status: pendingFieldCount ? 'pending_review' : 'ready_to_advance', version: review.version + 1, updatedAt: new Date(nowMs).toISOString() },
    replayed: false,
  };
}
