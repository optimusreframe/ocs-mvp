import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAssistantSmsProposal } from './assistant-sms-proposal.js';

test('Assistant SMS proposal is typed and has no number or delivery side effect', () => {
  const proposal = buildAssistantSmsProposal('Prepara un SMS sobre la inspección del techo', 'es');
  assert.equal(proposal.actionType, 'sms_draft');
  assert.match(proposal.title, /inspección del techo/);
  assert.match(proposal.preview.recipientLabel, /sin número/);
  assert.equal(Object.hasOwn(proposal.preview, 'recipientPhone'), false);
  assert.match(proposal.preview.content, /no enviado/);
  assert.match(proposal.preview.details, /no contacta Vonage/);
});

test('Assistant SMS proposal follows English and bounds the requested topic', () => {
  const proposal = buildAssistantSmsProposal(`Draft an SMS about ${'roof update '.repeat(30)}`, 'en');
  assert.match(proposal.preview.content, /Hello/);
  assert.match(proposal.preview.content, /not sent/);
  assert.ok(proposal.title.length <= 200);
  assert.ok(proposal.preview.content.length <= 4000);
});

test('Assistant SMS proposal uses a safe default for empty and command-only prompts', () => {
  assert.match(buildAssistantSmsProposal('', 'es').title, /actualización del claim/);
  assert.match(buildAssistantSmsProposal('prepare SMS', 'en').title, /claim update/);
});
