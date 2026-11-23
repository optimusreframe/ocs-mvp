export function integrationInboxContextKey({ actor = '', mode = '', agencyId = '', membershipId = '', role = '', accessManage = '', claimsRead = '', claimsWrite = '' } = {}) {
  return [actor || 'staff', mode || 'none', agencyId || 'demo', membershipId || '', role || '', `agency.access.manage:${accessManage}`, `claims.read:${claimsRead}`, `claims.write:${claimsWrite}`].join('|');
}
