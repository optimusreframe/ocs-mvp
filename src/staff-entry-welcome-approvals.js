// Bind the existing approvals queue to the dedicated Staff session. This
// entry is intentionally limited to the claim-linked Welcome draft family.
export async function mountStaffEntryWelcomeApprovals({
  target,
  client,
  session,
  current,
  onSessionExpired = () => {},
  query = '',
  status = 'draft',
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
      && Object.entries(identity).every(([key, value]) => agency?.[key] === value),
  );
  if (!owns()) return null;
  if (!target || typeof target.replaceChildren !== 'function') throw new TypeError('A Welcome approvals host is required.');

  const capabilities = await client.readCapabilitiesSnapshot();
  if (!owns()) return null;
  if (capabilities.role !== identity.role
      || !capabilities.capabilities.includes('approvals.read')
      || !capabilities.capabilities.includes('claims.read')) {
    throw Object.assign(new Error('Current claim-scoped Welcome read access is required.'), { status: 403 });
  }

  const [{ createStaffWelcomeApprovals }] = await Promise.all([
    import('./staff-welcome-approvals.js'),
  ]);
  if (!owns()) return null;
  const view = createStaffWelcomeApprovals({
    client,
    fixedActionType: 'email_draft',
    initialQuery: query,
    initialStatus: status,
    getContext: () => owns() ? session.snapshot : null,
    isActive: owns,
    onAuthError: async () => {
      if (owns()) await onSessionExpired();
    },
  });
  if (!owns()) {
    view.dispose();
    return null;
  }
  view.mount(target);
  return view;
}
