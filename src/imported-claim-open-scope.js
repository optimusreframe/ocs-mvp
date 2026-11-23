export function importedClaimOpenScopeIsCurrent(expected, current) {
  if (!expected || !current) return false;
  return expected.sequence === current.sequence
    && expected.actor === current.actor
    && expected.role === current.role
    && expected.agencyContext === current.agencyContext
    && expected.requestContextVersion === current.requestContextVersion
    && expected.screen === current.screen
    && expected.customerTab === current.customerTab
    && current.canRead === true;
}

export async function runImportedClaimOpenRequest({ expected, getCurrent, read, apply, onError } = {}) {
  const isCurrent = () => importedClaimOpenScopeIsCurrent(expected, getCurrent?.());
  try {
    const result = await read();
    if (!isCurrent()) return { status: 'stale' };
    await apply(result);
    return { status: 'applied' };
  } catch (error) {
    if (isCurrent()) onError?.(error);
    return { status: isCurrent() ? 'failed' : 'stale' };
  }
}
