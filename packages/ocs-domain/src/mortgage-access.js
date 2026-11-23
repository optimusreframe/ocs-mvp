const MORTGAGE_SENSITIVE_DOCUMENT_TYPES = new Set(['mortgage_statement', 'policy_source']);

export function mortgageVisibilityAllows(role, visibility) {
  return role === 'agency_admin' || visibility === 'visible';
}

export function canWriteMortgageSensitiveDocument(role, visibility, documentType) {
  return !MORTGAGE_SENSITIVE_DOCUMENT_TYPES.has(documentType) || mortgageVisibilityAllows(role, visibility);
}
