export function hasStoredDemoAgency(rawState) {
  if (rawState === null || rawState === undefined || rawState === '') return false;
  try {
    const saved = JSON.parse(rawState);
    return Boolean(saved && typeof saved === 'object' && !Array.isArray(saved) && saved.agency);
  } catch {
    // The app owns recovery from an unreadable or malformed state snapshot.
    return true;
  }
}
