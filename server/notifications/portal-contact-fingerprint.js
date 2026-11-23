import { createHmac } from 'node:crypto';

const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const E164 = /^\+[1-9][0-9]{7,14}$/;

export function normalizePortalContact(channel, value) {
  if (typeof value !== 'string' || value.length > 320 || /[\u0000-\u001f\u007f]/.test(value)) throw new TypeError('Portal contact is invalid.');
  if (channel === 'email') {
    const normalized = value.trim().toLowerCase();
    if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new TypeError('Portal email contact is invalid.');
    return normalized;
  }
  if (channel === 'sms' && E164.test(value)) return value;
  throw new TypeError('Portal contact channel or value is invalid.');
}

/** Keyed fingerprint prevents dictionary recovery of low-entropy email/phone destinations. */
export function fingerprintPortalContact(channel, value, { keyId, key } = {}) {
  if (!['email', 'sms'].includes(channel) || !KEY_ID.test(keyId ?? '') || !Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError('Portal contact fingerprint key configuration is invalid.');
  }
  const normalized = normalizePortalContact(channel, value);
  const fingerprint = createHmac('sha256', key)
    .update(`OCS-PORTAL-CONTACT\u0001\n${channel}\n${normalized}`, 'utf8')
    .digest('hex');
  return Object.freeze({ keyId, fingerprint });
}
