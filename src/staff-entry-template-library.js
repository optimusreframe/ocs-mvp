// Dedicated Staff host adapter. The library chunk is fetched only after the
// user opens Templates, and both the client and view remain bound to the
// selected agency membership for their whole lifetime.
export async function mountStaffEntryTemplateLibrary({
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
        && owner.selectedAgency === agency && Object.entries(identity).every(([key, value]) => agency?.[key] === value));
    } catch {
      return false;
    }
  };
  if (!owns()) return null;

  const [sdk, { createStaffTemplateLibrary }] = await Promise.all([
    client.documentTemplates(),
    import('./staff-template-library.js'),
  ]);
  if (!owns()) return null;

  const library = createStaffTemplateLibrary({
    sdk,
    capabilities: () => client.readCapabilitiesSnapshot(),
    getContext: () => owns() ? session.snapshot : null,
    onAuthError: error => { if (owns()) onSessionExpired(error); },
    ...(getStorage ? { getStorage } : {}),
  });
  if (!owns()) {
    library.dispose();
    return null;
  }
  library.mount(target);
  if (!owns()) {
    library.dispose();
    return null;
  }
  return library;
}
