import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkflowDraftFromVersion } from './workflow-version-demo.js';

const snapshot = Object.freeze({
  name: 'Water claim workflow',
  version: 4,
  initialStage: 'intake',
  stages: Object.freeze([{ key: 'intake', label: 'Intake' }, { key: 'review', label: 'Review' }]),
  transitions: Object.freeze([{ key: 'start-review', from: 'intake', to: 'review', requiredDocumentTypes: Object.freeze(['estimate']) }]),
});

test('restoring a workflow version creates an independent local draft and preserves the snapshot', () => {
  const before = structuredClone(snapshot);
  const draft = createWorkflowDraftFromVersion(snapshot, { id: 'workflow-restored-1', now: 1800000000000 });

  assert.deepEqual(draft, {
    id: 'workflow-restored-1',
    name: 'Water claim workflow · borrador desde v4',
    initialStage: 'intake',
    stages: [{ key: 'intake', label: 'Intake' }, { key: 'review', label: 'Review' }],
    transitions: [{ key: 'start-review', from: 'intake', to: 'review', requiredDocumentTypes: ['estimate'] }],
    status: 'draft',
    version: 1,
    createdAt: 1800000000000,
    updatedAt: 1800000000000,
    restoredFromVersion: 4,
  });
  draft.stages[0].label = 'Changed draft';
  draft.transitions[0].requiredDocumentTypes.push('policy');
  assert.deepEqual(snapshot, before);
});

test('restoring rejects incomplete or malformed workflow snapshots', () => {
  assert.equal(createWorkflowDraftFromVersion(snapshot, { id: '' }), null);
  assert.equal(createWorkflowDraftFromVersion({ ...snapshot, version: 0 }, { id: 'new' }), null);
  assert.equal(createWorkflowDraftFromVersion({ ...snapshot, stages: [{ key: 'intake' }] }, { id: 'new' }), null);
  assert.equal(createWorkflowDraftFromVersion({ ...snapshot, initialStage: 'missing' }, { id: 'new' }), null);
  assert.equal(createWorkflowDraftFromVersion({ ...snapshot, transitions: [{ key: 'bad', from: 'intake', to: 'review' }] }, { id: 'new' }), null);
  assert.equal(createWorkflowDraftFromVersion({ ...snapshot, transitions: [{ key: 'same', from: 'intake', to: 'review', requiredDocumentTypes: [] }, { key: 'same', from: 'review', to: 'intake', requiredDocumentTypes: [] }] }, { id: 'new' }), null);
});
