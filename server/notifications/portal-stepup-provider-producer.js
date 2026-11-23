import { encryptPortalDeliveryPayload } from './portal-delivery-envelope.js';
import { fingerprintPortalContact, normalizePortalContact } from './portal-contact-fingerprint.js';

const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DIGEST_BYTES = 32;

function requireUuid(value, label) {
  if (!UUID.test(value ?? '')) throw new TypeError(`Portal step-up ${label} is invalid.`);
}

/** Build a provider-mode outbox intent; this function never calls a transport. */
export async function enqueuePortalStepUpProviderDelivery({
  database, contactKeyRing, deliveryEncryptionKeyRing, agencyId, policyholderId, clientId,
  actorId, channel, destination, body, challengeHash, verificationHash, expiresAt,
  intentId, idempotencyDigest,
} = {}) {
  if (!database || typeof database.query !== 'function'
    || !contactKeyRing || !(contactKeyRing.keys instanceof Map)
    || !deliveryEncryptionKeyRing || !(deliveryEncryptionKeyRing.keys instanceof Map)
    || !KEY_ID.test(deliveryEncryptionKeyRing.activeKeyId ?? '')
    || !deliveryEncryptionKeyRing.keys.has(deliveryEncryptionKeyRing.activeKeyId)
    || !['email', 'sms'].includes(channel)) {
    throw new TypeError('Portal step-up producer dependencies are unavailable.');
  }
  for (const [value, label] of [[agencyId, 'agency ID'], [policyholderId, 'policyholder ID'], [clientId, 'client ID'],
    [actorId, 'actor ID'], [intentId, 'intent ID']]) requireUuid(value, label);
  for (const [value, label] of [[challengeHash, 'challenge hash'], [verificationHash, 'verification hash'],
    [idempotencyDigest, 'idempotency digest']]) {
    if (!Buffer.isBuffer(value) || value.length !== DIGEST_BYTES) throw new TypeError(`Portal step-up ${label} is invalid.`);
  }
  const expiry = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now() + 30_000
    || expiry.getTime() > Date.now() + 5 * 60_000) throw new TypeError('Portal step-up expiry is invalid.');
  const canonicalDestination = normalizePortalContact(channel, destination);
  if (typeof body !== 'string' || body.length < 1 || body.length > 4000) throw new TypeError('Portal step-up message is invalid.');

  const contactColumns = channel === 'email'
    ? ['email', 'email_verification_status', 'email_verified_fingerprint', 'email_verification_key_id']
    : ['phone', 'phone_verification_status', 'phone_verified_fingerprint', 'phone_verification_key_id'];
  const contact = (await database.query(`SELECT ${contactColumns.join(',')} FROM public.clients
    WHERE agency_id=$1 AND id=$2 AND status='active'`, [agencyId, clientId])).rows?.[0];
  if (!contact || contact[contactColumns[1]] !== 'verified'
    || !Buffer.isBuffer(contact[contactColumns[2]])
    || !KEY_ID.test(contact[contactColumns[3]] ?? '')) {
    throw new Error('Portal step-up contact is not currently verified.');
  }
  const fingerprintKey = contactKeyRing.keys.get(contact[contactColumns[3]]);
  if (!fingerprintKey) throw new Error('Portal contact verification key is unavailable.');
  const fingerprint = fingerprintPortalContact(channel, canonicalDestination, { keyId: contact[contactColumns[3]], key: fingerprintKey });
  if (fingerprint.fingerprint !== contact[contactColumns[2]].toString('hex')) {
    throw new Error('Portal step-up destination does not match the verified contact.');
  }

  const encryptionKeyId = deliveryEncryptionKeyRing.activeKeyId;
  const encryptionKey = deliveryEncryptionKeyRing.keys.get(encryptionKeyId);
  const envelope = encryptPortalDeliveryPayload({ destination: canonicalDestination, body }, {
    agencyId, intentId, keyId: encryptionKeyId, key: encryptionKey, channel, kind: 'portal_step_up',
  });
  try {
    const result = await database.query(`SELECT public.app_enqueue_policyholder_portal_stepup_provider(
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) AS accepted`, [
      challengeHash, verificationHash, agencyId, policyholderId, clientId, expiry, intentId, idempotencyDigest,
      actorId, channel, Buffer.from(fingerprint.fingerprint, 'hex'), fingerprint.keyId, encryptionKeyId,
      envelope.nonce, envelope.tag, envelope.ciphertext,
    ]);
    if (result.rows?.[0]?.accepted !== true) throw new Error('Portal step-up delivery intent was not accepted.');
    return Object.freeze({ intentId, channel, queued: true, externalServices: false });
  } finally {
    envelope.nonce.fill(0);
    envelope.tag.fill(0);
    envelope.ciphertext.fill(0);
  }
}
