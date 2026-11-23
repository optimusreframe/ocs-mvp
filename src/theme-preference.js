export const THEME_MODES = Object.freeze(['system', 'light', 'dark']);

export function normalizeThemeMode(value) {
  return THEME_MODES.includes(value) ? value : 'system';
}

export function resolveTheme(mode, systemTheme = 'light') {
  const normalized = normalizeThemeMode(mode);
  return normalized === 'system' ? (systemTheme === 'dark' ? 'dark' : 'light') : normalized;
}

export function applyThemePreference({ document, window, mode = 'system', onSystemChange } = {}) {
  if (!document?.documentElement) return () => {};
  const normalized = normalizeThemeMode(mode);
  const media = window?.matchMedia?.('(prefers-color-scheme: dark)');
  const apply = () => {
    const theme = resolveTheme(normalized, media?.matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = theme;
    onSystemChange?.(theme, normalized);
  };
  apply();
  const listener = () => apply();
  if (normalized === 'system' && media) {
    if (media.addEventListener) media.addEventListener('change', listener);
    else media.addListener?.(listener);
  }
  return () => {
    if (media?.removeEventListener) media.removeEventListener('change', listener);
    else media?.removeListener?.(listener);
  };
}

export function nextThemeMode(mode) {
  const index = THEME_MODES.indexOf(normalizeThemeMode(mode));
  return THEME_MODES[(index + 1) % THEME_MODES.length];
}
