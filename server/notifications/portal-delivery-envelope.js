import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { normalizePortalContact } from './portal-contact-fingerprint.js';

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_PLAINTEXT_BYTES = 8 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

function validateContext({ agencyId, intentId, keyId, channel, kind }) {
  if (!UUID.test(agencyId ?? '') || !UUID.test(intentId ?? '') || !KEY_ID.test(keyId ?? '')
    || !['email', 'sms'].includes(channel) || !['portal_step_up', 'customer_welcome'].includes(kind)) {
    throw new TypeError('Portal delivery encryption context is invalid.');
  }
}

function validateKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new TypeError('Portal delivery encryption requires a 256-bit key.');
}

function aadFor({ agencyId, intentId, keyId, channel, kind }) {
  return Buffer.from(`OCS-PORTAL-DELIVERY\u0001\n${agencyId}\n${intentId}\n${channel}\n${kind}\n${keyId}`, 'utf8');
}

function validatePayload(payload) {
  if (!exactKeys(payload, ['destination', 'body'])
    || typeof payload.destination !== 'string' || payload.destination.length < 1 || payload.destination.length > 320
    || typeof payload.body !== 'string' || payload.body.length < 1 || payload.body.length > 4000) {
    throw new TypeError('Portal delivery payload is invalid.');
  }
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  if (!plaintext.length || plaintext.length > MAX_PLAINTEXT_BYTES) throw new TypeError('Portal delivery payload exceeds the supported size.');
  return plaintext;
}

/** Encrypt the address and rendered message together; bind ciphertext to one tenant and intent. */
export function encryptPortalDeliveryPayload(payload, { agencyId, intentId, keyId, key, channel, kind } = {}) {
  validateContext({ agencyId, intentId, keyId, channel, kind });
  validateKey(key);
  if (normalizePortalContact(channel, payload?.destination) !== payload.destination) throw new TypeError('Portal delivery destination must be canonical.');
  const plaintext = validatePayload(payload);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aadFor({ agencyId, intentId, keyId, channel, kind }));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Object.freeze({ keyId, nonce: Buffer.from(nonce), tag: cipher.getAuthTag(), ciphertext });
}

/** Decrypt only with an explicit keyring and the original tenant/intent context. */
export function decryptPortalDeliveryPayload(envelope, { agencyId, intentId, keyring, channel, kind, expectedKeyId } = {}) {
  if (!exactKeys(envelope, ['keyId', 'nonce', 'tag', 'ciphertext']) || !(keyring instanceof Map)) {
    throw new TypeError('Portal delivery envelope is invalid.');
  }
  if (expectedKeyId !== undefined
    && (typeof expectedKeyId !== 'string' || !KEY_ID.test(expectedKeyId) || envelope.keyId !== expectedKeyId)) {
    throw new TypeError('Portal delivery key identifier does not match its metadata.');
  }
  validateContext({ agencyId, intentId, keyId: envelope.keyId, channel, kind });
  if (!Buffer.isBuffer(envelope.nonce) || envelope.nonce.length !== NONCE_BYTES
    || !Buffer.isBuffer(envelope.tag) || envelope.tag.length !== TAG_BYTES
    || !Buffer.isBuffer(envelope.ciphertext) || envelope.ciphertext.length < 2 || envelope.ciphertext.length > MAX_PLAINTEXT_BYTES) {
    throw new TypeError('Portal delivery envelope is invalid.');
  }
  const key = keyring.get(envelope.keyId);
  if (!key) throw new Error('Portal delivery encryption key is unavailable.');
  validateKey(key);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, envelope.nonce);
    decipher.setAAD(aadFor({ agencyId, intentId, keyId: envelope.keyId, channel, kind }));
    decipher.setAuthTag(envelope.tag);
    const plaintext = Buffer.concat([decipher.update(envelope.ciphertext), decipher.final()]);
    if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new Error('invalid payload size');
    const payload = JSON.parse(plaintext.toString('utf8'));
    validatePayload(payload);
    if (normalizePortalContact(channel, payload.destination) !== payload.destination) throw new Error('noncanonical destination');
    return Object.freeze(payload);
  } catch {
    throw new Error('Portal delivery envelope authentication failed.');
  }
}
