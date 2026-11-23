export { createSyntheticPolicyPdf, SYNTHETIC_POLICY_SAMPLE } from '../packages/ocs-domain/src/synthetic-policy.js';
import { SYNTHETIC_POLICY_SAMPLE } from '../packages/ocs-domain/src/synthetic-policy.js';

export function validatePolicyUploadResponse(response, { clientId, policyId = null, fileName, mediaType, byteSize } = {}) {
  const expected = {
    clientId,
    policyId: policyId || null,
    documentType: 'policy_source',
    fileName,
    mediaType,
    byteSize,
    classification: 'internal',
    scanStatus: 'pending',
    status: 'quarantined',
    visibility: 'internal',
  };
  if (!response || typeof response !== 'object' || Object.entries(expected).some(([key, value]) => response[key] !== value)) {
    throw new Error('La API local no confirmó cliente, asociación y cuarentena esperados.');
  }
  return Object.freeze({ id: response.id, status: response.status, scanStatus: response.scanStatus });
}

export function validateSyntheticPolicyUploadResponse(response, { clientId, policyId = null } = {}) {
  return validatePolicyUploadResponse(response, { clientId, policyId, ...SYNTHETIC_POLICY_SAMPLE });
}
