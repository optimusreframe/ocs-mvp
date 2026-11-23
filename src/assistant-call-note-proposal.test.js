import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAssistantCallNoteProposal } from './assistant-call-note-proposal.js';

test('Assistant call note is typed as internal fictional content with no call history', () => {
  const proposal = buildAssistantCallNoteProposal('Prepara una nota de llamada sobre la inspección', 'es');
  assert.equal(proposal.actionType, 'call_note');
  assert.match(proposal.title, /inspección/);
  assert.match(proposal.preview.content, /no proviene de una llamada real/i);
  assert.match(proposal.preview.details, /sin audio, transcripción, número/);
  assert.equal(Object.hasOwn(proposal.preview, 'recipientPhone'), false);
});

test('Assistant call note follows English and bounds the topic', () => {
  const proposal = buildAssistantCallNoteProposal(`Prepare a call note about ${'claim review '.repeat(30)}`, 'en');
  assert.match(proposal.preview.content, /Internal summary/);
  assert.match(proposal.preview.content, /does not come from a real call/);
  assert.ok(proposal.title.length <= 200);
  assert.ok(proposal.preview.content.length <= 4000);
});

test('Assistant call note uses a safe default for empty or command-only prompts', () => {
  assert.match(buildAssistantCallNoteProposal('', 'es').title, /seguimiento del claim/);
  assert.match(buildAssistantCallNoteProposal('prepare a call note', 'en').title, /claim follow-up/);
});
