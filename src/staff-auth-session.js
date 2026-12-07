import { staffMembershipFetch } from './staff-membership-fetch.js';
import { localApiErrorMessage } from './local-api-error-message.js';
import { fetchWithTimeout } from './fetch-with-timeout.js';

const AGENCY_STORAGE_KEY = 'ocs-staff-active-agency-v1';
const ROLE_LABELS = Object.freeze({
  agency_admin: 'Admin',
  adjuster: 'Adjuster',
  assistant: 'Assistant',
  accounting: 'Accounting',
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function responseBody(response) {
  return response.json().catch(() => ({}));
}

function validateAgencies(body) {
  if (!body || !Array.isArray(body.items) || body.items.length > 100
    || !Object.hasOwn(body, 'nextCursor') || (body.nextCursor !== null && (typeof body.nextCursor !== 'string' || !body.nextCursor || body.nextCursor.length > 500))) return null;
  const seen = new Set();
  const items = [];
  for (const agency of body.items) {
    if (!agency || !UUID.test(agency.agencyId) || !UUID.test(agency.membershipId)
      || typeof agency.displayName !== 'string' || !agency.displayName.trim() || agency.displayName.length > 120
      || !Object.hasOwn(ROLE_LABELS, agency.role) || seen.has(agency.agencyId)) return null;
    seen.add(agency.agencyId);
    items.push(Object.freeze({
      agencyId: agency.agencyId,
      displayName: agency.displayName.trim(),
      membershipId: agency.membershipId,
      role: agency.role,
      roleLabel: ROLE_LABELS[agency.role],
    }));
  }
  return Object.freeze({ items: Object.freeze(items), nextCursor: body.nextCursor });
}

function validateProvisionedAgency(body, expectedName) {
  if (!body || !UUID.test(body.agencyId) || !UUID.test(body.membershipId)
    || body.displayName !== expectedName || body.role !== 'agency_admin'
    || typeof body.created !== 'boolean') return null;
  return Object.freeze({
    agencyId: body.agencyId,
    membershipId: body.membershipId,
    displayName: body.displayName,
    role: body.role,
    created: body.created,
  });
}

function normalizeAgencyProfile(value) {
  const keys = ['brandColor','city','contactEmail','legalName','licensedStates','phone','website'];
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join('|') !== keys.join('|')) return null;
  const legalName = typeof value.legalName === 'string' ? value.legalName.trim() : '';
  const contactEmail = typeof value.contactEmail === 'string' ? value.contactEmail.trim() : '';
  const phone = typeof value.phone === 'string' ? value.phone.trim() : '';
  const city = typeof value.city === 'string' ? value.city.trim() : '';
  const website = typeof value.website === 'string' ? value.website.trim() : '';
  const licensedStates = value.licensedStates;
  if (!legalName || legalName.length > 120 || /[\u0000-\u001f\u007f]/u.test(legalName)
    || contactEmail.length < 3 || contactEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(contactEmail)
    || phone.length > 32 || !/^[0-9+(). -]*$/u.test(phone)
    || city.length > 100 || /[\u0000-\u001f\u007f]/u.test(city)
    || website.length > 2048 || (website && !/^https?:\/\/\S+$/iu.test(website))
    || !/^#[0-9a-f]{6}$/iu.test(value.brandColor)
    || !Array.isArray(licensedStates) || licensedStates.length < 1 || licensedStates.length > 25
    || licensedStates.some((state) => typeof state !== 'string' || !/^[A-Z]{2}$/u.test(state))
    || new Set(licensedStates).size !== licensedStates.length) return null;
  return Object.freeze({ legalName, contactEmail, phone, city, website, licensedStates: Object.freeze([...licensedStates]), brandColor: value.brandColor });
}

function validateAgencyDetails(value, selectedAgency) {
  const profile = value?.companyProfile;
  const profileKeys = ['brandColor','city','contactEmail','contactPhone','legalName','licensedStates','website'];
  if (!value || value.id !== selectedAgency.agencyId || typeof value.displayName!=='string'||!value.displayName.trim()||value.displayName!==value.displayName.trim()||value.displayName.length>120||/[\u0000-\u001f\u007f]/.test(value.displayName)
    || !['active','suspended'].includes(value.status) || typeof value.timeZone !== 'string' || !value.timeZone
    || !Number.isInteger(value.settingsVersion) || value.settingsVersion < 1
    || !profile || typeof profile !== 'object' || Array.isArray(profile)
    || Object.keys(profile).sort().join('|') !== profileKeys.join('|')) return null;
  const nullableString = (field, maxLength) => profile[field] === null
    || (typeof profile[field] === 'string' && profile[field].length <= maxLength && !/[\u0000-\u001f\u007f]/u.test(profile[field]));
  const nullableStates = profile.licensedStates === null || (Array.isArray(profile.licensedStates)
    && profile.licensedStates.length <= 25
    && profile.licensedStates.every((state) => typeof state === 'string' && /^[A-Z]{2}$/u.test(state))
    && new Set(profile.licensedStates).size === profile.licensedStates.length);
  if (!nullableString('legalName', 120) || (profile.legalName !== null && !profile.legalName.trim())
    || !nullableString('contactEmail', 254) || (profile.contactEmail !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(profile.contactEmail))
    || !nullableString('contactPhone', 32) || (profile.contactPhone !== null && !/^[0-9+(). -]*$/u.test(profile.contactPhone))
    || !nullableString('city', 100) || !nullableString('website', 2048)
    || !nullableStates || !(profile.brandColor === null || /^#[0-9a-f]{6}$/iu.test(profile.brandColor))) return null;
  if (selectedAgency.role !== 'agency_admin' && (profile.contactEmail !== null || profile.contactPhone !== null)) return null;
  return Object.freeze({
    id: value.id,
    displayName: value.displayName,
    status: value.status,
    timeZone: value.timeZone,
    settingsVersion: value.settingsVersion,
    companyProfile: Object.freeze({ ...profile, licensedStates: Array.isArray(profile.licensedStates) ? Object.freeze([...profile.licensedStates]) : null }),
  });
}

/** Same-origin OIDC session boundary for the local staff workspace. */
export function createStaffAuthSession({
  fetchImpl = globalThis.fetch,
  storage = globalThis.sessionStorage,
  location = globalThis.location,
  isDev = false,
  allowDemoFallback = isDev,
  authRequestTimeoutMs = 8000,
  demoActorHeaders = (_actor, headers = {}) => headers,
} = {}) {
  if (typeof fetchImpl !== 'function' || !storage || !location) throw new TypeError('A fetch function, session storage, and location are required.');
  if (!Number.isInteger(authRequestTimeoutMs) || authRequestTimeoutMs < 1 || authRequestTimeoutMs > 120000) throw new TypeError('The auth request timeout must be between 1 and 120000 milliseconds.');
  let snapshot = Object.freeze({ mode: 'pending', agencies: Object.freeze([]), selectedAgency: null, agencyProfile: null, error: '' });
  const snapshotIdentities = new WeakMap();
  let identityToken = Object.freeze({});
  snapshotIdentities.set(snapshot, identityToken);
  let operationGeneration = 0;
  let profileGeneration = 0;
  let logoutPending = false;

  function publish(mode, agencies = [], selectedAgency = null, error = '', agencyProfile = null, { preserveIdentity = false } = {}) {
    if (preserveIdentity) {
      if (!isCurrentIdentitySnapshot(snapshot)) throw new Error('Cannot preserve a retired Staff identity.');
    } else identityToken = Object.freeze({});
    snapshot = Object.freeze({ mode, agencies: Object.freeze([...agencies]), selectedAgency, agencyProfile, error });
    snapshotIdentities.set(snapshot, identityToken);
    return snapshot;
  }

  function sharesCurrentIdentitySnapshot(left, right) {
    const identity = snapshotIdentities.get(left);
    return Boolean(!logoutPending && identity && identity === identityToken && snapshotIdentities.get(right) === identity);
  }

  function isCurrentIdentitySnapshot(value) {
    const identity = snapshotIdentities.get(value);
    return Boolean(!logoutPending && identity && identity === identityToken);
  }

  async function inspect() {
    if (logoutPending) return snapshot;
    const generation = ++operationGeneration;
    identityToken = Object.freeze({});
    const isCurrent = () => generation === operationGeneration;
    let sessionResponse;
    try {
      sessionResponse = await fetchWithTimeout(fetchImpl, '/v1/auth/session', { credentials: 'same-origin', cache: 'no-store', redirect: 'error' }, authRequestTimeoutMs);
    } catch {
      if (!isCurrent()) return snapshot;
      // Offline fallback is limited to the explicitly enabled development demo.
      // Production remains closed when the authentication API cannot be reached.
      return allowDemoFallback && isDev
        ? publish('demo')
        : publish('error', [], null, 'No fue posible consultar la sesión del API local.');
    }
    if (!isCurrent()) return snapshot;
    if (sessionResponse.status === 503) return allowDemoFallback && isDev
      ? publish('demo')
      : publish('error', [], null, 'El proveedor de autenticación no está disponible; el acceso permanece cerrado.');
    if (sessionResponse.status === 401) return publish('login-required');
    if (!sessionResponse.ok) return publish('error', [], null, 'El API no pudo verificar la sesión de personal.');
    const session = await responseBody(sessionResponse);
    if (!isCurrent()) return snapshot;
    if (session.authenticated !== true || session.purpose !== 'staff') return publish('error', [], null, 'La respuesta de sesión no coincide con una sesión válida de personal.');

    const agencies = [];
    const agencyIds = new Set();
    const seenCursors = new Set();
    let cursor = null;
    let complete = false;
    for (let pageIndex = 0; pageIndex < 1000; pageIndex += 1) {
      const query = new URLSearchParams({ limit: '100' });
      if (cursor) query.set('cursor', cursor);
      let agenciesResponse;
      try {
        agenciesResponse = await fetchWithTimeout(fetchImpl, `/v1/auth/agencies?${query}`, { credentials: 'same-origin', cache: 'no-store', redirect: 'error' }, authRequestTimeoutMs);
      } catch {
        return isCurrent() ? publish('error', [], null, 'No fue posible cargar las agencias asignadas a esta sesión.') : snapshot;
      }
      if (!isCurrent()) return snapshot;
      if (agenciesResponse.status === 401) return publish('login-required');
      if (!agenciesResponse.ok) return publish('error', [], null, 'No fue posible verificar las membresías de agencia.');
      const page = validateAgencies(await responseBody(agenciesResponse));
      if (!isCurrent()) return snapshot;
      if (!page) return publish('error', [], null, 'La página de agencias del API no pasó la validación.');
      for (const agency of page.items) {
        if (agencyIds.has(agency.agencyId)) return publish('error', [], null, 'La lista de agencias contiene una asociación repetida.');
        agencyIds.add(agency.agencyId);
        agencies.push(agency);
      }
      if (!page.nextCursor) { complete = true; break; }
      if (seenCursors.has(page.nextCursor)) return publish('error', [], null, 'La paginación de agencias repitió un cursor.');
      seenCursors.add(page.nextCursor);
      cursor = page.nextCursor;
    }
    if (!complete) return publish('error', [], null, 'La lista de agencias excede el límite de páginas de esta sesión.');
    agencies.sort((left, right) => left.displayName.localeCompare(right.displayName) || left.agencyId.localeCompare(right.agencyId));
    if (!agencies.length) return publish('no-agencies', agencies);

    let storedAgencyId = '';
    try { storedAgencyId = storage.getItem(AGENCY_STORAGE_KEY) || ''; } catch {}
    const selectedAgency = agencies.find((agency) => agency.agencyId === storedAgencyId)
      ?? (agencies.length === 1 ? agencies[0] : null);
    if (selectedAgency) {
      try { storage.setItem(AGENCY_STORAGE_KEY, selectedAgency.agencyId); } catch {}
      return publish('workspace-unavailable', agencies, selectedAgency);
    }
    return publish('agency-selection-required', agencies);
  }

  function selectAgency(agencyId) {
    if (logoutPending || snapshot.mode !== 'agency-selection-required') return false;
    const selectedAgency = snapshot.agencies.find((agency) => agency.agencyId === agencyId);
    if (!selectedAgency) return false;
    operationGeneration += 1;
    try { storage.setItem(AGENCY_STORAGE_KEY, selectedAgency.agencyId); } catch {}
    publish('workspace-unavailable', snapshot.agencies, selectedAgency);
    return true;
  }

  function changeAgency() {
    if (logoutPending || snapshot.mode !== 'workspace-unavailable' || snapshot.agencies.length < 2) return false;
    operationGeneration += 1;
    try { storage.removeItem(AGENCY_STORAGE_KEY); } catch {}
    publish('agency-selection-required', snapshot.agencies);
    return true;
  }

  function startLogin() {
    location.assign('/v1/auth/oidc/start');
  }

  async function logout() {
    if (logoutPending || !['workspace-unavailable', 'no-agencies'].includes(snapshot.mode)) return false;
    logoutPending = true;
    const generation = ++operationGeneration;
    const isCurrent = () => generation === operationGeneration;
    let response;
    try {
      response = await fetchImpl('/v1/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
      });
    } catch {
      logoutPending = false;
      if (isCurrent()) publish('error', snapshot.agencies, snapshot.selectedAgency, 'No fue posible cerrar la sesión.');
      return false;
    }
    if (!isCurrent()) { logoutPending = false; return false; }
    if (response.status !== 204 && !response.ok) {
      logoutPending = false;
      publish('error', snapshot.agencies, snapshot.selectedAgency, 'El API no confirmó el cierre de sesión.');
      return false;
    }
    logoutPending = false;
    try { storage.removeItem(AGENCY_STORAGE_KEY); } catch {}
    publish('login-required');
    return true;
  }

  async function provisionFirstAgency(displayName, profile) {
    if (!isDev || logoutPending || snapshot.mode !== 'no-agencies') return Object.freeze({ ok: false, error: 'El alta inicial requiere una sesión verificada sin agencias.' });
    const normalizedName = typeof displayName === 'string' ? displayName.trim() : '';
    if (!normalizedName || normalizedName.length > 120 || /[\u0000-\u001f\u007f]/u.test(normalizedName)) {
      return Object.freeze({ ok: false, error: 'Escribe un nombre de agencia válido de hasta 120 caracteres.' });
    }
    const normalizedProfile = normalizeAgencyProfile(profile);
    if (!normalizedProfile) return Object.freeze({ ok: false, error: 'Completa un perfil de agencia válido antes de continuar.' });
    const generation = ++operationGeneration;
    const isCurrent = () => generation === operationGeneration;
    let response;
    try {
      response = await fetchImpl('/v1/auth/agencies', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ displayName: normalizedName, profile: normalizedProfile }),
      });
    } catch {
      if (isCurrent()) publish('error', snapshot.agencies, snapshot.selectedAgency, 'No fue posible crear la agencia en el API local.');
      return Object.freeze({ ok: false, error: isCurrent() ? snapshot.error : 'La sesión cambió mientras se creaba la agencia.' });
    }
    if (!isCurrent()) return Object.freeze({ ok: false, error: 'La sesión cambió mientras se creaba la agencia.' });
    if (response.status === 401) {
      publish('login-required');
      return Object.freeze({ ok: false, error: 'La sesión expiró. Inicia sesión otra vez.' });
    }
    if (!response.ok) {
      const body = await responseBody(response);
      if (!isCurrent()) return Object.freeze({ ok: false, error: 'La sesión cambió mientras se creaba la agencia.' });
      if (response.status === 409) await inspect();
      const error = response.status === 409
        ? 'La agencia ya existe o su alta está en curso. Actualiza la lista de agencias.'
        : localApiErrorMessage(response.status);
      return Object.freeze({ ok: false, error });
    }
    const provisioned = validateProvisionedAgency(await responseBody(response), normalizedName);
    if (!isCurrent()) return Object.freeze({ ok: false, error: 'La sesión cambió mientras se creaba la agencia.' });
    if (!provisioned || response.status !== (provisioned.created ? 201 : 200)) {
      publish('error', snapshot.agencies, snapshot.selectedAgency, 'La respuesta de alta no pasó la validación.');
      return Object.freeze({ ok: false, error: snapshot.error });
    }
    const verification = inspect();
    const verificationGeneration = operationGeneration;
    await verification;
    if (verificationGeneration !== operationGeneration) return Object.freeze({ ok: false, error: 'La sesión cambió al verificar la agencia.' });
    if (snapshot.mode !== 'workspace-unavailable' || snapshot.selectedAgency?.agencyId !== provisioned.agencyId
      || snapshot.selectedAgency.membershipId !== provisioned.membershipId || snapshot.selectedAgency.role !== 'agency_admin') {
      publish('error', snapshot.agencies, snapshot.selectedAgency, 'La agencia creada no apareció en las membresías verificadas.');
      return Object.freeze({ ok: false, error: snapshot.error });
    }
    return Object.freeze({ ok: true, ...provisioned });
  }

  function profileOwnerCurrent(expectedAgency, isCurrent) {
    try { return !logoutPending && isCurrentIdentitySnapshot(snapshot) && snapshot.mode === 'workspace-unavailable' && expectedAgency === snapshot.selectedAgency && Boolean(expectedAgency) && typeof isCurrent === 'function' && isCurrent() === true; }
    catch { return false; }
  }

  // Metadata from an already guarded Staff GET/PATCH; never adopts identity or role.
  function acceptSelectedAgencyProfile(value, expectedAgency, isCurrent) {
    if (!profileOwnerCurrent(expectedAgency, isCurrent)) return false;
    const profile = validateAgencyDetails(value, expectedAgency);
    if (!profile) return false;
    const previous = snapshot.agencyProfile;
    if (previous && profile.settingsVersion < previous.settingsVersion) return false;
    if (previous && profile.settingsVersion === previous.settingsVersion) {
      if (!['displayName','status','timeZone'].every(key => previous[key] === profile[key]) || !Object.keys(profile.companyProfile).every(key => JSON.stringify(previous.companyProfile[key]) === JSON.stringify(profile.companyProfile[key]))) return false;
      profileGeneration++; return true;
    }
    profileGeneration++;
    publish(snapshot.mode, snapshot.agencies, snapshot.selectedAgency, '', profile, { preserveIdentity: true });
    return true;
  }

  function clearSelectedAgencyProfile(expectedAgency, isCurrent) {
    if (!profileOwnerCurrent(expectedAgency, isCurrent)) return false;
    profileGeneration++;
    if (snapshot.agencyProfile) publish(snapshot.mode, snapshot.agencies, snapshot.selectedAgency, '', null, { preserveIdentity: true });
    return true;
  }

  async function loadSelectedAgencyProfile() {
    if (logoutPending || snapshot.mode !== 'workspace-unavailable' || !snapshot.selectedAgency) {
      return Object.freeze({ ok: false, error: 'El perfil requiere una agencia verificada.' });
    }
    const generation = operationGeneration, profileToken = ++profileGeneration;
    const selectedAgency = snapshot.selectedAgency, role = selectedAgency.role, membershipId = selectedAgency.membershipId;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && !logoutPending && generation === operationGeneration && profileToken === profileGeneration && snapshot.mode === 'workspace-unavailable' && snapshot.selectedAgency === selectedAgency && selectedAgency.role === role && selectedAgency.membershipId === membershipId;
    const unavailable = () => {
      if (!current()) throw new Error('The optional profile context changed.');
      clearSelectedAgencyProfile(selectedAgency, current);
      return Object.freeze({ ok: false, unavailable: true, error: '' });
    };
    let timeoutId;
    const timeout = new Promise((_, reject) => { timeoutId = setTimeout(() => { controller.abort(); reject(new Error('Optional profile read timed out.')); }, authRequestTimeoutMs); });
    try {
      const read = async () => {
        const { readStaffCapabilitiesSnapshot } = await import('./staff-capabilities.js');
        const scopedFetch = staffMembershipFetch(fetchImpl, membershipId);
        const permitted = async () => {
          if (!current()) return false;
          const caps = await readStaffCapabilitiesSnapshot(scopedFetch, selectedAgency.agencyId, controller.signal);
          return current() && caps.role === role && caps.capabilities.includes('clients.read');
        };
        if (!await permitted()) return unavailable();
        const response = await scopedFetch('/v1/agency', { method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: actorHeaders(''), signal: controller.signal });
        if (!current()) throw new Error('The optional profile context changed.');
        if (response.status === 401) throw Object.assign(new Error('Staff session expired.'), { status: 401 });
        if (response.status === 403) return unavailable();
        if (!response.ok) throw new Error('Optional profile read failed.');
        const agencyDetails = await responseBody(response);
        if (!current()) throw new Error('The optional profile context changed.');
        if (!await permitted()) return unavailable();
        const agencyProfile = validateAgencyDetails(agencyDetails, selectedAgency);
        if (!agencyProfile || !acceptSelectedAgencyProfile(agencyProfile, selectedAgency, current)) return Object.freeze({ ok: false, error: 'El perfil de agencia no pasó la validación.' });
        return Object.freeze({ ok: true, agency: snapshot.agencyProfile });
      };
      return await Promise.race([read(), timeout]);
    } catch (error) {
      if (current() && error?.status === 403) return unavailable();
      if (current() && error?.status === 401) { await inspect(); return Object.freeze({ ok: false, error: 'La sesión expiró; vuelve a verificarla.' }); }
      return Object.freeze({ ok: false, error: 'No fue posible verificar el perfil de agencia.' });
    } finally {
      clearTimeout(timeoutId);
      controller.abort();
    }
  }

  function actorHeaders(actor, headers = {}) {
    if (snapshot.mode === 'demo' && isDev) return demoActorHeaders(actor, headers);
    if (snapshot.mode === 'workspace-unavailable' && snapshot.selectedAgency) return { 'x-ocs-agency-id': snapshot.selectedAgency.agencyId, ...headers };
    return { ...headers };
  }

  return Object.freeze({
    inspect,
    selectAgency,
    changeAgency,
    provisionFirstAgency,
    loadSelectedAgencyProfile,
    acceptSelectedAgencyProfile,
    clearSelectedAgencyProfile,
    startLogin,
    logout,
    actorHeaders,
    sharesCurrentIdentitySnapshot,
    isCurrentIdentitySnapshot,
    get snapshot() { return snapshot; },
  });
}
