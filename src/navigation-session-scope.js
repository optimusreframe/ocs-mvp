const ROLES = Object.freeze(['Admin', 'Adjuster', 'Assistant', 'Accounting', 'Customer', 'Mitigation', 'Superadmin']);
const MAX_PART_LENGTH = 256;

function safePart(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_PART_LENGTH && !/[\u0000-\u001f\u007f]/.test(value)
    ? value.trim()
    : '';
}

export function navigationSessionScope({ agencyId, role } = {}) {
  const agency = safePart(agencyId);
  if (!agency || !ROLES.includes(role)) return '';
  return `${encodeURIComponent(agency)}::${role.toLowerCase()}`;
}

export function navigationSessionStorageKey(scope) {
  return scope ? `ocs-last-screen:${scope}` : 'ocs-last-screen:unscoped';
}

export function clearNavigationSessionRoute(storage, scope) {
  if (!storage || !scope) return false;
  try {
    storage.removeItem(navigationSessionStorageKey(scope));
    return true;
  } catch {
    return false;
  }
}

export function clearNavigationSessionRoutes(storage) {
  if (!storage) return false;
  try {
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const key = storage.key(index);
      if (key === 'ocs-last-screen' || key?.startsWith('ocs-last-screen:')) storage.removeItem(key);
    }
    return true;
  } catch {
    return false;
  }
}
