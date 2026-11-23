import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visiblePortalDocuments } from './portal-document-scope.js';

const documents = [
  { id: 'published', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado al portal', status: 'Visible · demo', classification: 'customer_shareable' },
  { id: 'missing-classification', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado al portal', status: 'Visible · demo' },
  { id: 'pending', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado al portal', status: 'Pendiente de aprobación' },
  { id: 'internal', relatedClaim: 'OCS-DEMO-1', visibility: 'Interno', status: 'Disponible' },
  { id: 'restricted', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado al portal', status: 'Disponible', classification: 'restricted' },
  { id: 'restricted-case-variant', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado al portal', status: 'Visible · demo', classification: 'Restricted' },
  { id: 'unknown-classification', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado al portal', status: 'Visible · demo', classification: 'external' },
  { id: 'negated-visibility', relatedClaim: 'OCS-DEMO-1', visibility: 'No publicado al portal', status: 'Visible · demo' },
  { id: 'unknown-visibility', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado para auditoría', status: 'Visible · demo' },
  { id: 'unknown-status', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado al portal', status: 'Processing', classification: 'customer_shareable' },
  { id: 'pending-scan', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado al portal', status: 'Visible · demo', classification: 'customer_shareable', scanStatus: 'pending' },
  { id: 'quarantined-scan', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado al portal', status: 'Visible · demo', classification: 'customer_shareable', scanStatus: 'quarantined' },
  { id: 'generated-template', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado al portal', status: 'Visible · demo', classification: 'customer_shareable', documentType: 'generated_template', scanStatus: 'clean' },
  { id: 'policy-source', relatedClaim: 'OCS-DEMO-1', visibility: 'customer', status: 'available_internal', classification: 'customer_shareable', scanStatus: 'clean', documentType: 'policy_source' },
  { id: 'verified-clean-canonical', relatedClaim: 'OCS-DEMO-1', visibility: 'customer', status: 'available_internal', classification: 'customer_shareable', scanStatus: 'clean', documentType: 'estimate' },
  { id: 'canonical-missing-scan', relatedClaim: 'OCS-DEMO-1', visibility: 'customer', status: 'available_internal', classification: 'customer_shareable', documentType: 'estimate' },
  { id: 'other-claim', relatedClaim: 'OCS-DEMO-2', visibility: 'Publicado al portal', status: 'Visible · demo' },
  { id: 'archived', relatedClaim: 'OCS-DEMO-1', visibility: 'Publicado al portal', status: 'Archived · demo' },
];

test('customer portal shows only published, nonrestricted documents for the current claim', () => {
  assert.deepEqual(visiblePortalDocuments(documents, 'OCS-DEMO-1').map(({ id }) => id), ['published', 'verified-clean-canonical']);
  assert.deepEqual(visiblePortalDocuments(documents, ''), []);
  assert.deepEqual(visiblePortalDocuments(documents, 'OCS-DEMO-3'), []);
});
