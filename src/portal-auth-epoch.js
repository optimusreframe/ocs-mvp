export function createPortalAuthEpoch() {
  let current = 0;
  return Object.freeze({
    begin() {
      current += 1;
      return current;
    },
    invalidate() {
      current += 1;
      return current;
    },
    snapshot() {
      return current;
    },
    isCurrent(operation) {
      return Number.isSafeInteger(operation) && operation === current;
    },
  });
}
