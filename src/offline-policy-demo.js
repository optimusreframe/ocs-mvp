export const OFFLINE_DEMO_POLICY_DEFAULTS = Object.freeze({
  assignedClaims: true,
  selectedClaims: false,
  notesTasks: true,
  documentsPhotos: false,
  automaticDownload: true,
  financialChecks: false,
});

const editablePolicyKeys = Object.freeze(Object.keys(OFFLINE_DEMO_POLICY_DEFAULTS).filter((key) => key !== 'financialChecks'));

export function normalizeOfflineDemoPolicy(value) {
  const preferences = value?.preferences && typeof value.preferences === 'object' && !Array.isArray(value.preferences)
    ? value.preferences
    : value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {};
  return Object.fromEntries([
    ...editablePolicyKeys.map((key) => [key, typeof preferences[key] === 'boolean' ? preferences[key] : OFFLINE_DEMO_POLICY_DEFAULTS[key]]),
    ['financialChecks', false],
  ]);
}

export function updateOfflineDemoPolicyPreference(current, key, enabled) {
  if (!editablePolicyKeys.includes(key) || typeof enabled !== 'boolean') {
    throw new TypeError('Select an editable local demo preference.');
  }
  return { ...normalizeOfflineDemoPolicy(current), [key]: enabled, financialChecks: false };
}

