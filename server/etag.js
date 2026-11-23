const parseSafeVersion = (value) => {
  const version = Number(value);
  return Number.isSafeInteger(version) ? version : Number.NaN;
};

export function parseIfMatchVersion(value) {
  if (typeof value !== 'string') return Number.NaN;
  const match = /^"(0|[1-9]\d*)"$/.exec(value);
  return match ? parseSafeVersion(match[1]) : Number.NaN;
}

export function parseIfMatchPair(value) {
  if (typeof value !== 'string') return null;
  const match = /^"(0|[1-9]\d*)-(0|[1-9]\d*)"$/.exec(value);
  if (!match) return null;
  const first = parseSafeVersion(match[1]);
  const second = parseSafeVersion(match[2]);
  return Number.isSafeInteger(first) && Number.isSafeInteger(second)
    ? { contentVersion: first, visibilityRevision: second }
    : null;
}
