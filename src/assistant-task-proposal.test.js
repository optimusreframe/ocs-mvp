import test from 'node:test';
import assert from 'node:assert/strict';
import { assistantTaskProposalTitle } from './assistant-task-proposal.js';

test('task proposal title preserves the concrete request in English and Spanish', () => {
  assert.equal(assistantTaskProposalTitle('Create an internal task to review the roof photos'), 'Tarea · review the roof photos');
  assert.equal(assistantTaskProposalTitle('Crea una tarea para revisar fotos del techo'), 'Tarea · revisar fotos del techo');
});

test('task proposal title is bounded and falls back safely for empty input', () => {
  assert.equal(assistantTaskProposalTitle('Create task: !!!'), 'Tarea interna sugerida por OCS Assistant');
  assert.equal(assistantTaskProposalTitle('Create task to ' + 'review '.repeat(40)).length, 160);
  assert.equal(assistantTaskProposalTitle(null), 'Tarea interna sugerida por OCS Assistant');
});

