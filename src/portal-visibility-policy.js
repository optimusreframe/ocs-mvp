export function resolveDemoPortalVisibilityPolicy(apiPolicy, fallbackPolicy) {
  if (apiPolicy && typeof apiPolicy === 'object' && !Array.isArray(apiPolicy)) return apiPolicy;
  return fallbackPolicy;
}

export function cacheDemoPortalVisibilityPolicy(apiPolicy, currentPreferences, defaultPreferences) {
  const current = currentPreferences && typeof currentPreferences === 'object' && !Array.isArray(currentPreferences)
    ? currentPreferences
    : {};
  if (!apiPolicy || typeof apiPolicy !== 'object' || Array.isArray(apiPolicy)) return { ...defaultPreferences, ...current };
  return { ...defaultPreferences, ...current, ...apiPolicy };
}
