import { createHash, timingSafeEqual } from 'node:crypto';

const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;

function keyCommitment(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new TypeError('Contact key ring contains an invalid key.');
  return createHash('sha256').update(key).digest();
}

function validateKeyRing(keyRing) {
  if (!keyRing || !(keyRing.keys instanceof Map) || typeof keyRing.activeKeyId !== 'string' || !keyRing.keys.has(keyRing.activeKeyId)) {
    throw new TypeError('Contact key usage inspection requires an explicit parsed key ring.');
  }
  for (const [keyId,key] of keyRing.keys) {
    if (!KEY_ID.test(keyId) || !Buffer.isBuffer(key) || key.length !== 32) throw new TypeError('Contact key ring contains an invalid key.');
  }
}

function safeNonNegativeCount(value) {
  if (Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const exact = BigInt(value);
  if (exact > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(exact);
}

/** Aggregate only key references needed by live challenges or trusted proofs. */
export async function inspectContactChallengeKeyUsage({ database, keyRing } = {}) {
  if (!database || typeof database.query !== 'function') throw new TypeError('Contact key usage inspection requires a database query client.');
  validateKeyRing(keyRing);
  const result = await database.query(`SELECT key_id AS "keyId",sum(pending_challenges)::text AS "pendingChallenges",
      sum(verified_contacts)::text AS "verifiedContacts"
    FROM (
      SELECT fingerprint_key_id AS key_id,count(*) AS pending_challenges,0::bigint AS verified_contacts
      FROM client_contact_verification_challenges WHERE status='pending' AND fingerprint_key_id IS NOT NULL
      GROUP BY fingerprint_key_id
      UNION ALL
      SELECT email_verification_key_id AS key_id,0::bigint,count(*)
      FROM clients WHERE email_verification_status='verified' AND email_verification_key_id IS NOT NULL
      GROUP BY email_verification_key_id
      UNION ALL
      SELECT phone_verification_key_id AS key_id,0::bigint,count(*)
      FROM clients WHERE phone_verification_status='verified' AND phone_verification_key_id IS NOT NULL
      GROUP BY phone_verification_key_id
    ) references_by_key
    GROUP BY key_id ORDER BY key_id`);
  const registered = await database.query('SELECT key_id AS "keyId",key_commitment AS commitment FROM contact_challenge_key_registry ORDER BY key_id');
  const usageById = new Map();
  for (const { keyId, pendingChallenges, verifiedContacts } of result.rows ?? []) {
    const pendingCount = safeNonNegativeCount(pendingChallenges);
    const verifiedCount = safeNonNegativeCount(verifiedContacts);
    if (!KEY_ID.test(keyId ?? '') || pendingCount === null || verifiedCount === null) {
      throw new Error('Contact key usage query returned an invalid summary.');
    }
    usageById.set(keyId,{pendingChallenges:pendingCount,verifiedContacts:verifiedCount});
  }
  const registryById = new Map();
  for (const {keyId,commitment} of registered.rows ?? []) {
    if(!KEY_ID.test(keyId??'')||!Buffer.isBuffer(commitment)||commitment.length!==32||registryById.has(keyId))throw new Error('Contact key registry query returned an invalid summary.');
    registryById.set(keyId,commitment);
  }
  const allIds = new Set([...usageById.keys(),...registryById.keys(),...keyRing.keys.keys()]);
  const items = [...allIds].sort().map((keyId) => {
    const usage=usageById.get(keyId)??{pendingChallenges:0,verifiedContacts:0};
    const key=keyRing.keys.get(keyId);
    const commitment=registryById.get(keyId);
    const commitmentMatches=Boolean(key&&commitment&&timingSafeEqual(keyCommitment(key),commitment));
    return Object.freeze({
      keyId,
      pendingChallenges:usage.pendingChallenges,
      verifiedContacts:usage.verifiedContacts,
      configured:Boolean(key),
      registered:Boolean(commitment),
      commitmentMatches,
      retirementEligible:Boolean(commitment&&!key&&usage.pendingChallenges===0&&usage.verifiedContacts===0),
    });
  });
  const mismatch=items.some((item)=>item.configured&&item.registered&&!item.commitmentMatches);
  const missing=items.some((item)=>item.pendingChallenges+item.verifiedContacts>0&&(!item.configured||!item.registered||!item.commitmentMatches));
  const unregistered=items.some((item)=>item.configured&&!item.registered);
  return Object.freeze({
    activeKeyId: keyRing.activeKeyId,
    status:mismatch?'key_id_reused':missing?'missing_keys':unregistered?'unregistered_keys':'ready',
    items: Object.freeze(items),
  });
}
