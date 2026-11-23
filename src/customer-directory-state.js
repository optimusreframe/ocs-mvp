export function upsertCustomerDirectoryRecord(items, client) {
  if (!client || typeof client.id !== 'string' || !client.id) return Array.isArray(items) ? items : [];
  const current = Array.isArray(items) ? items : [];
  const index = current.findIndex((item) => item.id === client.id);
  if (index === -1) return [client, ...current];
  return current.map((item, itemIndex) => itemIndex === index ? { ...item, ...client } : item);
}

export function removeCustomerDirectoryRecord(items, clientId) {
  if (!Array.isArray(items) || typeof clientId !== 'string' || !clientId) return Array.isArray(items) ? items : [];
  return items.filter((item) => item.id !== clientId);
}

export function customerClaimCreateContextIsCurrent(expected, current) {
  if (!expected || !current) return false;
  return Number.isSafeInteger(expected.sequence)
    && expected.sequence === current.sequence
    && typeof expected.actor === 'string'
    && expected.actor.length > 0
    && expected.actor === current.actor
    && expected.role === current.role
    && typeof expected.agencyContext === 'string'
    && expected.agencyContext.length > 0
    && expected.agencyContext === current.agencyContext
    && typeof expected.clientId === 'string'
    && expected.clientId.length > 0
    && expected.clientId === current.clientId
    && Number.isSafeInteger(expected.requestContextVersion)
    && expected.requestContextVersion === current.requestContextVersion
    && expected.screen === 'customer'
    && current.screen === 'customer';
}

export function customerDirectoryOptionLabels(items) {
  const records = Array.isArray(items) ? items : [];
  const nameCounts = new Map();
  for (const item of records) {
    const name = typeof item?.displayName === 'string' ? item.displayName.trim() : '';
    const key = name.toLocaleLowerCase();
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }
  const duplicatePrefixes = new Map();
  for (const item of records) {
    const name = typeof item?.displayName === 'string' ? item.displayName.trim() : '';
    if ((nameCounts.get(name.toLocaleLowerCase()) ?? 0) < 2 || typeof item?.id !== 'string') continue;
    const key = `${name.toLocaleLowerCase()}\0${item.id.slice(0, 8)}`;
    duplicatePrefixes.set(key, (duplicatePrefixes.get(key) ?? 0) + 1);
  }
  return records.map((item) => {
    const name = typeof item?.displayName === 'string' ? item.displayName.trim() : '';
    const status = typeof item?.status === 'string' ? item.status : 'unknown';
    if ((nameCounts.get(name.toLocaleLowerCase()) ?? 0) < 2 || typeof item?.id !== 'string') {
      return `${name} · ${status} · DEMO`;
    }
    const prefixKey = `${name.toLocaleLowerCase()}\0${item.id.slice(0, 8)}`;
    const shortId = (duplicatePrefixes.get(prefixKey) ?? 0) > 1 ? item.id : item.id.slice(0, 8);
    return `${name} · ${shortId} · ${status} · DEMO`;
  });
}
