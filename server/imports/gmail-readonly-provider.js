export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const GMAIL_READONLY_API_ROOT = 'https://gmail.googleapis.com/gmail/v1/users/me';

const allowedFailureCodes = new Set(['provider_ambiguous', 'provider_rejected', 'provider_retryable']);
const opaqueId = /^[A-Za-z0-9_-]{1,256}$/;
const validMimeType = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MIME_EXTENSIONS = Object.freeze({
  'application/pdf': Object.freeze(['.pdf']),
  'image/jpeg': Object.freeze(['.jpg', '.jpeg']),
  'image/png': Object.freeze(['.png']),
});
const ATTACHMENT_CATEGORIES = Object.freeze(['policy_documents', 'estimates', 'photos', 'invoices', 'correspondence', 'other']);
const DISABLED_ATTACHMENT_POLICY = Object.freeze({
  enabled: false,
  allowedMediaTypes: Object.freeze(Object.keys(MIME_EXTENSIONS)),
  allowedExtensions: Object.freeze(['.pdf', '.jpg', '.jpeg', '.png']),
  categoryExtensions: Object.freeze({
    policy_documents: Object.freeze(['.pdf']), estimates: Object.freeze(['.pdf']),
    photos: Object.freeze(['.jpg', '.jpeg', '.png']), invoices: Object.freeze(['.pdf', '.jpg', '.jpeg']),
    correspondence: Object.freeze(['.pdf']), other: Object.freeze(['.pdf']),
  }),
  maxAttachmentBytes: 5 * 1024 * 1024,
});

export class GmailReadOnlyProviderError extends Error {
  constructor(code = 'provider_ambiguous') {
    super('Gmail read-only provider request failed.');
    this.name = 'GmailReadOnlyProviderError';
    this.code = allowedFailureCodes.has(code) ? code : 'provider_ambiguous';
  }
}

function invalid() {
  throw new TypeError('Gmail read-only provider configuration or request is invalid.');
}

function boundedSignal(parentSignal, timeoutMs) {
  if (parentSignal !== undefined && (!parentSignal || typeof parentSignal.addEventListener !== 'function'
    || typeof parentSignal.aborted !== 'boolean')) invalid();
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) invalid();
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parentSignal?.aborted) abort();
  else parentSignal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  timer.unref?.();
  return Object.freeze({
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', abort);
    },
  });
}

function validAccessToken(token) {
  return typeof token === 'string' && token.length >= 16 && token.length <= 8192
    && !/[\u0000-\u0020\u007f]/.test(token);
}

function providerCode(status) {
  if (status === 429) return 'provider_retryable';
  if (Number.isInteger(status) && status >= 400 && status < 500 && status !== 408) return 'provider_rejected';
  return 'provider_ambiguous';
}

async function readJsonBounded(response, maxBytes) {
  if (!response || typeof response.body?.getReader !== 'function'
    || !Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new GmailReadOnlyProviderError();
  const declaredLength = response.headers?.get?.('content-length');
  if (typeof declaredLength === 'string' && /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBytes) {
    await response.body.cancel().catch(() => {});
    throw new GmailReadOnlyProviderError();
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array) || value.byteLength > maxBytes - total) {
        await reader.cancel().catch(() => {});
        throw new GmailReadOnlyProviderError();
      }
      total += value.byteLength;
      chunks.push(Buffer.from(value));
    }
    const source = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, total));
    const value = JSON.parse(source);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid response');
    return value;
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof GmailReadOnlyProviderError) throw error;
    throw new GmailReadOnlyProviderError();
  } finally {
    reader.releaseLock();
  }
}

function normalizedMimeType(value) {
  if (typeof value !== 'string') return '';
  const mime = value.split(';', 1)[0].trim().toLowerCase();
  return validMimeType.test(mime) ? mime : '';
}

function safeAttachmentFilename(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\\/]/g, '_').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255);
}

function attachmentParts(message) {
  const result = [];
  const pending = [message?.payload];
  while (pending.length) {
    const part = pending.pop();
    if (!part || typeof part !== 'object' || Array.isArray(part)) continue;
    if (Array.isArray(part.parts)) {
      for (let index = part.parts.length - 1; index >= 0; index -= 1) pending.push(part.parts[index]);
    }
    const filename = safeAttachmentFilename(part.filename);
    const mimeType = normalizedMimeType(part.mimeType);
    const body = part.body;
    if (!filename || !mimeType || !body || !Number.isSafeInteger(body.size) || body.size < 0) continue;
    const attachmentId = typeof body.attachmentId === 'string' && opaqueId.test(body.attachmentId) ? body.attachmentId : null;
    if (!attachmentId && !(typeof body.data === 'string' && body.data.length > 0)) continue;
    // Inline Gmail attachments must use the same explicit, policy-gated download
    // path as attachment IDs. Returning base64 here would bypass that gate.
    result.push(Object.freeze({ filename, mimeType, size: body.size, attachmentId }));
  }
  return Object.freeze(result);
}

function withoutInlineAttachmentBytes(message) {
  const clone = { ...message };
  const visit = (part) => {
    if (!part || typeof part !== 'object' || Array.isArray(part)) return part;
    const next = { ...part };
    if (Array.isArray(part.parts)) next.parts = part.parts.map(visit);
    if (typeof part.filename === 'string' && part.filename.trim()
      && part.body && typeof part.body === 'object' && !Array.isArray(part.body)
      && Object.hasOwn(part.body, 'data')) {
      next.body = { ...part.body };
      delete next.body.data;
    }
    return next;
  };
  clone.payload = visit(message.payload);
  return clone;
}

function normalizeAttachmentPolicy(policy) {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)
    || typeof policy.enabled !== 'boolean'
    || !Array.isArray(policy.allowedMediaTypes) || !Array.isArray(policy.allowedExtensions)
    || !policy.categoryExtensions || typeof policy.categoryExtensions !== 'object' || Array.isArray(policy.categoryExtensions)
    || !Number.isSafeInteger(policy.maxAttachmentBytes) || policy.maxAttachmentBytes < 1 || policy.maxAttachmentBytes > MAX_ATTACHMENT_BYTES) invalid();
  const supportedTypes = new Set(Object.keys(MIME_EXTENSIONS));
  const supportedExtensions = new Set(Object.values(MIME_EXTENSIONS).flat());
  if (new Set(policy.allowedMediaTypes).size !== policy.allowedMediaTypes.length
    || policy.allowedMediaTypes.some(type => !supportedTypes.has(type))
    || new Set(policy.allowedExtensions).size !== policy.allowedExtensions.length
    || policy.allowedExtensions.some(extension => !supportedExtensions.has(extension))
    || Object.keys(policy.categoryExtensions).length !== ATTACHMENT_CATEGORIES.length
    || ATTACHMENT_CATEGORIES.some(category => !Array.isArray(policy.categoryExtensions[category])
      || new Set(policy.categoryExtensions[category]).size !== policy.categoryExtensions[category].length
      || policy.categoryExtensions[category].some(extension => !supportedExtensions.has(extension) || !policy.allowedExtensions.includes(extension)))) invalid();
  for (const [type, extensions] of Object.entries(MIME_EXTENSIONS)) {
    if (policy.allowedMediaTypes.includes(type) && !extensions.some(extension => policy.allowedExtensions.includes(extension))) invalid();
  }
  return Object.freeze({
    enabled: policy.enabled,
    allowedMediaTypes: new Set(policy.allowedMediaTypes),
    allowedExtensions: new Set(policy.allowedExtensions),
    categoryExtensions: Object.freeze(Object.fromEntries(ATTACHMENT_CATEGORIES.map(category => [category, new Set(policy.categoryExtensions[category])]))),
    maxAttachmentBytes: policy.maxAttachmentBytes,
  });
}

function attachmentPolicyAllows(policy, attachment, category, maximumBytes) {
  if (!policy.enabled || !ATTACHMENT_CATEGORIES.includes(category)
    || !policy.allowedMediaTypes.has(attachment.mimeType)
    || !Number.isSafeInteger(attachment.size) || attachment.size < 0
    || attachment.size > Math.min(policy.maxAttachmentBytes, maximumBytes)
    || typeof attachment.filename !== 'string' || !attachment.filename.trim()) return false;
  const dot = attachment.filename.lastIndexOf('.');
  const extension = dot > 0 ? attachment.filename.slice(dot).toLowerCase() : '';
  return policy.allowedExtensions.has(extension)
    && policy.categoryExtensions[category].has(extension)
    && MIME_EXTENSIONS[attachment.mimeType]?.includes(extension) === true;
}

function decodeData(data, expectedSize, maximumSize) {
  if (typeof data !== 'string' || data.length === 0 || data.length > Math.ceil(maximumSize * 4 / 3) + 8
    || !/^[A-Za-z0-9_-]+={0,2}$/.test(data)) throw new GmailReadOnlyProviderError();
  const bytes = Buffer.from(data, 'base64url');
  if (bytes.toString('base64url') !== data.replace(/=+$/, '') || bytes.length !== expectedSize || bytes.length > maximumSize) {
    bytes.fill(0);
    throw new GmailReadOnlyProviderError();
  }
  return bytes;
}

/**
 * Gmail read-only client. It has no default fetch or credential source and exposes
 * only GET operations. A caller must explicitly provide an access-token provider,
 * transport, and the tenant's approved attachment MIME allowlist.
 */
export function createGmailReadOnlyProvider({
  accessTokenProvider,
  fetchImpl,
  attachmentPolicy = DISABLED_ATTACHMENT_POLICY,
  timeoutMs = 10_000,
  maxResponseBytes = 16 * 1024 * 1024,
  maxAttachmentBytes = MAX_ATTACHMENT_BYTES,
} = {}) {
  if (typeof accessTokenProvider?.getAccessToken !== 'function' || typeof fetchImpl !== 'function'
    || !Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1024 || maxResponseBytes > 32 * 1024 * 1024
    || !Number.isSafeInteger(maxAttachmentBytes) || maxAttachmentBytes < 1 || maxAttachmentBytes > MAX_ATTACHMENT_BYTES
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) invalid();

  const normalizedAttachmentPolicy = normalizeAttachmentPolicy(attachmentPolicy);

  async function getJson(path, { signal, maxBytes = maxResponseBytes } = {}) {
    const bounded = boundedSignal(signal, timeoutMs);
    try {
      const accessToken = await accessTokenProvider.getAccessToken({ requiredScope: GMAIL_READONLY_SCOPE, signal: bounded.signal });
      if (!validAccessToken(accessToken) || bounded.signal.aborted) throw new GmailReadOnlyProviderError('provider_rejected');
      let response;
      try {
        response = await fetchImpl(`${GMAIL_READONLY_API_ROOT}${path}`, {
          method: 'GET',
          redirect: 'error',
          signal: bounded.signal,
          headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
        });
      } catch {
        throw new GmailReadOnlyProviderError();
      }
      if (!response?.ok) throw new GmailReadOnlyProviderError(providerCode(response?.status));
      return await readJsonBounded(response, maxBytes);
    } catch (error) {
      if (error instanceof GmailReadOnlyProviderError) throw error;
      throw new GmailReadOnlyProviderError();
    } finally {
      bounded.dispose();
    }
  }

  return Object.freeze({
    requiredOAuthScopes: Object.freeze([GMAIL_READONLY_SCOPE]),
    async listMessages({ query = '', pageToken, maxResults = 50, labelIds = ['INBOX'], signal } = {}) {
      if (typeof query !== 'string' || query.length > 500 || !Number.isInteger(maxResults) || maxResults < 1 || maxResults > 100
        || (pageToken !== undefined && (typeof pageToken !== 'string' || !pageToken.length || pageToken.length > 2048))
        || !Array.isArray(labelIds) || labelIds.length > 20
        || labelIds.some((label) => typeof label !== 'string' || !/^[A-Z0-9_-]{1,128}$/.test(label))) invalid();
      const params = new URLSearchParams({ maxResults: String(maxResults) });
      if (query) params.set('q', query);
      if (pageToken) params.set('pageToken', pageToken);
      for (const label of labelIds) params.append('labelIds', label);
      const result = await getJson(`/messages?${params}`, { signal });
      if (result.messages !== undefined && !Array.isArray(result.messages)) throw new GmailReadOnlyProviderError();
      const messages = (result.messages ?? []).map((item) => {
        if (!item || !opaqueId.test(item.id ?? '') || (item.threadId !== undefined && !opaqueId.test(item.threadId ?? ''))) {
          throw new GmailReadOnlyProviderError();
        }
        return Object.freeze({ id: item.id, ...(item.threadId ? { threadId: item.threadId } : {}) });
      });
      if (result.nextPageToken !== undefined && (typeof result.nextPageToken !== 'string' || result.nextPageToken.length > 2048)) {
        throw new GmailReadOnlyProviderError();
      }
      return Object.freeze({ messages: Object.freeze(messages), nextPageToken: result.nextPageToken ?? null });
    },
    async getMessage({ messageId, signal } = {}) {
      if (!opaqueId.test(messageId ?? '')) invalid();
      const message = await getJson(`/messages/${encodeURIComponent(messageId)}?format=full`, { signal });
      if (message.id !== messageId || !message.payload || typeof message.payload !== 'object') throw new GmailReadOnlyProviderError();
      return Object.freeze({ message: withoutInlineAttachmentBytes(message), attachments: attachmentParts(message) });
    },
    async downloadAttachment({ messageId, attachment, category, signal } = {}) {
      if (!opaqueId.test(messageId ?? '') || !attachment || typeof attachment !== 'object'
        || !opaqueId.test(attachment.attachmentId ?? '')
        || !attachmentPolicyAllows(normalizedAttachmentPolicy, attachment, category, maxAttachmentBytes)) invalid();
      const encodedLimit = Math.ceil(maxAttachmentBytes * 4 / 3) + 8;
      const body = await getJson(`/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachment.attachmentId)}`, {
        signal,
        maxBytes: Math.min(maxResponseBytes, encodedLimit + 1024),
      });
      if (!Number.isSafeInteger(body.size) || body.size !== attachment.size) throw new GmailReadOnlyProviderError();
      return decodeData(body.data, attachment.size, maxAttachmentBytes);
    },
  });
}

