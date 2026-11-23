const STORAGE_KEY = 'ocs.communication-match-demo.v1';
const MAX_ENTRIES = 500;

function validMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([key, claimId]) => typeof key === 'string' && key.length > 0 && key.length <= 240
      && typeof claimId === 'string' && claimId.length > 0 && claimId.length <= 240)
    .slice(-MAX_ENTRIES));
}

function readStore(storage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return { version: 1, agencies: {} };
    const parsed = JSON.parse(raw);
    if (parsed?.version !== 1 || !parsed.agencies || typeof parsed.agencies !== 'object' || Array.isArray(parsed.agencies)) return { version: 1, agencies: {} };
    const agencies = {};
    for (const [agencyId, value] of Object.entries(parsed.agencies).slice(-100)) {
      if (!agencyId || agencyId.length > 240 || !value || typeof value !== 'object' || Array.isArray(value)) continue;
      agencies[agencyId] = { email: validMap(value.email), phone: validMap(value.phone) };
    }
    return { version: 1, agencies };
  } catch {
    return { version: 1, agencies: {} };
  }
}

export function getCommunicationDemoMatch(storage, agencyId, surface, sourceId) {
  if (!storage || !agencyId || !['email', 'phone'].includes(surface) || !sourceId) return '';
  return readStore(storage).agencies[agencyId]?.[surface]?.[sourceId] || '';
}

export function setCommunicationDemoMatch(storage, agencyId, surface, sourceId, claimId) {
  if (!storage || !agencyId || !['email', 'phone'].includes(surface) || !sourceId || sourceId.length > 240) return false;
  const store = readStore(storage);
  const agency = store.agencies[agencyId] ||= { email: {}, phone: {} };
  if (claimId) agency[surface][sourceId] = String(claimId).slice(0, 240);
  else delete agency[surface][sourceId];
  try { storage.setItem(STORAGE_KEY, JSON.stringify(store)); return true; } catch { return false; }
}

export function clearCommunicationDemoMatches(storage) {
  try { storage?.removeItem(STORAGE_KEY); return true; } catch { return false; }
}

export const COMMUNICATION_MATCH_DEMO_STORAGE_KEY = STORAGE_KEY;
