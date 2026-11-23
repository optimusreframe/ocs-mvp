const MAX_SCOPES = 500;

function cleanPart(value) {
  return typeof value === 'string' && value.trim() && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value)
    ? value.trim()
    : '';
}

export function portalLanguageScope({ agencyId, claimId } = {}) {
  const agency = cleanPart(agencyId);
  const claim = cleanPart(claimId);
  return agency && claim ? `${encodeURIComponent(agency)}::${encodeURIComponent(claim)}` : '';
}

export function readPortalLanguage(state, scope, fallback = 'en') {
  const language = scope && state?.portalLanguagesByScope?.[scope];
  if (language === 'en' || language === 'es') return language;
  return fallback === 'es' ? 'es' : 'en';
}

export function writePortalLanguage(state, scope, language) {
  if (!state || !scope || !['en', 'es'].includes(language)) return false;
  const current = state.portalLanguagesByScope;
  const entries = current && typeof current === 'object' && !Array.isArray(current) ? Object.entries(current) : [];
  state.portalLanguagesByScope = Object.fromEntries([...entries.filter(([key]) => key !== scope), [scope, language]].slice(-MAX_SCOPES));
  return true;
}

export function portalLanguageRequestIsCurrent(capturedScope, currentScope, capturedLanguage, currentLanguage) {
  return Boolean(capturedScope && capturedScope === currentScope && capturedLanguage === currentLanguage);
}
