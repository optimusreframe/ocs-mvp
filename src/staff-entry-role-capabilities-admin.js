// Bind the role-capability editor to the dedicated Staff session. The Admin
// grant is checked before and after every protected read or write.
export async function mountStaffEntryRoleCapabilitiesAdmin({
  target,
  client,
  session,
  current,
  onSessionExpired = () => {},
  language = 'es',
}) {
  const owner = session?.snapshot;
  const agency = owner?.selectedAgency;
  const identity = {
    agencyId: agency?.agencyId,
    membershipId: agency?.membershipId,
    role: agency?.role,
  };
  let expired = false;
  const owns = () => {
    try {
      return Boolean(typeof current === 'function' && current()
        && session?.snapshot === owner && owner?.mode === 'workspace-unavailable'
        && owner.selectedAgency === agency && identity.role === 'agency_admin'
        && Object.entries(identity).every(([key, value]) => agency?.[key] === value));
    } catch {
      return false;
    }
  };
  if (typeof identity.agencyId !== 'string' || !identity.agencyId
    || typeof identity.membershipId !== 'string' || !identity.membershipId
    || identity.role !== 'agency_admin') return null;
  if (!owns()) return null;
  if (!client || typeof client.readCapabilitiesSnapshot !== 'function') {
    throw new TypeError('The authenticated agency capability client is required.');
  }

  async function requireAuthority() {
    if (expired) throw Object.assign(new Error('La autoridad administrativa de esta vista ya no está vigente.'), { status: 403 });
    if (!owns()) throw Object.assign(new Error('The active Staff agency changed.'), { status: 401 });
    let snapshot;
    try {
      snapshot = await client.readCapabilitiesSnapshot();
    } catch (error) {
      if (!owns()) throw Object.assign(new Error('The active Staff agency changed.'), { status: 401 });
      if (error?.status === 401 || error?.status === 403) {
        expired = true;
        void onSessionExpired(error);
      }
      throw error;
    }
    if (!owns()) throw Object.assign(new Error('The active Staff agency changed.'), { status: 401 });
    if (snapshot?.role !== 'agency_admin' || !Array.isArray(snapshot.capabilities)
      || !snapshot.capabilities.includes('agency.access.manage')) {
      const error = Object.assign(new Error('La autoridad para administrar los permisos de rol dejó de estar vigente.'), { status: 403 });
      expired = true;
      void onSessionExpired(error);
      throw error;
    }
    return snapshot;
  }

  await requireAuthority();
  const guardedClient = {};
  for (const name of ['readRoleCapabilities', 'readRoleCapabilityHistory', 'updateRoleCapabilities', 'restoreRoleCapabilityHistory']) {
    if (typeof client[name] !== 'function') throw new TypeError(`The authenticated role-capability client must implement ${name}.`);
    guardedClient[name] = async (...args) => {
      await requireAuthority();
      let result;
      try {
        result = await client[name](...args);
      } catch (error) {
        if (!owns()) throw Object.assign(new Error('The active Staff agency changed.'), { status: 401 });
        try { await requireAuthority(); } catch (authorityError) { throw authorityError; }
        throw error;
      }
      await requireAuthority();
      return result;
    };
  }

  const [
    { createStaffRoleCapabilitiesAdmin },
    { translateStaffRoleCapabilityText },
  ] = await Promise.all([
    import('./staff-role-capabilities-admin.js'), import('./staff-role-capabilities-i18n.js'),
  ]);
  if (!owns() || expired) return null;
  const admin = createStaffRoleCapabilitiesAdmin({
    client: guardedClient,
    isCurrent: () => owns() && !expired,
    translate: value => translateStaffRoleCapabilityText(value, language) ?? value,
    onAuthError: error => {
      if (owns() && (error?.status === 401 || error?.status === 403)) {
        expired = true;
        onSessionExpired(error);
      }
    },
  });
  if (!owns() || expired) {
    admin.dispose();
    return null;
  }
  admin.mount(target);
  if (!owns() || expired) {
    admin.dispose();
    return null;
  }
  return admin;
}
