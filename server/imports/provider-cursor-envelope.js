import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const MAGIC = Buffer.from('OCSPCUR1', 'ascii');
const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const SOURCES = new Set(['ClaimWizard', 'Airtable', 'Google Sheets']);
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_CURSOR_BYTES = 4096;
const MAX_ENVELOPE_BYTES = MAX_CURSOR_BYTES + MAGIC.length + 1 + 32 + NONCE_BYTES + TAG_BYTES;

function fail(message = 'Provider cursor envelope is invalid.') {
  throw new Error(message);
}

function validateScope({ agencyId, source } = {}) {
  if (typeof agencyId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(agencyId)
    || !SOURCES.has(source)) fail('Provider cursor scope is invalid.');
  return { agencyId: agencyId.toLowerCase(), source };
}

function validateKeyRing(keyRing) {
  if (!keyRing || !(keyRing.keys instanceof Map) || keyRing.keys.size < 1 || keyRing.keys.size > 8
    || typeof keyRing.activeKeyId !== 'string' || !KEY_ID.test(keyRing.activeKeyId)
    || !keyRing.keys.has(keyRing.activeKeyId)) fail('Provider cursor encryption key ring is unavailable.');
  for (const [keyId, key] of keyRing.keys) {
    if (!KEY_ID.test(keyId) || !Buffer.isBuffer(key) || key.length !== KEY_BYTES) fail('Provider cursor encryption key ring is invalid.');
  }
  return keyRing;
}

function additionalData(keyId, agencyId, source) {
  const id = Buffer.from(keyId, 'ascii');
  const agency = Buffer.from(agencyId, 'ascii');
  const provider = Buffer.from(source, 'ascii');
  return Buffer.concat([MAGIC, Buffer.from([id.length]), id, Buffer.from([agency.length]), agency, Buffer.from([provider.length]), provider]);
}

/** Returns the authenticated-envelope key ID for persistence metadata checks. */
export function providerCursorEnvelopeKeyId(envelope) {
  if (!Buffer.isBuffer(envelope) || envelope.length < MAGIC.length + 1 + 1 + NONCE_BYTES + TAG_BYTES + 1
    || envelope.length > MAX_ENVELOPE_BYTES || !envelope.subarray(0, MAGIC.length).equals(MAGIC)) fail();
  const length = envelope[MAGIC.length];
  const start = MAGIC.length + 1;
  if (length < 1 || length > 32 || envelope.length <= start + length + NONCE_BYTES + TAG_BYTES) fail();
  const keyId = envelope.subarray(start, start + length).toString('ascii');
  if (!KEY_ID.test(keyId)) fail();
  return keyId;
}

/** Encrypts opaque provider state. Key custody and rotation policy remain external to this module. */
export function encryptProviderCursor(cursor, { agencyId, source, keyRing, randomBytesFn = randomBytes } = {}) {
  const scope = validateScope({ agencyId, source });
  const ring = validateKeyRing(keyRing);
  if (typeof cursor !== 'string' || Buffer.byteLength(cursor, 'utf8') < 1 || Buffer.byteLength(cursor, 'utf8') > MAX_CURSOR_BYTES
    || typeof randomBytesFn !== 'function') fail('Provider cursor is outside the supported range.');
  const keyId = ring.activeKeyId;
  const keyIdBytes = Buffer.from(keyId, 'ascii');
  const nonce = randomBytesFn(NONCE_BYTES);
  if (!Buffer.isBuffer(nonce) || nonce.length !== NONCE_BYTES) fail('Provider cursor encryption randomness is unavailable.');
  const aad = additionalData(keyId, scope.agencyId, scope.source);
  const cipher = createCipheriv('aes-256-gcm', ring.keys.get(keyId), nonce);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(cursor, 'utf8'), cipher.final()]);
  return Buffer.concat([MAGIC, Buffer.from([keyIdBytes.length]), keyIdBytes, nonce, cipher.getAuthTag(), ciphertext]);
}

/** Decrypts only when the caller supplies the same tenant and provider scope. */
export function decryptProviderCursor(envelope, { agencyId, source, keyRing } = {}) {
  const scope = validateScope({ agencyId, source });
  const ring = validateKeyRing(keyRing);
  if (!Buffer.isBuffer(envelope) || envelope.length <= MAGIC.length + 1 + NONCE_BYTES + TAG_BYTES
    || envelope.length > MAX_ENVELOPE_BYTES || !envelope.subarray(0, MAGIC.length).equals(MAGIC)) fail();
  const keyIdLength = envelope[MAGIC.length];
  const keyStart = MAGIC.length + 1;
  const nonceStart = keyStart + keyIdLength;
  const tagStart = nonceStart + NONCE_BYTES;
  const ciphertextStart = tagStart + TAG_BYTES;
  if (keyIdLength < 1 || keyIdLength > 32 || envelope.length <= ciphertextStart) fail();
  const keyId = providerCursorEnvelopeKeyId(envelope);
  if (!KEY_ID.test(keyId)) fail();
  const key = ring.keys.get(keyId);
  if (!key) fail('Provider cursor decryption key is unavailable.');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, envelope.subarray(nonceStart, tagStart));
    decipher.setAAD(additionalData(keyId, scope.agencyId, scope.source));
    decipher.setAuthTag(envelope.subarray(tagStart, ciphertextStart));
    const plaintext = Buffer.concat([decipher.update(envelope.subarray(ciphertextStart)), decipher.final()]);
    if (!plaintext.length || plaintext.length > MAX_CURSOR_BYTES) fail();
    return plaintext.toString('utf8');
  } catch {
    fail('Provider cursor authentication failed.');
  }
}
