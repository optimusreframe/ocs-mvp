import { randomUUID } from 'node:crypto';
import { fail } from './errors.js';

function requirePublicationContext(context) {
  if (!context?.actor?.id || !context?.agencyId || context.actor.agencyId !== context.agencyId) {
    fail('UNAUTHENTICATED', 'A valid agency membership is required.', 401);
  }
  if (!Array.isArray(context.permissions) || !context.permissions.includes('documents.publish')) {
    fail('FORBIDDEN', 'This action is not permitted.', 403);
  }
}

export function setDocumentPublication(document, claim, request, expectedRevision, context, dependencies = {}) {
  requirePublicationContext(context);
  if (!document || !claim || document.agencyId !== context.agencyId || claim.agencyId !== context.agencyId || document.claimId !== claim.id) {
    fail('NOT_FOUND', 'The requested resource was not found.', 404);
  }
  if (!Number.isInteger(expectedRevision) || expectedRevision !== document.visibilityRevision) {
    fail('VERSION_CONFLICT', 'The document visibility changed. Reload it and try again.', 412);
  }
  if (!request || !['internal', 'customer'].includes(request.visibility) || typeof request.policyholderId !== 'string') {
    fail('VALIDATION_ERROR', 'A visibility and policyholder are required.');
  }
  if (request.confirmed !== true) fail('CONFIRMATION_REQUIRED', 'Confirm the visibility change before continuing.', 422);

  if (document.visibility === request.visibility && document.policyholderId === (request.visibility === 'customer' ? request.policyholderId : null)) {
    return { document, events: [] };
  }

  const isLinked = Array.isArray(claim.policyholderIds) && claim.policyholderIds.includes(request.policyholderId);
  const policyholder = Array.isArray(context.policyholders)
    ? context.policyholders.find((record) => record.id === request.policyholderId && record.agencyId === context.agencyId && record.status === 'active')
    : undefined;
  const belongsToClaimClient = policyholder && (policyholder.id === claim.clientId || policyholder.clientId === claim.clientId);
  const isShareable = document.classification === 'customer_shareable';
  const isClean = document.scanStatus === 'clean' && document.status === 'available_internal';
  const isPolicySource = document.documentType === 'policy_source';
  if (request.visibility === 'customer' && (!isLinked || !belongsToClaimClient || !isShareable || !isClean || isPolicySource)) {
    fail('PUBLICATION_NOT_ALLOWED', 'This document cannot be published to the selected policyholder.', 422);
  }

  const now = dependencies.now ?? (() => new Date());
  const idFactory = dependencies.idFactory ?? randomUUID;
  const updated = {
    ...document,
    visibility: request.visibility,
    policyholderId: request.visibility === 'customer' ? request.policyholderId : null,
    visibilityRevision: document.visibilityRevision + 1,
    updatedAt: now().toISOString(),
  };
  const event = {
    id: idFactory(),
    agencyId: context.agencyId,
    actorId: context.actor.id,
    type: request.visibility === 'customer' ? 'document.published' : 'document.publication_revoked',
    objectType: 'document',
    objectId: document.id,
    occurredAt: now().toISOString(),
    changes: { visibility: updated.visibility, policyholderId: updated.policyholderId, visibilityRevision: updated.visibilityRevision },
  };
  return { document: updated, events: [event] };
}
