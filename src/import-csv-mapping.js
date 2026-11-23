// Pure column suggestions shared by Staff preview and the existing local studio.
const CLAIM_WIZARD_HEADER_ALIASES = Object.freeze({
  sourceRecordId: ['source record id', 'record id', 'record_id', 'claim id', 'claim_id', 'external id', 'external_id'],
  sourceVersion: ['source version', 'source_version', 'record version', 'revision'],
  claimNumber: ['claim number', 'claim_number', 'claim no', 'claim #', 'claimnumber', 'claim reference'],
  customerName: ['customer name', 'customer_name', 'client name', 'policyholder', 'policy holder', 'insured name', 'insured_name'],
  lossDate: ['loss date', 'loss_date', 'date of loss', 'date_of_loss'],
  lossType: ['loss type', 'loss_type', 'type of loss', 'cause of loss'],
  propertyAddress: ['property address', 'property_address', 'loss address', 'address of loss', 'loss location'],
  propertyCity: ['property city', 'property_city', 'loss city'],
  propertyRegion: ['state', 'property state', 'property_region', 'loss state', 'region'],
  propertyPostalCode: ['zip', 'zip code', 'postal code', 'postal_code', 'property zip', 'property postal code'],
  mortgageLenderName: ['mortgage lender', 'mortgage_lender', 'lender name', 'mortgage company'],
  mortgageLoanStatus: ['mortgage status', 'mortgage loan status', 'loan status'],
  mortgageEscrowStatus: ['escrow status', 'mortgage escrow status'],
  mortgageLastVerifiedOn: ['mortgage last verified', 'mortgage verified date', 'mortgage_last_verified_on'],
});

function normalizeHeader(value) {
  return typeof value === 'string'
    ? value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('en-US').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
    : '';
}

/** Suggest only unique, known Claim Wizard column aliases; never chooses a generic `id` column. */
export function suggestClaimWizardCsvMapping(headers, currentMapping = {}) {
  if (!Array.isArray(headers) || headers.length > 50 || headers.some((header) => typeof header !== 'string' || !header || header.length > 100)
    || !currentMapping || typeof currentMapping !== 'object' || Array.isArray(currentMapping)) return {};
  const normalizedHeaders = headers.map((header) => normalizeHeader(header));
  const preserved = Object.fromEntries(Object.entries(currentMapping).filter(([, source]) => typeof source === 'string' && headers.includes(source)));
  const usedSources = new Set(Object.values(preserved));
  const candidates = [];
  for (const [target, aliases] of Object.entries(CLAIM_WIZARD_HEADER_ALIASES)) {
    if (Object.hasOwn(preserved, target)) continue;
    const normalizedAliases = new Set(aliases.map(normalizeHeader));
    const indexes = normalizedHeaders.flatMap((header, index) => normalizedAliases.has(header) ? [index] : []);
    if (indexes.length === 1) candidates.push([target, headers[indexes[0]]]);
  }
  const counts = new Map();
  for (const [, source] of candidates) counts.set(source, (counts.get(source) || 0) + 1);
  const suggestions = { ...preserved };
  for (const [target, source] of candidates) {
    if (!usedSources.has(source) && counts.get(source) === 1) {
      suggestions[target] = source;
      usedSources.add(source);
    }
  }
  return suggestions;
}

