const DEMO_PORTAL_IDENTITY = Object.freeze({
  claimNumber: 'OCS-26-01482',
  zipCode: '32801',
  email: 'client-a@example.invalid',
  phone: '+1 (555) 555-0136',
  emailVerificationStatus: 'verified',
  phoneVerificationStatus: 'verified',
  lastName: 'DEMO',
});
const DEMO_PORTAL_STEP_UP_TTL_MS = 5 * 60 * 1000;
const DEMO_PORTAL_STEP_UP_MAX_ATTEMPTS = 5;
const DEMO_PORTAL_STEP_UP_CODE_SPACE = 1_000_000;

const normalize = (value) => String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const digits = (value) => String(value || '').replace(/\D/g, '');
const normalizePhone = (value) => digits(value).replace(/^1(?=\d{10}$)/, '');

export function matchDemoPortalLogin({ method, claimNumber, zipCode, contact, lastName } = {}) {
  if (method === 'claim_zip') {
    return normalize(claimNumber).replace(/\s+/g, '') === normalize(DEMO_PORTAL_IDENTITY.claimNumber).toLowerCase() &&
      String(zipCode || '').trim() === DEMO_PORTAL_IDENTITY.zipCode
      ? { authenticated: true, claimId: DEMO_PORTAL_IDENTITY.claimNumber }
      : { authenticated: false };
  }

  const normalizedContact = normalize(contact);
  const emailMatches = normalizedContact === DEMO_PORTAL_IDENTITY.email;
  const phoneMatches = normalizePhone(contact) === normalizePhone(DEMO_PORTAL_IDENTITY.phone);
  const validContact = normalizedContact.includes('@') ? emailMatches : phoneMatches;
  return method === 'contact_zip_last_name' && validContact &&
    String(zipCode || '').trim() === DEMO_PORTAL_IDENTITY.zipCode &&
    normalize(lastName) === normalize(DEMO_PORTAL_IDENTITY.lastName)
    ? { authenticated: true, claimId: DEMO_PORTAL_IDENTITY.claimNumber }
    : { authenticated: false };
}

export function demoPortalCredentials() {
  return { ...DEMO_PORTAL_IDENTITY };
}

export function demoPortalVerifiedDeliveryChannels(identity = DEMO_PORTAL_IDENTITY) {
  const channels = [];
  if (identity.emailVerificationStatus === 'verified' && /^[^@\s]+@[^@\s]+$/.test(identity.email || '')) {
    const [local, domain] = identity.email.split('@');
    channels.push(Object.freeze({ channel: 'email', maskedAddress: `${local.slice(0, 1)}${'•'.repeat(Math.min(Math.max(local.length - 1, 2), 6))}@${domain}` }));
  }
  if (identity.phoneVerificationStatus === 'verified' && normalizePhone(identity.phone).length >= 10) {
    channels.push(Object.freeze({ channel: 'sms', maskedAddress: `••• ••• ${normalizePhone(identity.phone).slice(-4)}` }));
  }
  return Object.freeze(channels);
}

function createDemoStepUpCode(cryptoApi) {
  if (typeof cryptoApi?.getRandomValues !== 'function') return null;
  const range = 0x1_0000_0000;
  const limit = range - range % DEMO_PORTAL_STEP_UP_CODE_SPACE;
  const word = new Uint32Array(1);
  let value;
  do {
    cryptoApi.getRandomValues(word);
    value = word[0];
  } while (value >= limit);
  return String(value % DEMO_PORTAL_STEP_UP_CODE_SPACE).padStart(6, '0');
}

export function createDemoPortalStepUpChallenge({ claimId, deliveryChannel, now = Date.now(), cryptoApi = globalThis.crypto } = {}) {
  if (claimId !== DEMO_PORTAL_IDENTITY.claimNumber || !demoPortalVerifiedDeliveryChannels().some(item => item.channel === deliveryChannel) || !Number.isFinite(now)) return null;
  const demoCode = createDemoStepUpCode(cryptoApi);
  if (!demoCode) return null;
  return Object.freeze({ claimId, deliveryChannel, demoCode, createdAt: now, expiresAt: now + DEMO_PORTAL_STEP_UP_TTL_MS, attempts: 0, consumed: false });
}

export function verifyDemoPortalStepUp({ challenge, code, now = Date.now() } = {}) {
  if (!challenge || challenge.claimId !== DEMO_PORTAL_IDENTITY.claimNumber || !/^\d{6}$/.test(challenge.demoCode || '') || !Number.isFinite(challenge.expiresAt) || !Number.isInteger(challenge.attempts) || !Number.isFinite(now)) {
    return { status: 'invalid', challenge: null };
  }
  if (challenge.consumed) return { status: 'consumed', challenge };
  if (now >= challenge.expiresAt) return { status: 'expired', challenge };
  if (challenge.attempts >= DEMO_PORTAL_STEP_UP_MAX_ATTEMPTS) return { status: 'locked', challenge };
  if (String(code || '').trim() !== challenge.demoCode) {
    const nextChallenge = Object.freeze({ ...challenge, attempts: challenge.attempts + 1 });
    return { status: nextChallenge.attempts >= DEMO_PORTAL_STEP_UP_MAX_ATTEMPTS ? 'locked' : 'attempt_failed', challenge: nextChallenge };
  }
  return { status: 'verified', claimId: challenge.claimId, challenge: Object.freeze({ ...challenge, consumed: true }) };
}
