import { fail } from './errors.js';

const welcomeTemplatePlaceholders = new Set(['agency_name', 'claim_number', 'policyholder_name']);

/** Validate plain-text agency welcome copy and allow only the supported merge fields. */
export function validateWelcomeTemplate(input) {
  const subject = String(input?.subject ?? '').trim();
  const body = String(input?.body ?? '').replace(/\r\n?/g, '\n').trim();
  if (!subject || subject.length > 200 || /[\r\n]/.test(subject)) {
    fail('VALIDATION_ERROR', 'Welcome template subject must contain 1–200 characters on one line.', 422);
  }
  if (!body || body.length > 4000) fail('VALIDATION_ERROR', 'Welcome template body must contain 1–4,000 characters.', 422);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(subject + body)) {
    fail('VALIDATION_ERROR', 'Welcome template text contains unsupported control characters.', 422);
  }
  const placeholders = [...subject.matchAll(/{{\s*([^{}]+?)\s*}}/g), ...body.matchAll(/{{\s*([^{}]+?)\s*}}/g)]
    .map((match) => match[1].trim());
  const withoutCompletePlaceholders = `${subject}\n${body}`.replace(/{{\s*[^{}]+?\s*}}/g, '');
  if (withoutCompletePlaceholders.includes('{{') || withoutCompletePlaceholders.includes('}}')) {
    fail('VALIDATION_ERROR', 'Welcome template contains an incomplete variable.', 422);
  }
  const hasUnknown = placeholders.some((key) => !welcomeTemplatePlaceholders.has(key));
  if (hasUnknown) fail('VALIDATION_ERROR', 'Welcome template contains an unsupported variable.', 422);
  const hasSpanishSubject = Object.hasOwn(input ?? {}, 'subjectEs');
  const hasSpanishBody = Object.hasOwn(input ?? {}, 'bodyEs');
  if (hasSpanishSubject !== hasSpanishBody) fail('VALIDATION_ERROR', 'Spanish welcome template requires both a subject and a body.', 422);
  let subjectEs = null; let bodyEs = null;
  if (hasSpanishSubject) {
    const spanish = validateWelcomeTemplateText(input.subjectEs, input.bodyEs);
    subjectEs = spanish.subject; bodyEs = spanish.body;
  }
  const canonicalize = (value) => value.replace(/{{\s*([^{}]+?)\s*}}/g, (_match, key) => `{{${key.trim()}}}`);
  return { subject: canonicalize(subject), body: canonicalize(body), ...(hasSpanishSubject ? { subjectEs, bodyEs } : {}), placeholders: [...new Set(placeholders)] };
}

function validateWelcomeTemplateText(rawSubject, rawBody) {
  const subject = String(rawSubject ?? '').trim();
  const body = String(rawBody ?? '').replace(/\r\n?/g, '\n').trim();
  if (!subject || subject.length > 200 || /[\r\n]/.test(subject)) fail('VALIDATION_ERROR', 'Welcome template subject must contain 1–200 characters on one line.', 422);
  if (!body || body.length > 4000) fail('VALIDATION_ERROR', 'Welcome template body must contain 1–4,000 characters.', 422);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(subject + body)) fail('VALIDATION_ERROR', 'Welcome template text contains unsupported control characters.', 422);
  const placeholders = [...subject.matchAll(/{{\s*([^{}]+?)\s*}}/g), ...body.matchAll(/{{\s*([^{}]+?)\s*}}/g)].map((match) => match[1].trim());
  const combined = `${subject}\n${body}`.replace(/{{\s*[^{}]+?\s*}}/g, '');
  if (combined.includes('{{') || combined.includes('}}')) fail('VALIDATION_ERROR', 'Welcome template contains an incomplete variable.', 422);
  if (placeholders.some((key) => !welcomeTemplatePlaceholders.has(key))) fail('VALIDATION_ERROR', 'Welcome template contains an unsupported variable.', 422);
  const canonicalize = (value) => value.replace(/{{\s*([^{}]+?)\s*}}/g, (_match, key) => `{{${key.trim()}}}`);
  return { subject: canonicalize(subject), body: canonicalize(body) };
}

function requirePortalMembership(context) {
  if (!context?.actor?.id || context.actor.kind !== 'portal' || !context.agencyId || context.actor.agencyId !== context.agencyId) {
    fail('UNAUTHENTICATED', 'A valid portal identity is required.', 401);
  }
  const membership = context.portalMembership;
  if (!membership || membership.agencyId !== context.agencyId || membership.status !== 'active' || !membership.policyholderId) {
    fail('FORBIDDEN', 'An active portal membership is required.', 403);
  }
  const policyholder = Array.isArray(context.policyholders)
    ? context.policyholders.find((record) => record.id === membership.policyholderId && record.agencyId === context.agencyId && record.status === 'active')
    : undefined;
  if (!policyholder || !policyholder.clientId) fail('UNAUTHENTICATED', 'The portal membership could not be resolved.', 401);
  return policyholder;
}

/**
 * Returns the allowlisted Customer Portal projection for a policyholder resolved
 * by trusted server-side identity. Callers must never populate portalMembership
 * from request parameters.
 */
export function listPortalClaims(context) {
  const policyholder = requirePortalMembership(context);
  const policyholderId = policyholder.id;
  const claims = Array.isArray(context.claims) ? context.claims : [];
  const documents = Array.isArray(context.documents) ? context.documents : [];
  return {
    items: claims
      .filter((claim) => claim.agencyId === context.agencyId && claim.clientId === policyholder.clientId && claim.status !== 'deleted' && Array.isArray(claim.policyholderIds) && claim.policyholderIds.includes(policyholderId))
      .map((claim) => ({
        id: claim.id,
        claimNumber: claim.claimNumber,
        lossType: claim.lossType,
        lossDate: claim.lossDate,
        // A customer's portal must not reveal the agency's configurable workflow
        // stage names. Publish only the coarse claim lifecycle state.
        status: claim.status === 'closed' ? 'completed' : 'in_progress',
        documents: documents
          .filter((document) => document.agencyId === context.agencyId && document.claimId === claim.id && document.status === 'available_internal' && document.scanStatus === 'clean' && document.classification === 'customer_shareable' && document.visibility === 'customer' && document.policyholderId === policyholderId)
          .map((document) => ({ id: document.id, fileName: document.fileName, version: document.version }))
          .filter((document) => typeof document.id === 'string' && typeof document.fileName === 'string' && Number.isInteger(document.version) && document.version > 0),
      }))
      .sort((left, right) => right.lossDate.localeCompare(left.lossDate) || right.id.localeCompare(left.id)),
  };
}
