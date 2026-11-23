function normalized(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function containsPhrase(text, phrase) {
  const normalizedText = ` ${normalized(text)} `;
  const normalizedPhrase = normalized(phrase);
  return Boolean(normalizedPhrase) && normalizedText.includes(` ${normalizedPhrase} `);
}

function policyholderName(value) {
  return String(value ?? '').split(/\s+\+\s+/)[0].trim();
}

function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}

function containsExactEmail(text, value) {
  const email = normalizeEmail(value);
  if (!email) return false;
  const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![a-z0-9._%+-])${escaped}(?![a-z0-9_.-])`, 'i').test(String(text ?? ''));
}

function normalizeUsPhone(value) {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  return digits.length === 10 ? digits : '';
}

function containsExactUsPhone(text, value) {
  const expected = normalizeUsPhone(value);
  if (!expected) return false;
  const pattern = /(?<!\d)(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g;
  return [...String(text ?? '').matchAll(pattern)].some(([match]) => normalizeUsPhone(match) === expected);
}

/**
 * Explainable, local-only matching for synthetic inbox fixtures. A suggestion
 * never links a claim; a human must confirm the association separately.
 */
export function suggestEmailClaimMatches({ messageText = '', claims = [], ambiguousHint = false } = {}) {
  if (!Array.isArray(claims)) return { status: 'unmatched', candidates: [], requiresHumanReview: true, autoLinked: false };

  const ranked = claims.flatMap((claim) => {
    if (!claim || typeof claim !== 'object' || typeof claim.claimId !== 'string' || !claim.claimId) return [];
    const evidence = [];
    const claimReference = String(claim.claimReference ?? '').trim();
    const policyNumber = String(claim.policyNumber ?? '').trim();
    const clientName = policyholderName(claim.clientName);
    const address = String(claim.address ?? '').trim();
    if (claimReference && containsPhrase(messageText, claimReference)) evidence.push('carrier_claim_reference');
    if (policyNumber && containsPhrase(messageText, policyNumber)) evidence.push('policy_number');
    if (containsExactEmail(messageText, claim.clientEmail)) evidence.push('policyholder_email');
    if (containsExactUsPhone(messageText, claim.clientPhone)) evidence.push('policyholder_phone');
    if (clientName && containsPhrase(messageText, clientName)) evidence.push('policyholder_name');
    if (address && containsPhrase(messageText, address)) evidence.push('property_address');
    if (!evidence.length) return [];
    const priority = { carrier_claim_reference: 100, policy_number: 95, policyholder_email: 90, policyholder_phone: 85, policyholder_name: 80, property_address: 60 };
    evidence.sort((left, right) => priority[right] - priority[left]);
    const score = priority[evidence[0]];
    return [{ claimId: claim.claimId, claimLabel: String(claim.claimLabel ?? claim.claimId), score, evidence }];
  }).sort((a, b) => b.score - a.score || a.claimLabel.localeCompare(b.claimLabel));

  if (ambiguousHint) return { status: 'ambiguous', candidates: ranked, requiresHumanReview: true, autoLinked: false };
  if (!ranked.length) return { status: 'unmatched', candidates: [], requiresHumanReview: true, autoLinked: false };
  const bestScore = ranked[0].score;
  const best = ranked.filter((candidate) => candidate.score === bestScore);
  return {
    status: best.length === 1 ? 'suggested' : 'ambiguous',
    candidates: best,
    requiresHumanReview: true,
    autoLinked: false,
  };
}


