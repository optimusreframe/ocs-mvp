import { OidcTokenError } from './oidc-id-token.js';

const MAX_RESPONSE_BYTES = 32 * 1024;
const MAX_ID_TOKEN_BYTES = 16 * 1024;

const fail = (code) => { throw new OidcTokenError(code); };

function requireHttps(value) {
  let url;
  try { url = new URL(value); } catch { fail('invalid_configuration'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) fail('invalid_configuration');
  return url.href;
}

async function readJsonResponse(response) {
  if (!response?.ok) fail('code_exchange_failed');
  const declaredLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) fail('invalid_token_response');
  const reader = response.body?.getReader?.();
  if (!reader) fail('invalid_token_response');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      size += chunk.length;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        fail('invalid_token_response');
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))); }
  catch { fail('invalid_token_response'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('invalid_token_response');
  if (typeof body.id_token !== 'string' || !body.id_token || Buffer.byteLength(body.id_token, 'utf8') > MAX_ID_TOKEN_BYTES) fail('missing_id_token');
  return body.id_token;
}

/** Exchanges a code only with the explicitly configured HTTPS token endpoint. */
export async function exchangeOidcAuthorizationCode({
  tokenEndpoint,
  clientId,
  redirectUri,
  code,
  codeVerifier,
  fetchImpl = globalThis.fetch,
  requestTimeoutMs = 8000,
} = {}) {
  const endpoint = requireHttps(tokenEndpoint);
  requireHttps(redirectUri);
  if (typeof clientId !== 'string' || !clientId || clientId.length > 512) fail('invalid_configuration');
  if (typeof code !== 'string' || !/^[\x21-\x7E]{1,2048}$/.test(code)) fail('invalid_authorization_code');
  if (typeof codeVerifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) fail('invalid_code_verifier');
  if (typeof fetchImpl !== 'function' || !Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 100 || requestTimeoutMs > 15000) fail('invalid_configuration');
  const form = new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, redirect_uri: redirectUri, code, code_verifier: codeVerifier });
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
  } catch {
    fail('code_exchange_failed');
  }
  try {
    return await readJsonResponse(response);
  } catch (error) {
    if (error instanceof OidcTokenError) throw error;
    fail('invalid_token_response');
  }
}
