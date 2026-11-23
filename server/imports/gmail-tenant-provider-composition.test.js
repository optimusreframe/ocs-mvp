import assert from 'node:assert/strict';
import test from 'node:test';
import { createDatabaseBackedTenantGmailReadOnlyProvider, createTenantGmailReadOnlyProvider } from './gmail-tenant-provider-composition.js';
import { GMAIL_READONLY_SCOPE, GmailReadOnlyProviderError } from './gmail-readonly-provider.js';

const AGENCY_A = '84a2b1d5-68bb-4a63-a2b7-61ffbe987001';
const AGENCY_B = '84a2b1d5-68bb-4a63-a2b7-61ffbe987002';
const connection = agencyId => ({ agencyId, provider: 'gmail', status: 'connected' });
const policy = (agencyId, version, enabled = true) => ({
  agencyId,
  version,
  attachmentPolicy: {
    enabled,
    allowedMediaTypes: ['application/pdf'],
    allowedExtensions: ['.pdf'],
    categoryExtensions: {
      policy_documents: ['.pdf'], estimates: ['.pdf'], photos: [],
      invoices: ['.pdf'], correspondence: ['.pdf'], other: [],
    },
    maxAttachmentBytes: 1024,
  },
});
const response = value => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });

test('tenant Gmail composition requires a matching agency connection and policy projection', async () => {
  let policyReads = 0;
  const readAttachmentPolicy = async scope => { policyReads += 1; assert.deepEqual(scope, { agencyId: AGENCY_A }); return policy(AGENCY_A, 4); };
  const provider = await createTenantGmailReadOnlyProvider({
    agencyId: AGENCY_A, connection: connection(AGENCY_A), readAttachmentPolicy,
    accessTokenProvider: { async getAccessToken() { return 'synthetic-access-token-123'; } },
    fetchImpl: async () => response({ size: 4, data: Buffer.from('%PDF').toString('base64url') }),
  });
  assert.equal(provider.policyVersion, 4);
  assert.deepEqual(provider.requiredOAuthScopes, [GMAIL_READONLY_SCOPE]);
  assert.equal(policyReads, 1);
  await assert.rejects(createTenantGmailReadOnlyProvider({
    agencyId: AGENCY_A, connection: connection(AGENCY_B), readAttachmentPolicy,
    accessTokenProvider: { async getAccessToken() { return 'synthetic-access-token-123'; } }, fetchImpl: async () => response({}),
  }), TypeError);
  await assert.rejects(createTenantGmailReadOnlyProvider({
    agencyId: AGENCY_A, connection: connection(AGENCY_A),
    readAttachmentPolicy: async () => policy(AGENCY_B, 4),
    accessTokenProvider: { async getAccessToken() { return 'synthetic-access-token-123'; } }, fetchImpl: async () => response({}),
  }), GmailReadOnlyProviderError);
});

test('tenant Gmail composition reloads the tenant policy before attachment fetch and denies version drift', async () => {
  let current = policy(AGENCY_A, 7);
  const fetches = [];
  const provider = await createTenantGmailReadOnlyProvider({
    agencyId: AGENCY_A, connection: connection(AGENCY_A), readAttachmentPolicy: async ({ agencyId }) => {
      assert.equal(agencyId, AGENCY_A);
      return current;
    },
    accessTokenProvider: { async getAccessToken(options) { assert.equal(options.requiredScope, GMAIL_READONLY_SCOPE); return 'synthetic-access-token-123'; } },
    fetchImpl: async (url, options) => { fetches.push({ url, options }); return response({ size: 4, data: Buffer.from('%PDF').toString('base64url') }); },
    maxAttachmentBytes: 1024,
  });
  const attachment = { attachmentId: 'attachment_1', filename: 'policy-demo.pdf', mimeType: 'application/pdf', size: 4 };
  const bytes = await provider.downloadAttachment({ messageId: 'message_1', attachment, category: 'policy_documents' });
  assert.equal(bytes.toString('ascii'), '%PDF');
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].options.method, 'GET');

  current = policy(AGENCY_A, 8);
  await assert.rejects(provider.downloadAttachment({ messageId: 'message_1', attachment, category: 'policy_documents' }), error =>
    error instanceof GmailReadOnlyProviderError && error.code === 'provider_rejected');
  assert.equal(fetches.length, 1, 'a changed tenant policy stops before provider transport');
});

test('tenant Gmail composition defaults missing policy to disabled and fails closed on read errors', async () => {
  let fetches = 0;
  const common = {
    agencyId: AGENCY_A, connection: connection(AGENCY_A),
    accessTokenProvider: { async getAccessToken() { return 'synthetic-access-token-123'; } },
    fetchImpl: async () => { fetches += 1; return response({ size: 4, data: Buffer.from('%PDF').toString('base64url') }); },
  };
  const provider = await createTenantGmailReadOnlyProvider({ ...common, readAttachmentPolicy: async () => null });
  assert.equal(provider.policyVersion, 0);
  await assert.rejects(provider.downloadAttachment({
    messageId: 'message_1', attachment: { attachmentId: 'attachment_1', filename: 'policy-demo.pdf', mimeType: 'application/pdf', size: 4 }, category: 'policy_documents',
  }), TypeError);
  await assert.rejects(createTenantGmailReadOnlyProvider({
    ...common, readAttachmentPolicy: async () => { throw new Error('private database details'); },
  }), error => error instanceof GmailReadOnlyProviderError && !error.message.includes('private database details'));
  assert.equal(fetches, 0, 'missing policy and lookup errors never reach Gmail transport');
});

test('database-backed Gmail composition binds SQL policy reads and blocks version drift before transport', async () => {
  let storedPolicy = policy(AGENCY_A, 12);
  const statements = [];
  const pool = {
    async connect() {
      return {
        async query(sql) {
          statements.push(sql);
          if (sql.includes('app_provider_sync_worker_runtime_database_matches')) return { rows: [{ matches: true }] };
          if (sql.includes('FROM public.agency_email_attachment_policies')) return { rows: [{
            agencyId: storedPolicy.agencyId,
            ...storedPolicy.attachmentPolicy,
            version: storedPolicy.version,
          }] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  let fetches = 0;
  const options = {
    pool, databaseResourceId: 'db:synthetic-agency-a', agencyId: AGENCY_A, connection: connection(AGENCY_A),
    accessTokenProvider: { async getAccessToken() { return 'synthetic-access-token-123'; } },
    fetchImpl: async () => { fetches += 1; return response({ size: 4, data: Buffer.from('%PDF').toString('base64url') }); },
    maxAttachmentBytes: 1024,
  };
  const attachment = { attachmentId: 'attachment_1', filename: 'policy-demo.pdf', mimeType: 'application/pdf', size: 4 };
  const provider = await createDatabaseBackedTenantGmailReadOnlyProvider(options);
  assert.equal(provider.policyVersion, 12);
  assert.equal(statements.filter(sql => sql === 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY').length, 1);
  assert.equal(statements.filter(sql => sql === 'SET LOCAL ROLE ocs_provider_sync_worker').length, 1);

  storedPolicy = policy(AGENCY_A, 13);
  await assert.rejects(provider.downloadAttachment({ messageId: 'message_1', attachment, category: 'policy_documents' }),
    error => error instanceof GmailReadOnlyProviderError && error.code === 'provider_rejected');
  assert.equal(fetches, 0, 'a database policy version change blocks the Gmail transport');

  const currentProvider = await createDatabaseBackedTenantGmailReadOnlyProvider(options);
  const bytes = await currentProvider.downloadAttachment({ messageId: 'message_1', attachment, category: 'policy_documents' });
  assert.equal(bytes.toString('ascii'), '%PDF');
  assert.equal(fetches, 1);
});
