const customerTabCapabilities = Object.freeze({
  profile: ['clients.read'],
  claims: ['claims.read'],
  tasks: ['clients.read', 'tasks.read'],
  documents: ['clients.read', 'documents.read'],
  properties: ['clients.read'],
  policies: ['clients.read'],
  mortgages: ['clients.read'],
  activity: ['claims.read', 'activity.read'],
  notes: ['notes.read'],
});

export function customerTabRequiredCapabilities(tab) {
  // Never expose the mutable policy arrays used by canAccessCustomerTab.
  return [...(customerTabCapabilities[tab] || [])];
}

export function canArchiveCustomerEntity(kind, hasCapability) {
  return ['properties', 'policies'].includes(kind) && hasCapability('clients.write');
}

export function canReadCustomerPolicyDocuments(hasCapability) {
  return hasCapability('clients.read') && hasCapability('documents.read');
}

export function customerClientAvailability(actor, clientId, directory) {
  if (!actor || directory?.actor !== actor || directory?.busy) return 'loading';
  if (directory.error) return 'error';
  return (directory.items || []).some((client) => client.id === clientId) ? 'available' : 'empty';
}

export function canAccessCustomerTab(tab, hasCapability, accessPolicy) {
  const requirements = customerTabCapabilities[tab];
  if (!requirements || !requirements.every(hasCapability)) return false;
  if (tab === 'mortgages' && accessPolicy?.mortgageVisibility !== 'visible') return false;
  return true;
}

export function customerTabAccessReason(tab, hasCapability, accessPolicy, policyStatus = 'ready') {
  const requirements = customerTabCapabilities[tab];
  if (!requirements) return 'Esta pestaña no está disponible.';
  const missing = requirements.filter((capability) => !hasCapability(capability));
  if (missing.length) return `Sin permiso: ${missing.join(' + ')}`;
  if (tab === 'mortgages') {
    if (policyStatus !== 'ready') return 'No se pudo verificar la política de visibilidad de hipotecas.';
    if (accessPolicy?.mortgageVisibility !== 'visible') return 'Hipotecas ocultas por la política de acceso de la agencia.';
  }
  return '';
}
