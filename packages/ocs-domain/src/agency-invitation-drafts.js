const staffRoles = new Set(['agency_admin', 'adjuster', 'assistant', 'accounting']);
const maxLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const minimumLifetimeMs = 60 * 1000;

export class AgencyInvitationDraftError extends Error {
  constructor(code) {
    super(code);
    this.name = 'AgencyInvitationDraftError';
    this.code = code;
  }
}

export function normalizeInvitationEmail(value) {
  if (typeof value !== 'string') throw new AgencyInvitationDraftError('invalid_email');
  const email = value.trim().toLowerCase();
  if (email.length < 6 || email.length > 254 || /[\u0000-\u0020\u007f]/.test(email)) throw new AgencyInvitationDraftError('invalid_email');
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (at < 1 || at !== email.indexOf('@') || local.length > 64 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)
    || !domain || domain.length > 253 || domain.startsWith('.') || domain.endsWith('.')
    || !domain.split('.').every(label => label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label))) {
    throw new AgencyInvitationDraftError('invalid_email');
  }
  return email;
}

/** Local demo invitations may only contain addresses under reserved example/test domains. */
export function isReservedSyntheticInvitationEmail(value) {
  let email;
  try { email = normalizeInvitationEmail(value); } catch { return false; }
  const domain = email.slice(email.lastIndexOf('@') + 1);
  const finalLabel = domain.split('.').at(-1);
  return ['invalid', 'test', 'example'].includes(finalLabel)
    || ['example.com', 'example.net', 'example.org'].includes(domain);
}

export function normalizeAgencyInvitationDraftContent(input, { current = null } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AgencyInvitationDraftError('invalid_input');
  const email = Object.hasOwn(input, 'email') ? normalizeInvitationEmail(input.email) : current?.email;
  const role = Object.hasOwn(input, 'role') ? input.role : current?.role;
  if (typeof email !== 'string' || !staffRoles.has(role)) throw new AgencyInvitationDraftError('invalid_role');
  const expiresAt = Object.hasOwn(input, 'expiresAt') ? input.expiresAt : current?.expiresAt;
  if (typeof expiresAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(expiresAt)) throw new AgencyInvitationDraftError('invalid_expiry');
  const expiry = Date.parse(expiresAt);
  if (!Number.isFinite(expiry)) throw new AgencyInvitationDraftError('invalid_expiry');
  return { email, role, expiresAt: new Date(expiry).toISOString() };
}

export function normalizeAgencyInvitationDraft(input, { now = Date.now(), current = null } = {}) {
  const value = normalizeAgencyInvitationDraftContent(input, { current });
  const expiry = Date.parse(value.expiresAt);
  if (!Number.isFinite(now) || expiry - now < minimumLifetimeMs || expiry - now > maxLifetimeMs) throw new AgencyInvitationDraftError('invalid_expiry');
  return value;
}

export const AGENCY_INVITATION_DRAFT_MAX_LIFETIME_DAYS = 30;
export const AGENCY_INVITATION_DRAFT_ROLES = Object.freeze([...staffRoles]);
