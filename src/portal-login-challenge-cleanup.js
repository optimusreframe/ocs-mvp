export async function revokeStaleSyntheticPortalChallenge({ response, revoke } = {}) {
  if (
    response?.stepUpRequired !== true ||
    response.synthetic !== true ||
    response.externalServices !== false ||
    typeof revoke !== 'function'
  ) return false;

  try {
    await revoke();
    return true;
  } catch {
    return false;
  }
}
