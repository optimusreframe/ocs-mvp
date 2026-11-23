import { randomUUID } from 'node:crypto';
import { fail } from './errors.js';

const LOSS_TYPES = new Set(['water', 'mold', 'wind', 'hurricane', 'fire', 'other']);

function requireContext(context, permission) {
  if (!context?.actor?.id || !context?.agencyId || context.actor.agencyId !== context.agencyId) {
    fail('UNAUTHENTICATED', 'A valid agency membership is required.', 401);
  }
  if (!Array.isArray(context.permissions) || !context.permissions.includes(permission)) {
    fail('FORBIDDEN', 'This action is not permitted.', 403);
  }
}

function findInAgency(records, id, agencyId) {
  if (!Array.isArray(records)) return undefined;
  return records.find((record) => record.id === id && record.agencyId === agencyId && record.status !== 'deleted');
}

function isIsoCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function requireObject(record, message = 'The requested resource was not found.') {
  if (!record) fail('NOT_FOUND', message, 404);
  return record;
}

function auditEvent({ idFactory, now, context, type, objectType, objectId, changes = {} }) {
  return {
    id: idFactory(),
    agencyId: context.agencyId,
    actorId: context.actor.id,
    type,
    objectType,
    objectId,
    occurredAt: now().toISOString(),
    changes,
  };
}

export function createClaim(input, context, dependencies = {}) {
  requireContext(context, 'claims.create');
  const idFactory = dependencies.idFactory ?? randomUUID;
  const now = dependencies.now ?? (() => new Date());

  if (!input || typeof input !== 'object') fail('VALIDATION_ERROR', 'A claim payload is required.');
  for (const field of ['clientId', 'propertyId', 'lossType', 'lossDate']) {
    if (typeof input[field] !== 'string' || input[field].trim() === '') {
      fail('VALIDATION_ERROR', `Field ${field} is required.`);
    }
  }
  if (!LOSS_TYPES.has(input.lossType)) fail('VALIDATION_ERROR', 'Unsupported loss type.');
  if (!isIsoCalendarDate(input.lossDate)) {
    fail('VALIDATION_ERROR', 'Loss date must be a valid ISO calendar date.');
  }
  if (input.region !== undefined && (typeof input.region !== 'string' || !/^[A-Z]{2}$/.test(input.region))) {
    fail('VALIDATION_ERROR', 'Region must be a two-letter uppercase state code.');
  }

  const client = requireObject(findInAgency(context.clients, input.clientId, context.agencyId));
  const property = requireObject(findInAgency(context.properties, input.propertyId, context.agencyId));
  if (client.status !== 'active' || property.status !== 'active') fail('RECORD_NOT_ACTIVE', 'The client and property must be active.', 422);
  if (property.clientId !== client.id) fail('RELATIONSHIP_MISMATCH', 'The property is not linked to this client.', 422);

  const policyholderIds = input.policyholderIds ?? [client.id];
  if (!Array.isArray(policyholderIds) || policyholderIds.length === 0 || new Set(policyholderIds).size !== policyholderIds.length) {
    fail('VALIDATION_ERROR', 'At least one unique policyholder is required.');
  }
  for (const policyholderId of policyholderIds) {
    const policyholder = requireObject(findInAgency(context.policyholders, policyholderId, context.agencyId));
    if (policyholder.status !== 'active' || (policyholder.id !== client.id && policyholder.clientId !== client.id)) {
      fail('RELATIONSHIP_MISMATCH', 'Every policyholder must be active and linked to this client.', 422);
    }
  }

  let policy;
  if (input.policyId) {
    policy = requireObject(findInAgency(context.policies, input.policyId, context.agencyId));
    if (policy.clientId !== client.id || policy.propertyId !== property.id) {
      fail('RELATIONSHIP_MISMATCH', 'The policy is not linked to this client and property.', 422);
    }
    if (policy.status !== 'active') fail('RECORD_NOT_ACTIVE', 'The policy must be active.', 422);
  }

  const workflow = context.workflow;
  if (!workflow?.id || !workflow?.version || workflow.status !== 'published' || !workflow.initialStage || !Array.isArray(workflow.stages)) {
    fail('WORKFLOW_UNAVAILABLE', 'A published claim workflow is required.', 409);
  }
  if (!workflow.stages.some((stage) => stage.key === workflow.initialStage)) {
    fail('WORKFLOW_INVALID', 'The workflow initial stage is not configured.', 409);
  }

  const region = input.region ?? property.region;
  if (typeof region !== 'string' || !/^[A-Z]{2}$/.test(region)) {
    fail('VALIDATION_ERROR', 'A valid two-letter state code is required for licensing checks.');
  }
  const claim = {
    id: idFactory(),
    agencyId: context.agencyId,
    clientId: client.id,
    policyholderIds: [...policyholderIds],
    propertyId: property.id,
    ...(policy ? { policyId: policy.id } : {}),
    lossType: input.lossType,
    lossDate: input.lossDate,
    region,
    stage: workflow.initialStage,
    status: 'open',
    workflowId: workflow.id,
    workflowVersion: workflow.version,
    version: 1,
    createdAt: now().toISOString(),
    createdBy: context.actor.id,
  };

  return {
    claim,
    events: [auditEvent({ idFactory, now, context, type: 'claim.created', objectType: 'claim', objectId: claim.id, changes: { stage: claim.stage, workflowVersion: claim.workflowVersion } })],
  };
}

export function assignClaim(claim, membershipId, expectedVersion, context, dependencies = {}) {
  requireContext(context, 'claims.assign');
  requireObject(claim);
  if (claim.agencyId !== context.agencyId) fail('NOT_FOUND', 'The requested resource was not found.', 404);
  if (claim.status === 'closed') fail('CLAIM_CLOSED', 'Closed claims cannot be reassigned.', 409);
  if (!Number.isInteger(expectedVersion) || expectedVersion !== claim.version) {
    fail('VERSION_CONFLICT', 'The claim changed. Reload it and try again.', 412);
  }
  const membership = requireObject(findInAgency(context.memberships, membershipId, context.agencyId));
  if (membership.status !== 'active' || !membership.userId) {
    fail('ASSIGNEE_UNAVAILABLE', 'The selected assignee is not active in this agency.', 422);
  }
  const idFactory = dependencies.idFactory ?? randomUUID;
  const now = dependencies.now ?? (() => new Date());
  const roles = Array.isArray(membership.roles) ? membership.roles : [membership.role];
  if (roles.includes('adjuster')) {
    const currentDate = now().toISOString().slice(0, 10);
    const hasCurrentLicense = Array.isArray(context.licenses) && context.licenses.some((license) =>
      license.agencyId === context.agencyId && license.membershipId === membership.id && license.region === claim.region &&
      license.status === 'active' &&
      typeof license.validFrom === 'string' && typeof license.expiresAt === 'string' &&
      isIsoCalendarDate(license.validFrom.slice(0, 10)) && isIsoCalendarDate(license.expiresAt.slice(0, 10)) &&
      license.validFrom.slice(0, 10) <= currentDate && license.expiresAt.slice(0, 10) >= currentDate);
    if (!hasCurrentLicense) fail('ADJUSTER_LICENSE_REQUIRED', 'The assignee has no active license for this claim region.', 422);
  }
  const updated = { ...claim, assigneeMembershipId: membership.id, version: claim.version + 1, updatedAt: now().toISOString() };
  return {
    claim: updated,
    events: [auditEvent({ idFactory, now, context, type: 'claim.assigned', objectType: 'claim', objectId: claim.id, changes: { assigneeMembershipId: membership.id } })],
  };
}

export function transitionClaim(claim, command, expectedVersion, context, dependencies = {}) {
  requireContext(context, 'claims.transition');
  requireObject(claim);
  if (claim.agencyId !== context.agencyId) fail('NOT_FOUND', 'The requested resource was not found.', 404);
  if (!Number.isInteger(expectedVersion) || expectedVersion !== claim.version) {
    fail('VERSION_CONFLICT', 'The claim changed. Reload it and try again.', 412);
  }
  if (!context.workflow || context.workflow.id !== claim.workflowId || context.workflow.version !== claim.workflowVersion) {
    fail('WORKFLOW_VERSION_MISMATCH', 'The claim workflow version is unavailable.', 409);
  }
  if (!Array.isArray(context.workflow.transitions)) fail('WORKFLOW_INVALID', 'The workflow transitions are not configured.', 409);
  const transitionKey = typeof command === 'string' ? command : command?.transitionKey;
  const rawReason = typeof command === 'object' && command ? command.reason : undefined;
  if (rawReason !== undefined && rawReason !== null && (typeof rawReason !== 'string' || rawReason.length < 1 || rawReason.length > 500)) {
    fail('VALIDATION_ERROR', 'Transition reason must be a string of 1 to 500 characters.');
  }
  const reason = typeof rawReason === 'string' ? rawReason.trim() : undefined;
  const transition = context.workflow.transitions.find((item) => item.key === transitionKey && item.from === claim.stage);
  if (!transition) fail('TRANSITION_NOT_ALLOWED', 'This claim transition is not available.', 409);
  if (claim.status === 'closed' && transition.to !== 'closed') {
    if (!context.permissions.includes('claims.reopen')) fail('FORBIDDEN', 'Reopening this claim is not permitted.', 403);
    if (!reason || reason.length > 500) fail('REASON_REQUIRED', 'A reason is required to reopen a claim.', 422);
  }

  const documents = Array.isArray(context.documents) ? context.documents : [];
  const missing = (transition.requiredDocumentTypes ?? []).filter((type) => !documents.some((document) =>
    document.agencyId === context.agencyId && document.claimId === claim.id && document.type === type && document.scanStatus === 'clean' && document.status === 'available_internal'));
  if (missing.length) fail('PRECONDITION_FAILED', 'Required claim materials are not available.', 422);

  const idFactory = dependencies.idFactory ?? randomUUID;
  const now = dependencies.now ?? (() => new Date());
  const updated = {
    ...claim,
    stage: transition.to,
    status: transition.to === 'closed' ? 'closed' : 'open',
    version: claim.version + 1,
    updatedAt: now().toISOString(),
  };
  const reopening = claim.status === 'closed' && transition.to !== 'closed';
  return {
    claim: updated,
    events: [auditEvent({ idFactory, now, context, type: 'claim.transitioned', objectType: 'claim', objectId: claim.id, changes: { from: claim.stage, key: transition.key, to: updated.stage, ...(reopening ? { reasonPresent: Boolean(reason) } : {}) } })],
  };
}
