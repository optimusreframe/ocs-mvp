const uuidPath = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const claimReadPath = new RegExp(`^/v1/claims/${uuidPath}(?:/(?:summary|activity|documents(?:/${uuidPath}(?:/content)?)?))?$`, 'i');
const memberClaimReadPath = new RegExp(`^/v1/claims/${uuidPath}(?:/(?:summary|workflow|activity|documents(?:/${uuidPath}(?:/content)?)?))?$`, 'i');
const exportContentPath = new RegExp(`^/v1/exports/${uuidPath}/content$`, 'i');
const uuidValue = new RegExp(`^${uuidPath}$`, 'i');

const readMethods = new Set(['GET', 'HEAD']);
const associationLists = new Set(['/v1/email-matches', '/v1/phone-matches']);

export function isMembershiplessSupportReadRoute(method, pathname, claimId) {
  if (!readMethods.has(method) || typeof pathname !== 'string') return false;
  if (claimReadPath.test(pathname)) return true;
  return associationLists.has(pathname) && typeof claimId === 'string' && uuidValue.test(claimId);
}

export function isMemberSupportReadRoute(method, pathname, claimId) {
  if (!readMethods.has(method) || typeof pathname !== 'string') return false;
  if (pathname === '/v1/claims' || pathname === '/v1/dashboard/summary' || pathname === '/v1/exports') return true;
  if (memberClaimReadPath.test(pathname) || exportContentPath.test(pathname)) return true;
  return associationLists.has(pathname) && typeof claimId === 'string' && uuidValue.test(claimId);
}

export function isSingleClaimSupportExportRequest(method, pathname, claimId) {
  return method === 'POST' && pathname === '/v1/exports/claims' && typeof claimId === 'string' && uuidValue.test(claimId);
}
