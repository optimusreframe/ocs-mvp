export function describeEmailClaimMatchSuggestion(suggestion, language = 'es') {
  const english = language === 'en';
  const count = Array.isArray(suggestion?.candidates) ? suggestion.candidates.length : 0;
  if (suggestion?.status === 'ambiguous') {
    const copy = english
      ? ['Several claims share evidence; choose manually.', 'Fixture flagged a possible match; confirm manually.', 'Fixture flagged a possible match, but no exact evidence; classify manually.']
      : ['Varios claims comparten evidencia; elige manualmente.', 'El fixture marcó una posible coincidencia; confírmala.', 'El fixture marca una posible coincidencia, sin evidencia exacta; clasifica manualmente.'];
    return copy[count > 1 ? 0 : count === 1 ? 1 : 2];
  }
  if (suggestion?.status === 'unmatched') return english
    ? 'No exact claim evidence; classify manually.'
    : 'Sin evidencia exacta del claim; clasifica manualmente.';
  const evidence = suggestion?.candidates?.[0]?.evidence?.[0];
  const labels = english
    ? { carrier_claim_reference: 'Exact carrier ref.', policy_number: 'Exact policy number', policyholder_email: 'Exact policyholder email', policyholder_phone: 'Exact policyholder phone', policyholder_name: 'Exact name', property_address: 'Exact address' }
    : { carrier_claim_reference: 'Ref. exacta del carrier', policy_number: 'Número de póliza exacto', policyholder_email: 'Email exacto del titular', policyholder_phone: 'Teléfono exacto del titular', policyholder_name: 'Nombre exacto', property_address: 'Dirección exacta' };
  return labels[evidence] || (english ? 'Confirm manually.' : 'Confirma manualmente.');
}
