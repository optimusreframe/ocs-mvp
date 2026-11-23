/** Resolve the existing guarded Staff client after same-owner profile refreshes. */
export function createStaffAgencyBrandingClient({ getClient, getContext, isActive = () => true } = {}) {
  if (typeof getClient !== 'function' || typeof getContext !== 'function') throw new TypeError('A guarded Staff client resolver and owner are required.');
  const agency = getContext()?.selectedAgency;
  const owner = { agencyId: agency?.agencyId, membershipId: agency?.membershipId, role: agency?.role };
  function current() {
    const auth = getContext();
    if (!isActive() || auth?.mode !== 'workspace-unavailable' || auth.selectedAgency !== agency || owner.role !== 'agency_admin' || !owner.agencyId || !owner.membershipId || Object.entries(owner).some(([key, value]) => agency?.[key] !== value)) {
      throw Object.assign(new Error('El permiso para administrar la marca ya no está disponible.'), { status: 403 });
    }
  }
  async function call(method, args) {
    current();
    const client = await getClient();
    current();
    return client[method](...args);
  }
  return Object.freeze(Object.fromEntries(['readCapabilitiesSnapshot', 'readAgencyProfile', 'updateAgencyProfile', 'readAgencyLogoContext', 'agencyLogo', 'agencyProfile'].map(method => [method, (...args) => call(method, args)])));
}
