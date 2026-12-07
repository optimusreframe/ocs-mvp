import {createStaffAgencyProfileRecovery} from './staff-agency-profile-recovery.js';
import {bindStaffInterfaceLanguageLabel as bind} from './staff-interface-language-control.js';
import {createStaffAgencyLogoAdmin,createStaffAgencyLogoView} from './staff-agency-logo-admin.js';
import { applyAgencyBrandingPreview, clearAgencyBrandingPreview } from './agency-theme-styles.js';

const PROFILE_FIELDS = Object.freeze(['displayName', 'legalName', 'contactEmail', 'contactPhone', 'city', 'website', 'licensedStates', 'brandColor']);
const FIELD_LABELS = Object.freeze({ displayName:'Nombre visible en el Portal', legalName: 'Nombre legal', contactEmail: 'Correo de contacto', contactPhone: 'Teléfono', city: 'Ciudad', website: 'Sitio web', licensedStates: 'Estados con licencia', brandColor: 'Color de marca' });

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
function formValues(profile,displayName) {
  return { displayName, legalName: profile.legalName || '', contactEmail: profile.contactEmail || '', contactPhone: profile.contactPhone || '',
    city: profile.city || '', website: profile.website || '', licensedStates: profile.licensedStates?.join(', ') || '', brandColor: profile.brandColor || '' };
}
function payloadFromForm(values) {
  if(typeof values.displayName!=='string'||!values.displayName.trim()||values.displayName.length>120||/[\u0000-\u001f\u007f]/.test(values.displayName))throw TypeError('Escribe un nombre visible de1 a120 caracteres, sin controles.');
  const states = values.licensedStates.split(',').map((state) => state.trim().toUpperCase()).filter(Boolean);
  if (states.some((state) => !/^[A-Z]{2}$/.test(state)) || new Set(states).size !== states.length || states.length > 25) {
    throw new TypeError('Escribe códigos de estado únicos de dos letras, separados por comas.');
  }
  if (values.brandColor && !/^#[0-9A-Fa-f]{6}$/.test(values.brandColor)) throw new TypeError('El color debe usar el formato hexadecimal #RRGGBB.');
  let website = values.website.trim();
  if (website) {
    let url;
    try { url = new URL(website); } catch { throw new TypeError('Escribe una URL pública válida.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new TypeError('Usa una URL HTTP o HTTPS pública, sin usuario ni contraseña.');
    website = url.href;
  }
  return { displayName:values.displayName.trim(), legalName: values.legalName.trim() || null, contactEmail: values.contactEmail.trim() || null,
    contactPhone: values.contactPhone.trim() || null, city: values.city.trim() || null, website: website || null,
    licensedStates: states.length ? states : null, brandColor: values.brandColor || null };
}
function sameProfile(a, b, fields = PROFILE_FIELDS) { return fields.every((field) => JSON.stringify(a?.[field] ?? null) === JSON.stringify(b?.[field] ?? null)); }
function payloadForFields(values, fields) {
  if (fields.length === PROFILE_FIELDS.length && PROFILE_FIELDS.every((field, index) => fields[index] === field)) return payloadFromForm(values);
  const payload = {};
  if (fields.includes('displayName')) {
    const value = values.displayName;
    if (typeof value !== 'string' || !value.trim() || value.length > 120 || /[\u0000-\u001f\u007f]/.test(value)) throw TypeError('Escribe un nombre visible de 1 a 120 caracteres, sin controles.');
    payload.displayName = value.trim();
  }
  if (fields.includes('brandColor')) {
    const value = values.brandColor;
    if (value && !/^#[0-9A-Fa-f]{6}$/.test(value)) throw TypeError('El color debe usar el formato hexadecimal #RRGGBB.');
    payload.brandColor = value || null;
  }
  for (const field of ['legalName', 'contactEmail', 'contactPhone', 'city']) {
    if (fields.includes(field)) payload[field] = values[field].trim() || null;
  }
  if (fields.includes('website')) {
    let website = values.website.trim();
    if (website) {
      let url;
      try { url = new URL(website); } catch { throw TypeError('Escribe una URL pública válida.'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw TypeError('Usa una URL HTTP o HTTPS pública, sin usuario ni contraseña.');
      website = url.href;
    }
    payload.website = website || null;
  }
  if (fields.includes('licensedStates')) {
    const states = values.licensedStates.split(',').map((state) => state.trim().toUpperCase()).filter(Boolean);
    if (states.some((state) => !/^[A-Z]{2}$/.test(state)) || new Set(states).size !== states.length || states.length > 25) throw TypeError('Escribe códigos de estado únicos de dos letras, separados por comas.');
    payload.licensedStates = states.length ? states : null;
  }
  return payload;
}

export function createStaffAgencyBrandingAdmin({ client, getContext, isActive = () => true, onAuthError = () => {}, onRead = () => true, onDenied = () => {}, onSaved = async () => true, editableFields = PROFILE_FIELDS, includeLogo = true } = {}) {
  if (!client || typeof client.readAgencyProfile !== 'function' || typeof client.updateAgencyProfile !== 'function' || typeof client.readCapabilitiesSnapshot !== 'function' || typeof getContext !== 'function') {
    throw new TypeError('The authenticated agency profile client and owner context are required.');
  }
  if (!Array.isArray(editableFields) || editableFields.length < 1 || editableFields.some(field => !PROFILE_FIELDS.includes(field)) || new Set(editableFields).size !== editableFields.length || !editableFields.includes('displayName')) throw new TypeError('A valid set of agency profile fields including displayName is required.');
  const fields = Object.freeze([...editableFields]);
  const initial = getContext(), agency = initial?.selectedAgency;
  const owner = { agencyId: agency?.agencyId, membershipId: agency?.membershipId, role: agency?.role };
  const state = { container: null, profile: null, values: null, conflictDraft: null, loading: false, saving: false, loaded: false, readBlocked: false, error: '', message: '', request: 0, renderVersion: 0 };
  let disposed = false, logo = null, logoView = null;state.profileStale=false;
  const recovery=createStaffAgencyProfileRecovery({client,agencyId:owner.agencyId,membershipId:owner.membershipId,current:currentOwner,canWrite:()=>currentOwner()&&!state.loading&&!logoBlocked()});
  const profileBlocked=()=>recovery.blocked();
  function dispose() {
    if (disposed) return;
    disposed = true; recovery.dispose(); logoView?.dispose();logoView=null;logo=null; state.request++; state.renderVersion++; state.readBlocked = true;
    state.profile = null; state.values = null; state.conflictDraft = null; state.message = ''; state.error = ''; state.loading = false; state.saving = false; state.loaded = false;
    state.container?.querySelectorAll('input').forEach(input => { input.value = ''; });
    clearAgencyBrandingPreview(); state.container?.replaceChildren(); state.container = null;
  }
  function currentOwner() {
    if (disposed) return false;
    let next;
    try { next = getContext(); } catch { dispose(); return false; }
    if (next?.mode !== 'workspace-unavailable' || next.selectedAgency !== agency || owner.role !== 'agency_admin' || !owner.agencyId || !owner.membershipId || !isActive() || Object.entries(owner).some(([key, value]) => next.selectedAgency?.[key] !== value)) { dispose(); return false; }
    return true;
  }
  const current = request => currentOwner() && state.request === request;
  async function authority(request) {
    const caps = await client.readCapabilitiesSnapshot();
    if (!current(request)) return false;
    if (caps.role !== owner.role || !caps.capabilities.includes('agency.access.manage')) throw Object.assign(new Error('El permiso para administrar la marca ya no está disponible.'), { status: 403 });
    return true;
  }
  function redact(error) {
    recovery.dispose();
    logoView?.dispose();logoView=null;logo=null;
    state.request++; state.renderVersion++; state.profile = null; state.values = null; state.conflictDraft = null; state.loaded = false; state.loading = false; state.saving = false; state.message = '';
    state.readBlocked = true;
    const request = state.request;
    state.error = 'Se ocultó el perfil. Vuelve a verificar el acceso para continuar.';
    state.container?.querySelectorAll('input').forEach(input => { input.value = ''; });
    clearAgencyBrandingPreview(); render();
    onDenied(error, () => current(request));
    if (error?.status === 401) void onAuthError(error);
  }
  function dirty() {
    if (!state.profile || !state.values) return false;
    try { return !sameProfile(payloadForFields(state.values, fields), {displayName:state.profile.displayName,...state.profile.companyProfile}, fields); } catch { return true; }
  }
  function logoBlocked(){return Boolean(logo?.blocked());}
  function mountLogo(root){
    if(!includeLogo||typeof client.readAgencyLogoContext!=='function'||typeof client.agencyLogo!=='function')return;
    if(!logo){logo=createStaffAgencyLogoAdmin({client,agencyId:owner.agencyId,membershipId:owner.membershipId,current:currentOwner,canWrite:()=>!state.loading&&!state.saving&&!profileBlocked(),onStateChange:()=>{logoView?.update();syncActions();},onDenied:redact,onVersion:version=>{if(state.profile&&version>state.profile.settingsVersion){state.profileStale=true;syncActions();}}});logoView=createStaffAgencyLogoView({controller:logo});}
    logoView.mount(root);
  }
  function syncActions() {
    if (!currentOwner() || !state.values) return;
    const container = state.container; if (!container) return;
    const save = container.querySelector('[data-agency-profile-save]'); if (save) save.disabled = state.loading || state.saving || state.profileStale || logoBlocked() || profileBlocked() || !dirty();
    const discard = container.querySelector('[data-agency-profile-discard]'); if (discard) discard.disabled = state.loading || state.saving || logoBlocked() || profileBlocked() || !dirty();
    const stale=container.querySelector('[data-agency-profile-stale]');if(stale)stale.hidden=!state.profileStale;
    const refresh=container.querySelector('[data-agency-profile-refresh]');if(refresh)refresh.disabled=state.loading||state.saving||logoBlocked()||profileBlocked();
    const namePreview=container.querySelector('[data-agency-profile-name-preview]');if(namePreview)bind(namePreview,{es:'Vista previa de marca · '+state.values.displayName,en:'Brand preview · '+state.values.displayName},document);
    applyAgencyBrandingPreview(state.values.brandColor);
  }
  async function load() {
    if (!currentOwner() || state.saving || logoBlocked()) return;
    const request = ++state.request; state.readBlocked = false; state.loading = true; state.loaded = false; state.profile = null; state.values = null; state.error = ''; state.message = ''; render();
    try {
      if (!await authority(request)) return;
      await recovery.initialize();if(!current(request))return;
      const result = await client.readAgencyProfile();
      if (!current(request)) return;
      if (result.id !== owner.agencyId) throw Object.assign(new Error('El perfil no corresponde a la agencia activa.'), { status: 403 });
      if (!await authority(request)) return;
      if (!current(request)) return;
      if (await onRead(result, () => current(request)) === false) throw new Error('No se pudo cargar el perfil de la agencia.');
      if (!current(request)) return;
      const restoringConflict = Boolean(state.conflictDraft);
      state.profile = result; state.profileStale=false; state.values = state.conflictDraft ?? formValues(result.companyProfile,result.displayName); state.conflictDraft = null; state.loaded = true;
      if (restoringConflict) state.error = 'La configuración cambió. Se conservaron tus cambios; revisa la versión actual antes de volver a guardar.';
    } catch (error) {
      if (!current(request)) return;
      if ([401,403,404].includes(error?.status)) { redact(error); return; }
      state.readBlocked = true;
      state.error = error?.message || 'No se pudo cargar el perfil de la agencia.';
    } finally { if (current(request)) { state.loading = false; render(); } }
  }
  async function save(event) {
    event.preventDefault();
    if (!currentOwner() || !state.profile || state.loading || state.saving || state.profileStale || logoBlocked() || profileBlocked() || !dirty()) return;
    let payload;
    try { payload = payloadForFields(state.values, fields); }
    catch (error) { state.error = error.message; render(); return; }
    const request = ++state.request;
    state.saving = true; state.error = ''; state.message = ''; render();
    try {
      if (!await authority(request)) return;
      const updated = await recovery.send(state.profile.settingsVersion, payload);
      if (!current(request)) return;
      if (updated.id !== owner.agencyId) throw Object.assign(new Error('El perfil no corresponde a la agencia activa.'), { status: 403 });
      state.profile = updated; state.values = formValues(updated.companyProfile,updated.displayName);
      state.message = `Perfil y marca guardados para ${updated.displayName} · versión ${updated.settingsVersion}.`;
      if (await onSaved(updated, () => current(request)) === false) throw Object.assign(new Error('La configuración cambió. Se conservaron tus cambios; revisa la versión actual antes de volver a guardar.'), { status: 412 });
    } catch (error) {
      if (!current(request)) return;
      if ([401,403,404].includes(error?.status)) { redact(error); return; }
      state.error = recovery.snapshot().pending ? 'El guardado está pendiente de confirmación. Consulta o cancela el envío antes de continuar.' : 'No se pudo guardar el perfil de agencia.';
      if (error?.status === 412 && !recovery.snapshot().pending) { state.conflictDraft = { ...state.values }; state.saving = false; await load(); }
    } finally { if (current(request)) { state.saving = false; render(); } }
  }
  async function recoverProfile(cancel=false){
    if(!currentOwner()||state.loading||state.saving||logoBlocked())return;
    const request=++state.request;let activeRequest=request;state.saving=true;state.error='';state.message='';render();
    try{
      if(!await authority(request))return;
      const result=await recovery.recover(cancel);if(!current(request))return;
      if(['committed','cancelled'].includes(result.state)){
        state.conflictDraft=state.values?{...state.values}:null;state.saving=false;state.profileStale=true;const loading=load();activeRequest=state.request;await loading;
        if(current(activeRequest))state.message=result.state==='committed'?'Guardado confirmado. Revisa el perfil actual y tu borrador antes de guardar otra vez.':'Se bloqueó el envío pendiente. No se deshizo ningún cambio anterior; revisa el perfil actual.';
      }else state.error=result.state==='legacy'?'El recibo anterior no permite confirmar este guardado. No se reenviarán datos automáticamente.':'El resultado sigue sin confirmar. Cancelar sólo impide envíos futuros; no deshace cambios anteriores.';
    }catch(error){if(!current(request))return;if([401,403,404].includes(error?.status)){redact(error);return;}state.error='No se pudo confirmar el guardado. La referencia pendiente se conserva.';}
    finally{if(current(activeRequest)){state.saving=false;render();logoView?.update();}}
  }
  function recoveryControls(root){
    const s=recovery.snapshot();if(!s.pending&&!s.error&&!s.otherActive)return;
    const section=el('section','staff-agency-branding');section.dataset.agencyProfileRecovery='';
    const note=el('p','staff-agency-branding-note');note.setAttribute('role','status');
    bind(note,{es:s.pending?'Hay un guardado pendiente. No se reenviará al recargar. Consultar confirma el intento original; cancelar sólo bloquea envíos futuros y no deshace cambios.':'No se pudo verificar la recuperación del perfil. No se enviarán cambios.',en:s.pending?'A save is pending. Reloading will not send it again. Check confirms the original operation; cancel only blocks future submissions and does not undo changes.':'Profile recovery could not be verified. No changes will be sent.'},document);section.append(note);
    for(const [action,es,en,cancel]of[['lookup','Consultar guardado pendiente','Check pending save',false],['cancel','Cancelar envío pendiente','Cancel pending submission',true]]){const button=el('button','btn');button.type='button';button.dataset.agencyProfileRecoveryAction=action;bind(button,{es,en},document);button.disabled=!s.ready||!s.pending||s.error||s.otherActive||state.loading||state.saving||logoBlocked();button.addEventListener('click',()=>{if(!button.disabled)void recoverProfile(cancel);});section.append(button);}root.append(section);
  }
  function render() {
    if (!currentOwner()) return;
    const container = state.container; if (!container) return;
    const generation = ++state.renderVersion;
    const editable = () => currentOwner() && generation === state.renderVersion && !state.loading && !state.saving && !profileBlocked();
    clearAgencyBrandingPreview();
    container.querySelectorAll('input').forEach(input => { if(input.type!=='file')input.value = ''; });
    container.replaceChildren();
    
    const root = el('section', 'staff-agency-branding');
    root.dataset.staffAgencyBrandingPanel = '';
    root.append(el('p', 'staff-agency-branding-note', 'El nombre visible y el color se usan en el Portal público. Los datos de contacto permanecen internos. Los cambios se auditan; no conectan correo, dominio, pagos ni servicios externos.'));
    if (state.message) { const note = el('p', 'staff-agency-branding-message', state.message); note.setAttribute('role', 'status'); root.append(note); }
    if (state.error) { const note = el('p', 'staff-agency-branding-error', state.error); note.setAttribute('role', 'alert'); root.append(note); }
    if (state.loading && !state.loaded) { root.append(el('p', 'staff-agency-branding-note', 'Cargando datos de la agencia…')); container.append(root); return; }
    if (!state.profile || !state.values) { const retry = el('button', 'btn', 'Reintentar'); retry.type = 'button'; retry.addEventListener('click', () => void load()); root.append(retry); container.append(root); return; }
    root.append(el('p', 'staff-agency-branding-note', `${state.profile.displayName} · configuración versión ${state.profile.settingsVersion}`));
    recoveryControls(root);
    const form = document.createElement('form'); form.className = 'staff-agency-branding'; form.dataset.staffAgencyBrandingForm = '';
    const grid = el('div', 'staff-agency-branding-grid');
    for (const field of fields.filter(field => field !== 'brandColor')) {
      const label = el('label', 'staff-agency-branding-field', FIELD_LABELS[field]); const input = document.createElement('input');
      input.name = field; input.value = state.values[field]; input.maxLength = (field === 'displayName'||field === 'legalName') ? 120 : field === 'contactEmail' ? 254 : field === 'contactPhone' ? 32 : field === 'city' ? 100 : field === 'website' ? 2048 : 74;
      input.type = field === 'contactEmail' ? 'email' : field === 'contactPhone' ? 'tel' : field === 'website' ? 'url' : 'text';
      input.autocomplete = field === 'contactEmail' ? 'email' : field === 'contactPhone' ? 'tel' : field === 'city' ? 'address-level2' : 'off';
      if(field==='displayName')input.required=true;
      if (field === 'legalName' || field === 'city') input.required = false;
      if (field === 'licensedStates') { input.placeholder = 'FL, GA'; input.maxLength = 98; }
      input.disabled = state.saving; input.dataset.agencyProfileField = field;
      input.addEventListener('input', () => { if (!editable()) return; state.values[field] = input.value; syncActions(); });
      label.append(input); grid.append(label);
    }
    if (fields.includes('brandColor')) {
      const colorLabel = el('label', 'staff-agency-branding-field', FIELD_LABELS.brandColor); const colorRow = el('span', 'staff-agency-branding-color');
      const swatch = el('span', 'staff-agency-branding-preview'); swatch.dataset.agencyProfilePreview = '';
      const color = document.createElement('input'); color.type = 'color'; color.value = state.values.brandColor || '#1d1d1f'; color.setAttribute('aria-label', 'Elegir color de marca'); color.disabled = state.saving;
      const hex = document.createElement('input'); hex.type = 'text'; hex.value = state.values.brandColor; hex.maxLength = 7; hex.placeholder = '#2857C5'; hex.setAttribute('aria-label', 'Color hexadecimal de marca'); hex.disabled = state.saving;
      const clear = el('button', 'btn', 'Quitar color'); clear.type = 'button'; clear.disabled = state.saving || profileBlocked(); clear.addEventListener('click', () => { if (!editable()) return; state.values.brandColor = ''; hex.value = ''; color.value = '#1d1d1f'; applyAgencyBrandingPreview('#1d1d1f'); syncActions(); });
      color.addEventListener('input', () => { if (!editable()) return; state.values.brandColor = color.value.toUpperCase(); hex.value = state.values.brandColor; applyAgencyBrandingPreview(color.value); syncActions(); });
      hex.addEventListener('input', () => { if (!editable()) return; state.values.brandColor = hex.value; if (/^#[0-9A-Fa-f]{6}$/.test(hex.value)) { color.value = hex.value; applyAgencyBrandingPreview(hex.value); } syncActions(); });
      colorRow.append(swatch, color, hex, clear); colorLabel.append(colorRow); grid.append(colorLabel);
    }
    form.append(grid);
    const preview = el('div', 'staff-agency-branding-preview-card'); const previewSwatch = el('span', 'staff-agency-branding-swatch'); previewSwatch.dataset.agencyProfilePreview = ''; const namePreview=el('span');namePreview.dataset.agencyProfileNamePreview='';preview.append(previewSwatch,namePreview); form.append(preview);
    applyAgencyBrandingPreview(state.values.brandColor);
    const actions = el('div', 'staff-agency-branding-actions');
    const saveButton = el('button', 'btn primary', state.saving ? 'Guardando…' : 'Guardar perfil y marca'); saveButton.type = 'submit'; saveButton.dataset.agencyProfileSave = ''; saveButton.disabled = state.saving || !dirty(); actions.append(saveButton);
    const refresh=el('button','btn','Actualizar perfil');bind(refresh,{es:'Actualizar perfil',en:'Refresh profile'},document);refresh.type='button';refresh.dataset.agencyProfileRefresh='';refresh.addEventListener('click',()=>{if(!editable()||logoBlocked()||profileBlocked())return;state.conflictDraft={...state.values};void load();});actions.append(refresh);
    const reset = el('button', 'btn', 'Descartar cambios'); reset.type = 'button'; reset.dataset.agencyProfileDiscard = ''; reset.disabled = state.saving || !dirty(); reset.addEventListener('click', () => { if (!editable()||profileBlocked()) return; state.values = formValues(state.profile.companyProfile,state.profile.displayName); state.error = ''; render(); }); actions.append(reset); form.append(actions);
    form.addEventListener('submit', event => { if (!editable()) { event.preventDefault(); return; } return save(event); }); form.querySelectorAll('input').forEach((input) => input.disabled = state.saving || profileBlocked());
    const resetButton = form.querySelector('button[type=button]'); if (resetButton) resetButton.disabled = state.saving || profileBlocked() || !dirty();
    const stale=el('p','staff-agency-branding-note','La configuración cambió. Actualiza el perfil antes de guardar; se conservará tu borrador.');bind(stale,{es:'La configuración cambió. Actualiza el perfil antes de guardar; se conservará tu borrador.',en:'Configuration changed. Refresh the profile before saving; your draft will be preserved.'},document);stale.dataset.agencyProfileStale='';stale.hidden=!state.profileStale;root.append(stale,form); container.append(root);if(includeLogo)mountLogo(root);syncActions();
  }
  return Object.freeze({ mount(container) { if (!currentOwner()) return; if (!(container instanceof Element)) throw new TypeError('An agency branding host element is required.'); if (state.container && state.container !== container) state.container.replaceChildren(); state.container = container; render(); if (!state.loaded && !state.loading && !state.readBlocked) void load(); }, reload() { return load(); }, dispose });
}
