export function isConfirmedSyntheticPortalSession(body) {
  return body?.authenticated === true && body?.synthetic === true && body?.externalServices === false;
}
