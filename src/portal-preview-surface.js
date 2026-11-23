export function setAuthenticatedCustomerPortalSurface(portal, { authenticated, role, apiEnabled } = {}) {
  if (!portal?.querySelectorAll) return false;

  const showAuthorizedPortal = apiEnabled === true && authenticated === true && role === 'Customer';
  // The static preview contains claim-shaped demo content. Keep it out of the
  // Customer shell while authentication is being restored or revoked too.
  const hideCustomerShell = apiEnabled === true && role === 'Customer';
  portal.querySelectorAll('.screenhead, .clientframe, .mobilepreview, .full-demo-records').forEach((surface) => {
    surface.hidden = hideCustomerShell;
  });
  const adminControl = portal.querySelector('#portalVisibilityConfig');
  if (adminControl) adminControl.hidden = hideCustomerShell;
  return showAuthorizedPortal;
}
