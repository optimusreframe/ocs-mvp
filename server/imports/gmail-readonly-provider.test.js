import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createGmailReadOnlyProvider,
  GMAIL_READONLY_API_ROOT,
  GMAIL_READONLY_SCOPE,
  GmailReadOnlyProviderError,
} from './gmail-readonly-provider.js';

const response = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'content-type': 'application/json' },
});
const tokenProvider = { async getAccessToken() { return 'synthetic-access-token-123'; } };
const enabledPolicy = Object.freeze({
  enabled: true,
  allowedMediaTypes: ['application/pdf'],
  allowedExtensions: ['.pdf'],
  categoryExtensions: {
    policy_documents: ['.pdf'], estimates: ['.pdf'], photos: [], invoices: [], correspondence: ['.pdf'], other: ['.pdf'],
  },
  maxAttachmentBytes: 100,
});

test('Gmail read-only adapter requires explicit credentials and transport and exposes only the read-only scope', () => {
  assert.throws(() => createGmailReadOnlyProvider(), /configuration or request is invalid/);
  assert.throws(() => createGmailReadOnlyProvider({ accessTokenProvider: tokenProvider }), /configuration or request is invalid/);
  const provider = createGmailReadOnlyProvider({ accessTokenProvider: tokenProvider, fetchImpl: async () => response({}) });
  assert.deepEqual(provider.requiredOAuthScopes, [GMAIL_READONLY_SCOPE]);
  assert.equal(GMAIL_READONLY_API_ROOT, 'https://gmail.googleapis.com/gmail/v1/users/me');
});

test('Gmail list uses a bounded Inbox-only GET and returns opaque message references', async () => {
  const calls = [];
  const scopes = [];
  const provider = createGmailReadOnlyProvider({
    accessTokenProvider: { async getAccessToken(options) { scopes.push(options.requiredScope); return 'synthetic-access-token-123'; } },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return response({ messages: [{ id: 'message_01', threadId: 'thread_01' }], nextPageToken: 'next-page' });
    },
  });
  const page = await provider.listMessages({ query: 'has:attachment newer_than:30d', maxResults: 20, labelIds: ['INBOX', 'IMPORTANT'] });
  const requestUrl = new URL(calls[0].url);
  assert.equal(requestUrl.origin, 'https://gmail.googleapis.com');
  assert.equal(requestUrl.pathname, '/gmail/v1/users/me/messages');
  assert.equal(requestUrl.searchParams.get('q'), 'has:attachment newer_than:30d');
  assert.equal(requestUrl.searchParams.get('maxResults'), '20');
  assert.deepEqual(requestUrl.searchParams.getAll('labelIds'), ['INBOX', 'IMPORTANT']);
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.headers.authorization, 'Bearer synthetic-access-token-123');
  assert.deepEqual(scopes, [GMAIL_READONLY_SCOPE]);
  assert.deepEqual(page, { messages: [{ id: 'message_01', threadId: 'thread_01' }], nextPageToken: 'next-page' });
  await assert.rejects(provider.listMessages({ maxResults: 101 }), TypeError);
});

test('Gmail message read extracts nested attachment metadata without downloading unsupported MIME types', async () => {
  const calls = [];
  const provider = createGmailReadOnlyProvider({ accessTokenProvider: tokenProvider, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return response({
      id: 'message_02', threadId: 'thread_02', payload: { mimeType: 'multipart/mixed', parts: [
        { mimeType: 'application/pdf', filename: '../policy-demo.pdf', body: { attachmentId: 'attachment_pdf', size: 6 } },
        { mimeType: 'application/pdf', filename: 'inline-policy.pdf', body: { data: 'c2VjcmV0', size: 6 } },
        { mimeType: 'application/x-msdownload', filename: 'unsafe.exe', body: { attachmentId: 'attachment_exe', size: 1 } },
        { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { size: 4, data: 'dGVzdA' } }] },
      ] },
    });
  } });
  const result = await provider.getMessage({ messageId: 'message_02' });
  assert.equal(new URL(calls[0].url).pathname, '/gmail/v1/users/me/messages/message_02');
  assert.equal(new URL(calls[0].url).searchParams.get('format'), 'full');
  assert.equal(calls[0].options.method, 'GET');
  assert.deepEqual(result.attachments.map(({ filename, mimeType, size, attachmentId }) => ({ filename, mimeType, size, attachmentId })), [
    { filename: '.._policy-demo.pdf', mimeType: 'application/pdf', size: 6, attachmentId: 'attachment_pdf' },
    { filename: 'inline-policy.pdf', mimeType: 'application/pdf', size: 6, attachmentId: null },
    { filename: 'unsafe.exe', mimeType: 'application/x-msdownload', size: 1, attachmentId: 'attachment_exe' },
  ]);
  const inlinePart = result.message.payload.parts.find(part => part.filename === 'inline-policy.pdf');
  assert.equal(Object.hasOwn(inlinePart.body, 'data'), false, 'inline attachment bytes are removed before the message leaves the adapter');
  assert.equal(Object.hasOwn(result.attachments[1], 'inlineData'), false, 'attachment metadata never contains a bypass payload');
  assert.equal(JSON.stringify(result).includes('c2VjcmV0'), false, 'serialized adapter output cannot expose inline attachment bytes');
  await assert.rejects(provider.downloadAttachment({ messageId: 'message_02', attachment: result.attachments[1] }), TypeError);
  assert.equal(calls.length, 1, 'an inline attachment without a provider attachment ID cannot trigger a download');
});

test('Gmail attachment download enforces tenant MIME allowlist, byte limit and exact decoded length', async () => {
  const calls = [];
  const bytes = Buffer.from('%PDF-1', 'ascii');
  const provider = createGmailReadOnlyProvider({
    accessTokenProvider: tokenProvider,
    attachmentPolicy: enabledPolicy,
    maxAttachmentBytes: 100,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return response({ size: bytes.length, data: bytes.toString('base64url') });
    },
  });
  const attachment = { attachmentId: 'attachment_1', filename: 'policy-demo.pdf', mimeType: 'application/pdf', size: bytes.length };
  const downloaded = await provider.downloadAttachment({ messageId: 'message_03', attachment, category: 'policy_documents' });
  assert.deepEqual(downloaded, bytes);
  assert.equal(new URL(calls[0].url).pathname, '/gmail/v1/users/me/messages/message_03/attachments/attachment_1');
  assert.equal(calls[0].options.method, 'GET');
  const requestCount = calls.length;
  await assert.rejects(provider.downloadAttachment({ messageId: 'message_03', attachment: { ...attachment, mimeType: 'application/x-msdownload' }, category: 'policy_documents' }), TypeError);
  assert.equal(calls.length, requestCount, 'disallowed attachment MIME is rejected before transport');
  await assert.rejects(provider.downloadAttachment({ messageId: 'message_03', attachment, category: 'photos' }), TypeError, 'the Admin category allowlist is enforced before transport');
  await assert.rejects(provider.downloadAttachment({ messageId: 'message_03', attachment: { ...attachment, filename: 'policy.jpg' }, category: 'policy_documents' }), TypeError, 'the extension must agree with MIME and category');
  const disabled = createGmailReadOnlyProvider({ accessTokenProvider: tokenProvider, fetchImpl: async () => assert.fail('disabled policy must reject before transport') });
  await assert.rejects(disabled.downloadAttachment({ messageId: 'message_03', attachment, category: 'policy_documents' }), TypeError, 'attachments stay disabled until tenant policy explicitly enables them');
  const mismatch = createGmailReadOnlyProvider({ accessTokenProvider: tokenProvider, attachmentPolicy: enabledPolicy, fetchImpl: async () => response({ size: 99, data: bytes.toString('base64url') }) });
  await assert.rejects(mismatch.downloadAttachment({ messageId: 'message_03', attachment, category: 'policy_documents' }), GmailReadOnlyProviderError);
});

test('Gmail adapter bounds provider failures and never reflects response text or token data', async () => {
  for (const [status, code] of [[401, 'provider_rejected'], [429, 'provider_retryable'], [503, 'provider_ambiguous']]) {
    const provider = createGmailReadOnlyProvider({ accessTokenProvider: tokenProvider, fetchImpl: async () => response({ detail: 'private provider body' }, status) });
    await assert.rejects(provider.listMessages(), (error) => error instanceof GmailReadOnlyProviderError
      && error.code === code && !error.message.includes('private provider body') && !error.message.includes('synthetic-access-token'));
  }
  const oversized = createGmailReadOnlyProvider({ accessTokenProvider: tokenProvider, maxResponseBytes: 1024, fetchImpl: async () => new Response(JSON.stringify({ data: 'x'.repeat(1500) }), { status: 200 }) });
  await assert.rejects(oversized.listMessages(), GmailReadOnlyProviderError);
});
