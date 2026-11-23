import { createGmailReadOnlyProvider, GmailReadOnlyProviderError } from './gmail-readonly-provider.js';
import { createProviderSyncAttachmentPolicyReader } from './provider-sync-attachment-policy-repository.js';

const AGENCY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CATEGORIES = Object.freeze(['policy_documents', 'estimates', 'photos', 'invoices', 'correspondence', 'other']);
const EMPTY_ATTACHMENT_POLICY = Object.freeze({
  enabled: false,
  allowedMediaTypes: Object.freeze([]),
  allowedExtensions: Object.freeze([]),
  categoryExtensions: Object.freeze(Object.fromEntries(CATEGORIES.map(category => [category, Object.freeze([])]))),
  maxAttachmentBytes: 5 * 1024 * 1024,
});

function invalid() {
  throw new TypeError('Tenant Gmail provider composition is invalid or unavailable.');
}

function snapshotPolicy(value, agencyId) {
  if (value === null || value === undefined) return Object.freeze({ agencyId, version: 0, attachmentPolicy: EMPTY_ATTACHMENT_POLICY });
  const policy = value.attachmentPolicy;
  if (!value || typeof value !== 'object' || value.agencyId !== agencyId
    || !Number.isSafeInteger(value.version) || value.version < 1
    || !policy || typeof policy !== 'object' || Array.isArray(policy)
    || typeof policy.enabled !== 'boolean' || !Array.isArray(policy.allowedMediaTypes)
    || !Array.isArray(policy.allowedExtensions) || !policy.categoryExtensions
    || typeof policy.categoryExtensions !== 'object' || Array.isArray(policy.categoryExtensions)
    || !Number.isSafeInteger(policy.maxAttachmentBytes)) invalid();
  if (Object.keys(policy.categoryExtensions).length !== CATEGORIES.length
    || CATEGORIES.some(category => !Array.isArray(policy.categoryExtensions[category]))) invalid();
  return Object.freeze({ agencyId, version: value.version, attachmentPolicy: Object.freeze({
    enabled: policy.enabled,
    allowedMediaTypes: Object.freeze([...policy.allowedMediaTypes]),
    allowedExtensions: Object.freeze([...policy.allowedExtensions]),
    categoryExtensions: Object.freeze(Object.fromEntries(CATEGORIES.map(category => [category, Object.freeze([...policy.categoryExtensions[category]])]))),
    maxAttachmentBytes: policy.maxAttachmentBytes,
  }) });
}

/**
 * Binds a Gmail read-only client to one agency's current attachment policy.
 * This composition is inert until explicitly called; it is not registered in
 * the production provider-sync worker and never resolves credentials itself.
 */
export async function createTenantGmailReadOnlyProvider({
  agencyId,
  connection,
  readAttachmentPolicy,
  accessTokenProvider,
  fetchImpl,
  ...providerOptions
} = {}) {
  if (!AGENCY_UUID.test(agencyId ?? '') || connection?.agencyId !== agencyId
    || connection?.provider !== 'gmail' || connection?.status !== 'connected'
    || typeof readAttachmentPolicy !== 'function') invalid();

  let initial;
  try {
    initial = snapshotPolicy(await readAttachmentPolicy({ agencyId }), agencyId);
  } catch {
    throw new GmailReadOnlyProviderError('provider_rejected');
  }
  const provider = createGmailReadOnlyProvider({
    ...providerOptions,
    accessTokenProvider,
    fetchImpl,
    attachmentPolicy: initial.attachmentPolicy,
  });

  return Object.freeze({
    requiredOAuthScopes: provider.requiredOAuthScopes,
    policyVersion: initial.version,
    listMessages: provider.listMessages,
    getMessage: provider.getMessage,
    async downloadAttachment(options = {}) {
      let current;
      try {
        current = snapshotPolicy(await readAttachmentPolicy({ agencyId }), agencyId);
      } catch {
        throw new GmailReadOnlyProviderError('provider_rejected');
      }
      if (current.version !== initial.version) throw new GmailReadOnlyProviderError('provider_rejected');
      return provider.downloadAttachment(options);
    },
  });
}

/** Builds the same inert tenant composition with policy reads bound to the worker DB role. */
export function createDatabaseBackedTenantGmailReadOnlyProvider({
  pool,
  databaseResourceId,
  ...providerOptions
} = {}) {
  const readAttachmentPolicy = createProviderSyncAttachmentPolicyReader({
    pool,
    agencyId: providerOptions.agencyId,
    databaseResourceId,
  });
  return createTenantGmailReadOnlyProvider({ ...providerOptions, readAttachmentPolicy });
}
