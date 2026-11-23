const HEX_BRAND_COLOR = /^#[0-9a-f]{6}$/iu;
const SAFE_FALLBACK = '#007aff';

export function normalizeBrandColor(value, fallback = SAFE_FALLBACK) {
  if (typeof value === 'string' && HEX_BRAND_COLOR.test(value)) return value;
  if (typeof fallback === 'string' && HEX_BRAND_COLOR.test(fallback)) return fallback;
  return SAFE_FALLBACK;
}
