// Bind the existing custom-field administration to the dedicated Staff
// session. Its full editor and review workflow stay lazy until navigation.
export async function mountStaffEntryCustomFieldsAdmin({
  target,
  client,
  session,
  current,
  onSessionExpired = () => {},
  getStorage,
}) {
  const owner = session.snapshot;
  const agency = owner?.selectedAgency;
  const identity = { agencyId: agency?.agencyId, membershipId: agency?.membershipId, role: agency?.role };
  const owns = () => {
    try {
      return Boolean(current() && session.snapshot === owner && owner?.mode === 'workspace-unavailable'
        && owner.selectedAgency === agency && identity.role === 'agency_admin'
        && Object.entries(identity).every(([key, value]) => agency?.[key] === value));
    } catch {
      return false;
    }
  };
  if (!owns()) return null;

  const capabilities = await client.readCapabilitiesSnapshot();
  if (!owns()) return null;
  if (capabilities?.role !== 'agency_admin' || !Array.isArray(capabilities.capabilities)
    || !capabilities.capabilities.includes('agency.access.manage')) {
    throw Object.assign(new Error('Current custom-field administration access is required.'), { status: 403 });
  }

  const { createStaffCustomFieldsAdmin } = await import('./staff-custom-fields-admin.js');
  if (!owns()) return null;
  const admin = createStaffCustomFieldsAdmin({
    client,
    getContext: () => owns() ? session.snapshot : null,
    onAuthError: error => { if (owns()) onSessionExpired(error); },
    ...(getStorage ? { getStorage } : {}),
  });
  if (!owns()) {
    admin.dispose();
    return null;
  }
  admin.mount(target);
  if (!owns()) {
    admin.dispose();
    return null;
  }
  return admin;
}
