export function customerTabKeyboardTarget(enabledTabIds, currentTabId, key) {
  if (!Array.isArray(enabledTabIds) || !enabledTabIds.length) return null;
  const tabs = enabledTabIds.filter((id) => typeof id === 'string' && id.length > 0);
  if (!tabs.length) return null;
  const current = tabs.indexOf(currentTabId);
  if (key === 'Home') return tabs[0];
  if (key === 'End') return tabs.at(-1);
  const direction = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
  if (!direction) return null;
  return tabs[(Math.max(0, current) + direction + tabs.length) % tabs.length];
}

export function customerTabClientAvailable(tab, clientAvailability, { claimId, clientId, claims } = {}) {
  if (clientAvailability === 'available') return true;
  if (tab !== 'claims' || !claimId || !clientId || !Array.isArray(claims)) return false;
  return claims.some((claim) => claim?.id === claimId && claim?.clientId === clientId);
}

export function resolveCustomerTabSelection(tabs, selectedTab, canAccess) {
  if (!Array.isArray(tabs) || typeof canAccess !== 'function') return '';
  const accessible = tabs
    .filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' && canAccess(entry[0]))
    .map(([id]) => id);
  if (accessible.includes(selectedTab)) return selectedTab;
  return accessible[0] ?? '';
}
