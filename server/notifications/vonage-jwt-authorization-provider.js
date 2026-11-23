import { createPrivateKey, randomUUID, sign } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function invalid() {
  throw new TypeError('Vonage JWT credential provider configuration is invalid.');
}

/** Create short-lived application JWTs locally; no network transport is used. */
export function createVonageJwtAuthorizationProvider({ applicationId, privateKeyPem, now = () => Math.floor(Date.now() / 1000), newJti = randomUUID } = {}) {
  if (!UUID.test(applicationId ?? '') || typeof privateKeyPem !== 'string' || privateKeyPem.length < 128 || privateKeyPem.length > 16_384
    || typeof now !== 'function' || typeof newJti !== 'function') invalid();
  let privateKey;
  try {
    privateKey = createPrivateKey(privateKeyPem);
    if (privateKey.asymmetricKeyType !== 'rsa' || (privateKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) invalid();
  } catch { invalid(); }

  return Object.freeze({
    kind: 'vonage-application-jwt',
    getAuthorizationHeader() {
      if (!privateKey) invalid();
      const issuedAt = now();
      const jti = newJti();
      if (!Number.isSafeInteger(issuedAt) || issuedAt < 0 || !UUID.test(jti ?? '')) invalid();
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({
        application_id: applicationId,
        iat: issuedAt,
        exp: issuedAt + 60,
        jti,
      })).toString('base64url');
      const signingInput = `${header}.${payload}`;
      const signature = sign('RSA-SHA256', Buffer.from(signingInput), privateKey).toString('base64url');
      return `Bearer ${signingInput}.${signature}`;
    },
    clear() { privateKey = undefined; },
  });
}
