import assert from 'node:assert/strict';
import test from 'node:test';
import { buildClaimNoteFormPayload } from './claim-note-form-payload.js';

test('new notes default to internal classification when no selector is available', () => {
  assert.deepEqual(buildClaimNoteFormPayload({ title: 'Synthetic note', body: 'Demo text', classification: null }), {
    title: 'Synthetic note', body: 'Demo text', classification: 'internal',
  });
});

test('editing a note without classification authority omits classification and preserves the server value', () => {
  assert.deepEqual(buildClaimNoteFormPayload({ title: 'Synthetic note', body: 'Updated demo text', classification: null }, { editing: true }), {
    title: 'Synthetic note', body: 'Updated demo text',
  });
});

test('an authorized classification selection is included in note create and edit payloads', () => {
  assert.deepEqual(buildClaimNoteFormPayload({ title: 'Synthetic note', body: 'Demo text', classification: 'restricted' }, { editing: true }), {
    title: 'Synthetic note', body: 'Demo text', classification: 'restricted',
  });
});
