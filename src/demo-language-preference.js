function normalizeDemoLanguage(language) {
  return String(language || '').toLowerCase().startsWith('es') ? 'es' : 'en';
}

export function preferredDemoLanguage(storage, deviceLanguage, key = 'ocs-full-demo-state-v1') {
  try {
    const stored = JSON.parse(storage?.getItem(key) || 'null');
    if (typeof stored?.uiLanguage === 'string' && /^(es|en)(?:-|$)/i.test(stored.uiLanguage)) {
      return normalizeDemoLanguage(stored.uiLanguage);
    }
  } catch {
    // Fall back to the device when local demo state cannot be read.
  }
  const candidates = Array.isArray(deviceLanguage) ? deviceLanguage : [deviceLanguage];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const normalized = candidate.toLowerCase();
    if (normalized.startsWith('es')) return 'es';
    if (normalized.startsWith('en')) return 'en';
  }
  return normalizeDemoLanguage(candidates.find((candidate) => typeof candidate === 'string'));
}
