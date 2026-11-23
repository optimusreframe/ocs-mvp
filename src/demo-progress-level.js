const MAX_LEVEL = 20;

export function demoProgressLevel(percent) {
  const value = Number(percent);
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAX_LEVEL, Math.round(value / 5)));
}
