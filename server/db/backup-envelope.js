import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { backupDecryptionKey, selectBackupEncryptionKey } from './backup-keyring.js';

const MAGIC = Buffer.from('OCSBKUP2', 'ascii');
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_ID_BYTES = 32;
const FIXED_HEADER_BYTES = MAGIC.length + 1 + NONCE_BYTES + TAG_BYTES;
const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024;

function validateKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new TypeError('Backup encryption requires a 256-bit key.');
}

function validateKeyId(keyId) {
  if (typeof keyId !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(keyId)) {
    throw new TypeError('Backup encryption requires a valid key identifier.');
  }
  return Buffer.from(keyId, 'ascii');
}

function validatePlaintext(plaintext) {
  if (!Buffer.isBuffer(plaintext) || plaintext.length === 0 || plaintext.length > MAX_ARTIFACT_BYTES) {
    throw new TypeError('Backup artifact size is outside the supported range.');
  }
}

/** AES-256-GCM envelope with an authenticated key identifier. Key custody is external to this format. */
export function encryptBackupArtifact(plaintext, { keyId, key }) {
  validatePlaintext(plaintext);
  validateKey(key);
  const keyIdBytes = validateKeyId(keyId);
  const nonce = randomBytes(NONCE_BYTES);
  const aad = Buffer.concat([MAGIC, Buffer.from([keyIdBytes.length]), keyIdBytes]);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([aad, nonce, cipher.getAuthTag(), ciphertext]);
}

/** Encrypt with the active version of an injected backup key ring. */
export function encryptBackupArtifactWithKeyRing(plaintext, keyRing) {
  return encryptBackupArtifact(plaintext, selectBackupEncryptionKey(keyRing));
}

export function decryptBackupArtifact(envelope, keyring, { expectedKeyId } = {}) {
  if (!(keyring instanceof Map) && !(keyring?.keys instanceof Map)) throw new TypeError('Backup decryption requires a keyring map.');
  const maxHeaderBytes = FIXED_HEADER_BYTES + KEY_ID_BYTES;
  if (!Buffer.isBuffer(envelope) || envelope.length <= FIXED_HEADER_BYTES + 1 || envelope.length > MAX_ARTIFACT_BYTES + maxHeaderBytes) {
    throw new TypeError('Backup artifact envelope is outside the supported range.');
  }
  if (!envelope.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Backup artifact format is not supported.');
  const keyIdLength = envelope[MAGIC.length];
  if (keyIdLength < 1 || keyIdLength > KEY_ID_BYTES) throw new Error('Backup artifact format is not supported.');
  const keyIdStart = MAGIC.length + 1;
  const nonceStart = keyIdStart + keyIdLength;
  const tagStart = nonceStart + NONCE_BYTES;
  const cipherStart = tagStart + TAG_BYTES;
  if (envelope.length <= cipherStart) throw new TypeError('Backup artifact envelope is outside the supported range.');
  const keyId = envelope.subarray(keyIdStart, nonceStart).toString('ascii');
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(keyId)) throw new Error('Backup artifact format is not supported.');
  if (expectedKeyId !== undefined
    && (typeof expectedKeyId !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(expectedKeyId) || keyId !== expectedKeyId)) {
    throw new Error('Backup artifact key identifier does not match its metadata.');
  }
  const key = keyring instanceof Map ? keyring.get(keyId) : backupDecryptionKey(keyring, keyId);
  if (!key) throw new Error('Backup encryption key is unavailable.');
  validateKey(key);
  const nonce = envelope.subarray(nonceStart, tagStart);
  const tag = envelope.subarray(tagStart, cipherStart);
  const ciphertext = envelope.subarray(cipherStart);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(envelope.subarray(0, nonceStart));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('Backup artifact authentication failed.');
  }
}
