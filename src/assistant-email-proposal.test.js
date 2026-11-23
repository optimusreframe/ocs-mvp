import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAssistantEmailProposal } from './assistant-email-proposal.js';

test('Assistant email proposal is an editable draft with no real recipient or provider', () => {
  const proposal = buildAssistantEmailProposal('Prepara un correo sobre el seguimiento del techo', 'es');
  assert.equal(proposal.actionType, 'email_draft');
  assert.equal(proposal.claimId, null);
  assert.equal(proposal.preview.recipientLabel, 'Destinatario ficticio · por seleccionar');
  assert.equal(Object.hasOwn(proposal.preview, 'recipientEmail'), false);
  assert.match(proposal.preview.subject, /seguimiento del techo/i);
  assert.match(proposal.preview.content, /Borrador ficticio de OCS Demo/);
  assert.match(proposal.preview.details, /no contacta Gmail/);
});

test('Assistant email proposal follows English language and preserves the bounded request topic', () => {
  const proposal = buildAssistantEmailProposal('Draft an email about the roof inspection', 'en');
  assert.match(proposal.title, /roof inspection/i);
  assert.match(proposal.preview.subject, /^Follow-up/);
  assert.match(proposal.preview.content, /Synthetic OCS Demo draft/);
  assert.match(proposal.summary, /nothing is sent/i);
  assert.ok(proposal.title.length <= 200);
  assert.ok(proposal.preview.subject.length <= 200);
  assert.ok(proposal.preview.content.length <= 4000);
});

test('Assistant email proposal has a safe fallback for an empty or command-only topic', () => {
  assert.match(buildAssistantEmailProposal('Prepara un correo', 'es').title, /actualización del claim/);
  assert.match(buildAssistantEmailProposal(null, 'en').title, /claim update/);
});

