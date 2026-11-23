import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAssistantDocumentProposal } from './assistant-document-proposal.js';

const claimId = '11111111-1111-4111-8111-111111111111';
const template = { id: '22222222-2222-4222-8222-222222222222', name: 'Letter of Representation', status: 'draft', version: 3 };

test('creates a bounded human-review proposal linked to the selected claim and template version', () => {
  const proposal = buildAssistantDocumentProposal({ claimId, template });
  assert.equal(proposal.actionType, 'ai_proposal');
  assert.equal(proposal.claimId, claimId);
  assert.equal(proposal.preview.documentTemplateDraftId, template.id);
  assert.equal(proposal.preview.documentTemplateVersion, 3);
  assert.equal(proposal.preview.actionScope, 'documentGeneration');
  assert.match(proposal.summary, /revisión humana/i);
  assert.doesNotMatch(JSON.stringify(proposal), /bytes|base64|recipientEmail|providerUrl/i);
  assert.ok(Object.isFrozen(proposal) && Object.isFrozen(proposal.preview));
});

test('rejects missing, archived, or stale template selections before making an API proposal', () => {
  assert.throws(() => buildAssistantDocumentProposal({ template }), /authorized claim/);
  assert.throws(() => buildAssistantDocumentProposal({ claimId, template: { ...template, status: 'archived' } }), /current draft template/);
  assert.throws(() => buildAssistantDocumentProposal({ claimId, template: { ...template, version: 0 } }), /current draft template/);
});
