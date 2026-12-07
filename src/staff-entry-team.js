// Bind the existing Team controller to the dedicated Staff session.
// Keep its write journal scoped to this agency membership and load the full
// Team view only after an Admin opens the dedicated entry.
export async function mountStaffEntryTeam({
  target,
  client,
  session,
  current,
  onSessionExpired = () => {},
  getStorage,
}) {
  const auth = session?.snapshot;
  const agency = auth?.selectedAgency;
  const identity = {
    agencyId: agency?.agencyId,
    membershipId: agency?.membershipId,
    role: agency?.role,
  };
  const owns = () => Boolean(
    typeof current === 'function'
      && current()
      && session?.snapshot === auth
      && auth?.mode === 'workspace-unavailable'
      && auth.selectedAgency === agency
      && identity.role === 'agency_admin'
      && Object.entries(identity).every(([key, value]) => agency?.[key] === value),
  );
  if (!owns()) return null;

  const [{ createStaffTeamAdmin }] = await Promise.all([
    import('./staff-team-view.js'),
  ]);
  if (!owns()) return null;

  const admin = createStaffTeamAdmin({
    client,
    getContext: () => owns() ? session.snapshot : null,
    onUnauthorized: async () => {
      if (owns()) await onSessionExpired();
    },
    journalOptions: getStorage ? { getStorage } : {},
  });
  if (!owns()) {
    admin.dispose();
    return null;
  }
  admin.mount(target);
  return admin;
}
