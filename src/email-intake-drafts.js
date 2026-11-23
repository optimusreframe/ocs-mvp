import { listIntakeLinkedAttachmentDemo } from './attachment-quarantine-demo.js';
import { INCOMING_ATTACHMENT_CATEGORIES } from './email-attachment-policy.js';

export const EMAIL_INTAKE_DRAFTS_KEY = 'ocs-demo-email-intake-drafts-v1';
export const DEFAULT_EMAIL_INTAKE_SCOPE = 'demo-default';
const MAX_EMAIL_INTAKE_DRAFTS = 500;

const sourcePattern = /^(?:email|phone)-demo-[a-z0-9-]{1,48}$/;
const lossTypes = new Set(['water', 'mold', 'wind', 'hurricane', 'fire', 'other']);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const reviewStatuses = new Set(['draft', 'pending', 'approved', 'rejected', 'cancelled']);
const lockedReviewStates = new Set(['pending_review', 'approved', 'applied']);
const reviewStatusLabels = Object.freeze({
  local_draft: 'pendiente de clasificación humana',
  pending_review: 'en revisión humana',
  approved: 'aprobado · pendiente de aplicar',
  rejected: 'rechazado · editable para corregir',
  cancelled: 'cancelado · editable para reenviar',
  applied: 'aplicado · cliente y claim creados',
});

export function emailIntakeReviewStatusLabel(status) {
  return reviewStatusLabels[status] || reviewStatusLabels.local_draft;
}

function intakeReviewStatus(approval, applied = false) {
  if (!approval || approval.actionType !== 'client_claim_intake' || !reviewStatuses.has(approval.status)) return null;
  if (applied || (approval.status === 'approved' && typeof approval.claimId === 'string' && approval.claimId)) return 'applied';
  if (approval.status === 'pending' || approval.status === 'draft') return 'pending_review';
  return approval.status;
}

function readAllDrafts(storage) {
  try {
    const value = JSON.parse(storage.getItem(EMAIL_INTAKE_DRAFTS_KEY) || '[]');
    return Array.isArray(value) ? value.filter(item => item && typeof item.id === 'string' && sourcePattern.test(item.sourceMessageId)) : [];
  } catch {
    return [];
  }
}

function scopeOf(item, legacyScopeKey = DEFAULT_EMAIL_INTAKE_SCOPE) {
  return typeof item?.scopeKey === 'string' && item.scopeKey ? item.scopeKey : legacyScopeKey;
}

function readDrafts(storage, scopeKey = DEFAULT_EMAIL_INTAKE_SCOPE, legacyScopeKey = DEFAULT_EMAIL_INTAKE_SCOPE) {
  return readAllDrafts(storage).filter(item => scopeOf(item, legacyScopeKey) === scopeKey).map(item => ({ ...item, scopeKey }));
}

function writeDrafts(storage, scopeKey, drafts, legacyScopeKey = DEFAULT_EMAIL_INTAKE_SCOPE) {
  const raw = storage.getItem(EMAIL_INTAKE_DRAFTS_KEY);
  let existing = [];
  if (raw !== null) {
    try { existing = JSON.parse(raw); }
    catch { throw new Error('El almacén local de Email Intake está dañado. Restablece la demo antes de guardar.'); }
    if (!Array.isArray(existing) || existing.length > MAX_EMAIL_INTAKE_DRAFTS) throw new Error('El almacén local de Email Intake no tiene un formato válido. Restablece la demo antes de guardar.');
    const ids = new Set();
    for (const item of existing) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || !item.id.trim() || item.id.length > 200 || !sourcePattern.test(String(item.sourceMessageId || '')) || (item.scopeKey !== undefined && (typeof item.scopeKey !== 'string' || !item.scopeKey.trim() || item.scopeKey.length > 200)) || ids.has(item.id)) {
        throw new Error('El almacén local de Email Intake contiene registros inválidos. Restablece la demo antes de guardar.');
      }
      ids.add(item.id);
    }
  }
  const retained = existing.filter(item => scopeOf(item, legacyScopeKey) !== scopeKey);
  if (retained.length + drafts.length > MAX_EMAIL_INTAKE_DRAFTS) throw new Error('El máximo de borradores locales de Email Intake es 500. Elimina borradores o restablece la demo.');
  storage.setItem(EMAIL_INTAKE_DRAFTS_KEY, JSON.stringify([...retained, ...drafts.map(item => ({ ...item, scopeKey }))]));
}

export function emailIntakeRequestContextIsCurrent(expected, current) {
  return Boolean(typeof expected === 'string' && expected && expected === current);
}

function validateInput(sourceMessageId, input) {
  if (!sourcePattern.test(String(sourceMessageId || ''))) throw new Error('El mensaje de origen no pertenece a un fixture local.');
  const fields = {
    displayName: String(input.displayName || '').trim(),
    email: String(input.email || '').trim().toLowerCase(),
    phone: String(input.phone || '').trim(),
    addressLine1: String(input.addressLine1 || '').trim(),
    city: String(input.city || '').trim(),
    region: String(input.region || '').trim().toUpperCase(),
    postalCode: String(input.postalCode || '').trim(),
    lossType: String(input.lossType || ''),
    lossDate: String(input.lossDate || ''),
    mortgageLenderName: String(input.mortgageLenderName || '').trim(),
    mortgageLoanStatus: String(input.mortgageLoanStatus || 'unknown'),
    mortgageEscrowStatus: String(input.mortgageEscrowStatus || 'unknown'),
    mortgageLastVerifiedOn: String(input.mortgageLastVerifiedOn || ''),
  };
  if (!fields.displayName || fields.displayName.length > 200) throw new Error('Escribe el nombre ficticio del cliente (máximo 200 caracteres).');
  if (fields.email && (fields.email.length > 254 || !emailPattern.test(fields.email))) throw new Error('Revisa el formato del email de ejemplo.');
  if (fields.phone.length > 40) throw new Error('El teléfono de ejemplo supera 40 caracteres.');
  if (!fields.addressLine1 || fields.addressLine1.length > 200) throw new Error('La dirección ficticia es obligatoria (máximo 200 caracteres).');
  if (!fields.city || fields.city.length > 100) throw new Error('La ciudad es obligatoria (máximo 100 caracteres).');
  if (!/^[A-Z]{2}$/.test(fields.region)) throw new Error('Usa un código de estado de dos letras.');
  if (!fields.postalCode || fields.postalCode.length > 16) throw new Error('El ZIP ficticio es obligatorio (máximo 16 caracteres).');
  if (!lossTypes.has(fields.lossType)) throw new Error('Selecciona un tipo de pérdida válido.');
  if(fields.mortgageLenderName.length>160)throw new Error('El prestamista ficticio supera 160 caracteres.');
  if(!['active','paid_off','unknown'].includes(fields.mortgageLoanStatus))throw new Error('Selecciona un estado de hipoteca válido.');
  if(!['escrowed','not_escrowed','unknown'].includes(fields.mortgageEscrowStatus))throw new Error('Selecciona un estado de escrow válido.');
  if(fields.mortgageLastVerifiedOn&&!/^\d{4}-\d{2}-\d{2}$/.test(fields.mortgageLastVerifiedOn))throw new Error('La fecha de verificación hipotecaria no es válida.');
  const lossDateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fields.lossDate);
  if (!lossDateParts) throw new Error('Selecciona una fecha válida.');
  const [, yearText, monthText, dayText] = lossDateParts;
  const year = Number(yearText); const month = Number(monthText); const day = Number(dayText);
  const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, isLeapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1]) throw new Error('Selecciona una fecha válida.');
  return fields;
}

export function listEmailIntakeDrafts(storage = globalThis.localStorage, scopeKey = DEFAULT_EMAIL_INTAKE_SCOPE, legacyScopeKey = DEFAULT_EMAIL_INTAKE_SCOPE) {
  return readDrafts(storage, scopeKey, legacyScopeKey).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export function findEmailIntakeDraft(sourceMessageId, storage = globalThis.localStorage, scopeKey = DEFAULT_EMAIL_INTAKE_SCOPE, legacyScopeKey = DEFAULT_EMAIL_INTAKE_SCOPE) {
  return readDrafts(storage, scopeKey, legacyScopeKey).find(item => item.sourceMessageId === sourceMessageId) || null;
}

export function saveEmailIntakeDraft({ sourceMessageId, sourceTitle, fields, id = '', storage = globalThis.localStorage, scopeKey = DEFAULT_EMAIL_INTAKE_SCOPE, legacyScopeKey = DEFAULT_EMAIL_INTAKE_SCOPE, now = () => new Date().toISOString(), makeId = () => globalThis.crypto?.randomUUID?.() || `intake-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }) {
  const validated = validateInput(sourceMessageId, fields);
  const drafts = readDrafts(storage, scopeKey, legacyScopeKey);
  const current = id ? drafts.find(item => item.id === id) : null;
  if (id && !current) throw new Error('El borrador ya no existe; actualiza la vista.');
  if (lockedReviewStates.has(current?.reviewStatus)) throw new Error('El borrador está en revisión o ya fue aplicado y no se puede editar.');
  const duplicate = drafts.find(item => item.sourceMessageId === sourceMessageId && item.id !== id);
  if (duplicate) throw new Error('Este mensaje ya tiene un borrador de cliente y claim.');
  const timestamp = now();
  const record = {
    id: current?.id || makeId(),
    scopeKey,
    sourceMessageId,
    sourceTitle: String(sourceTitle || current?.sourceTitle || 'Email sintético').slice(0, 200),
    fields: validated,
    status: 'pending_classification',
    reviewStatus: current?.reviewStatus || 'local_draft',
    ...(current?.approvalId && current?.reviewStatus === 'pending_review' ? { approvalId: current.approvalId } : {}),
    version: (current?.version || 0) + 1,
    createdAt: current?.createdAt || timestamp,
    updatedAt: timestamp,
  };
  writeDrafts(storage, scopeKey, [...drafts.filter(item => item.id !== record.id), record], legacyScopeKey);
  return record;
}

export function linkEmailIntakeApproval(id, approvalId, storage = globalThis.localStorage, scopeKey = DEFAULT_EMAIL_INTAKE_SCOPE, legacyScopeKey = DEFAULT_EMAIL_INTAKE_SCOPE) {
  if (typeof approvalId !== 'string' || !approvalId) throw new Error('La propuesta de revisión no tiene un ID válido.');
  const drafts = readDrafts(storage, scopeKey, legacyScopeKey); const current = drafts.find(item => item.id === id);
  if (!current) throw new Error('El borrador local ya no existe.');
  if (current.approvalId === approvalId) return current;
  if (current.approvalId && !['rejected', 'cancelled'].includes(current.reviewStatus)) throw new Error('El borrador ya está vinculado a una revisión activa.');
  const updated = { ...current, approvalId, approvalStatus: 'pending', reviewStatus: 'pending_review', version: current.version + 1, updatedAt: new Date().toISOString() };
  writeDrafts(storage, scopeKey, drafts.map(item => item.id === id ? updated : item), legacyScopeKey);
  return updated;
}

export function syncEmailIntakeApproval(id, approval, { applied = false, storage = globalThis.localStorage, scopeKey = DEFAULT_EMAIL_INTAKE_SCOPE, legacyScopeKey = DEFAULT_EMAIL_INTAKE_SCOPE, now = () => new Date().toISOString() } = {}) {
  const drafts = readDrafts(storage, scopeKey, legacyScopeKey);
  const current = drafts.find(item => item.id === id);
  if (!current || !current.approvalId || current.approvalId !== approval?.id || approval.preview?.sourceMessageId !== current.sourceMessageId) return null;
  const reviewStatus = intakeReviewStatus(approval, applied);
  if (!reviewStatus) return null;
  const appliedClaimId = reviewStatus === 'applied' ? approval.claimId || current.appliedClaimId : current.appliedClaimId;
  if (current.reviewStatus === reviewStatus && current.approvalStatus === approval.status && current.appliedClaimId === appliedClaimId) return current;
  const next = { ...current, reviewStatus, approvalStatus: approval.status,
    ...(appliedClaimId ? { appliedClaimId } : {}),
    version: current.version + 1, updatedAt: now() };
  writeDrafts(storage, scopeKey, drafts.map(item => item.id === id ? next : item), legacyScopeKey);
  return next;
}

export function deleteEmailIntakeDraft(id, storage = globalThis.localStorage, scopeKey = DEFAULT_EMAIL_INTAKE_SCOPE, legacyScopeKey = DEFAULT_EMAIL_INTAKE_SCOPE) {
  const drafts = readDrafts(storage, scopeKey, legacyScopeKey);
  const current = drafts.find(item => item.id === id);
  if (lockedReviewStates.has(current?.reviewStatus)) throw new Error('El borrador está en revisión o ya fue aplicado y no se puede eliminar.');
  const next = drafts.filter(item => item.id !== id);
  if (next.length === drafts.length) return false;
  writeDrafts(storage, scopeKey, next, legacyScopeKey);
  return true;
}

const sampleFields = {
  displayName: 'Jordan Sample',
  email: 'jordan.sample@example.invalid',
  phone: '(407) 555-0164',
  addressLine1: '418 Demo Lakeview Road',
  city: 'Winter Park',
  region: 'FL',
  postalCode: '32789',
  lossType: 'water',
  lossDate: '2026-10-17',
};

export function mountEmailIntakeDrafts({ document = globalThis.document, storage = globalThis.localStorage, scopeKey = () => DEFAULT_EMAIL_INTAKE_SCOPE, contextKey = () => 'email-intake-default-context', legacyScopeKey = DEFAULT_EMAIL_INTAKE_SCOPE, toast = () => {}, translateText = value => value, confirmDelete = message => globalThis.confirm(message), submitReview = async () => {}, openReview = () => {}, openAppliedClaim = () => {}, loadApproval = async () => null, canSubmitReview = () => true } = {}) {
  const activeScope = () => {
    const value = typeof scopeKey === 'function' ? scopeKey() : scopeKey;
    return typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_EMAIL_INTAKE_SCOPE;
  };
  const legacyScope = () => typeof legacyScopeKey === 'function' ? legacyScopeKey() : legacyScopeKey;
  const activeContext = () => { const value = typeof contextKey === 'function' ? contextKey() : contextKey; return typeof value === 'string' && value ? value : ''; };
  const listScoped = (scope = activeScope()) => listEmailIntakeDrafts(storage, scope, legacyScope());
  const findScoped = (sourceMessageId, scope = activeScope()) => findEmailIntakeDraft(sourceMessageId, storage, scope, legacyScope());
  if (!document) return { render() {}, hasDraft: () => false };
  const dialog = document.createElement('dialog');
  dialog.className = 'email-intake-dialog';
  dialog.setAttribute('aria-labelledby', 'email-intake-title');
  const heading = document.createElement('h2');
  heading.id = 'email-intake-title';
  const note = document.createElement('p');
  note.className = 'module-note';
  const form = document.createElement('form');
  form.noValidate = false;
  const status = document.createElement('p');
  status.className = 'smalltxt';
  status.setAttribute('role', 'status');
  const current = { id: '', sourceMessageId: '', sourceTitle: '', scopeKey: '', readOnly: false };
  const approvalRefreshes = new Map();
  const controls = new Map();
  const field = (name, labelText, { type = 'text', required = false, maxLength = 200, placeholder = '' } = {}) => {
    const label = document.createElement('label'); label.className = 'field'; label.append(document.createTextNode(labelText));
    const input = document.createElement('input'); input.name = name; input.type = type; input.required = required; input.maxLength = maxLength; input.placeholder = placeholder; input.autocomplete = 'off';
    label.append(input); controls.set(name, input); return label;
  };
  const selectField = (name, labelText, options, required = true) => {
    const label = document.createElement('label'); label.className = 'field'; label.append(document.createTextNode(labelText));
    const select = document.createElement('select'); select.name = name; select.required = required;
    for (const [value, labelTextOption] of options) { const option = document.createElement('option'); option.value = value; option.textContent = labelTextOption; select.append(option); }
    label.append(select); controls.set(name, select); return label;
  };
  form.className = 'email-intake-form';
  form.append(field('displayName', 'Nombre ficticio del cliente *', { required: true, placeholder: 'Ej.: Jordan Sample' }));
  form.append(field('email', 'Email sintético', { type: 'email', maxLength: 254, placeholder: 'nombre@example.invalid' }));
  form.append(field('phone', 'Teléfono sintético', { maxLength: 40, placeholder: '(407) 555-0100' }));
  form.append(field('addressLine1', 'Dirección ficticia *', { required: true, placeholder: '418 Demo Lakeview Road' }));
  form.append(field('city', 'Ciudad *', { required: true, maxLength: 100, placeholder: 'Winter Park' }));
  form.append(field('region', 'Estado · dos letras *', { required: true, maxLength: 2, placeholder: 'FL' }));
  form.append(field('postalCode', 'ZIP ficticio *', { required: true, maxLength: 16, placeholder: '32789' }));
  form.append(selectField('lossType', 'Tipo de pérdida *', [['water','Agua'],['mold','Moho'],['wind','Viento'],['hurricane','Huracán'],['fire','Incendio'],['other','Otro']]));
  form.append(field('lossDate', 'Fecha de pérdida *', { type: 'date', required: true, maxLength: 10 }));
  form.append(field('mortgageLenderName','Prestamista hipotecario ficticio',{maxLength:160,placeholder:'Opcional · nombre de ejemplo'}));
  form.append(selectField('mortgageLoanStatus','Estado de hipoteca',[['unknown','No confirmado'],['active','Hipoteca activa'],['paid_off','Hipoteca pagada']],false));
  form.append(selectField('mortgageEscrowStatus','Estado escrow',[['unknown','No confirmado'],['escrowed','Incluido'],['not_escrowed','No incluido']],false));
  form.append(field('mortgageLastVerifiedOn','Última verificación de hipoteca',{type:'date',maxLength:10}));
  const actions = document.createElement('div'); actions.className = 'row mt email-intake-draft-actions';
  const close = document.createElement('button'); close.type = 'button'; close.className = 'btn'; close.textContent = 'Cerrar'; close.addEventListener('click', () => dialog.close());
  const save = document.createElement('button'); save.type = 'submit'; save.className = 'btn primary'; save.dataset.emailIntakeSave = ''; save.textContent = 'Guardar borrador local';
  actions.append(close, save); form.append(status, actions); dialog.append(heading, note, form); document.body.append(dialog);

  function setForm(record) {
    for (const [name, input] of controls) input.value = record?.fields?.[name] ?? '';
    status.textContent = record?.id ? translateText(`Borrador ${record.id.slice(0, 12)} · v${record.version} · ${{local_draft:'pendiente de clasificación humana',pending_review:'en revisión humana',approved:'aprobado · pendiente de aplicar',rejected:'rechazado · editable para corregir',cancelled:'cancelado · editable para reenviar',applied:'aplicado · cliente y claim creados'}[record.reviewStatus] || 'pendiente de clasificación humana'}.`) : translateText('Los valores sugeridos son inventados para esta demo y no se extrajeron de ningún email real.');
    for (const input of controls.values()) input.disabled = current.readOnly;
    save.hidden = current.readOnly;
  }
  function openForm({ sourceMessageId, sourceTitle, record = null, readOnly = false }) {
    current.id = record?.id || ''; current.sourceMessageId = record?.sourceMessageId || sourceMessageId; current.sourceTitle = record?.sourceTitle || sourceTitle || 'Email sintético'; current.scopeKey = activeScope(); current.readOnly = readOnly;
    heading.textContent = readOnly ? 'Borrador de cliente + claim · demo' : record ? 'Editar borrador de cliente + claim' : 'Nuevo borrador de cliente + claim';
    note.textContent = translateText(`Origen: ${current.sourceTitle} · fixture sintético ${current.sourceMessageId}. Solo se guardará un borrador local; no se crea cliente/claim y no se contacta ningún servicio.`);
    setForm(record || { fields: sourceMessageId === 'email-demo-new-lead-form' ? sampleFields : {} });
    if (!dialog.open) dialog.showModal();
  }

  function render() {
    const screen = document.getElementById('email'); const phoneScreen = document.getElementById('phone');
    const renderedScope = activeScope();
    screen?.querySelector('.email-intake-drafts')?.remove(); phoneScreen?.querySelector('.phone-intake-drafts')?.remove();
    screen?.querySelectorAll('.mailcontent [data-email-intake-create]').forEach(node => node.remove());
    phoneScreen?.querySelectorAll('[data-phone-intake-create]').forEach(node => node.remove());
    const drafts = listScoped(renderedScope);
    for (const row of screen?.querySelectorAll('.mailthread[data-email-source-id]') || []) {
      const item = findScoped(row.dataset.emailSourceId, renderedScope);
      let badge = row.querySelector('[data-email-intake-status]');
      if (!item) { badge?.remove(); continue; }
      if (!badge) { badge = document.createElement('small'); badge.dataset.emailIntakeStatus = ''; row.append(badge); }
      badge.textContent = translateText(`Estado de intake · ${emailIntakeReviewStatusLabel(item.reviewStatus)} · DEMO`);
    }
    const panel = document.createElement('section'); panel.className = 'card email-intake-drafts phone-intake-drafts'; panel.setAttribute('aria-labelledby', 'email-intake-drafts-title');
    const top = document.createElement('div'); top.className = 'cardhead'; const title = document.createElement('h2'); title.id = 'email-intake-drafts-title'; title.className = 'cardtitle'; title.textContent = 'Borradores de cliente + claim sin coincidencia';
    const badge = document.createElement('span'); badge.className = 'pill blue'; badge.textContent = translateText(`${drafts.length} registro(s) · DEMO local`); top.append(title, badge); panel.append(top);
    const desc = document.createElement('p'); desc.className = 'smalltxt'; desc.textContent = 'Los datos son inventados y requieren clasificación humana. Guardar aquí no crea un cliente ni un expediente real.'; panel.append(desc);
    if (!drafts.length) { const empty = document.createElement('p'); empty.className = 'smalltxt'; empty.textContent = 'No hay borradores de intake locales.'; panel.append(empty); }
    for (const item of drafts) {
      const row = document.createElement('article'); row.className = 'record-row';
      const copy = document.createElement('div'); const name = document.createElement('strong'); name.textContent = item.fields.displayName;
      const detail = document.createElement('p'); detail.className = 'smalltxt'; detail.textContent = translateText(`${item.sourceTitle} · ${item.fields.city}, ${item.fields.region} ${item.fields.postalCode} · ${item.fields.lossType} · ${emailIntakeReviewStatusLabel(item.reviewStatus)}`);
      copy.append(name, detail); const actions = document.createElement('div'); actions.className = 'actions';
      const linkedAttachments=listIntakeLinkedAttachmentDemo(item.id,storage,activeScope());
      if(linkedAttachments.length){const attachmentNote=document.createElement('p');attachmentNote.className='smalltxt';attachmentNote.textContent=`Adjuntos ficticios vinculados: ${linkedAttachments.map(attachment=>`${attachment.fileName} · ${INCOMING_ATTACHMENT_CATEGORIES[attachment.category]?.label||'Demo category'}`).join('; ')} · solo metadatos, sin archivo ni asociación real.`;copy.append(attachmentNote)}
      const view=document.createElement('button');view.type='button';view.className='btn sm';view.dataset.emailIntakeAction='view';view.dataset.emailIntakeId=item.id;view.textContent='Ver';actions.append(view);
      if(!lockedReviewStates.has(item.reviewStatus))for(const [label,action] of [['Editar','edit'],['Eliminar','delete']]){const button=document.createElement('button');button.type='button';button.className=`btn sm${action==='delete'?' danger':''}`;button.dataset.emailIntakeAction=action;button.dataset.emailIntakeId=item.id;button.textContent=label;actions.append(button)}
      const emailBacked=item.sourceMessageId.startsWith('email-demo-');const review=document.createElement('button');review.type='button';review.className='btn sm primary';review.dataset.emailIntakeAction=item.reviewStatus==='applied'?'open-claim':'submit';review.dataset.emailIntakeId=item.id;
      review.textContent=translateText(!emailBacked?'SMS · solo borrador local':item.reviewStatus==='pending_review'||item.reviewStatus==='approved'?'Abrir revisión':item.reviewStatus==='applied'?'Abrir expediente':canSubmitReview()?item.reviewStatus==='rejected'||item.reviewStatus==='cancelled'?'Reenviar a revisión':'Enviar a revisión':'Revisión API local no disponible');
      review.disabled=!emailBacked||(!canSubmitReview()&&item.reviewStatus!=='applied');if(!emailBacked)review.title='La aplicación backend de intake está limitada a emails sintéticos; el borrador SMS permanece local.';else if(!canSubmitReview()&&item.reviewStatus!=='applied')review.title='El flujo API de revisión funciona solo en desarrollo local y requiere permisos approvals.write.';actions.append(review);
      row.append(copy, actions); panel.append(row);
    }
    const phoneIsActive = phoneScreen?.classList.contains('active');
    if (phoneIsActive && phoneScreen) {
      const phoneTable = phoneScreen.querySelector('.tablewrap'); if (phoneTable) phoneTable.after(panel); else phoneScreen.append(panel);
    } else if (screen) {
      const mailColumns = screen.querySelector('.mailcols');
      if (mailColumns) mailColumns.after(panel); else screen.append(panel);
    }
    const unmatched = screen?.querySelector('.mailcontent [data-email-classify]');
    if (unmatched && !screen.querySelector('.mailcontent [data-email-intake-create]')) {
      const existing = findScoped(unmatched.dataset.sourceMessageId, renderedScope);const create = document.createElement('button'); create.type = 'button'; create.className = 'btn sm'; create.dataset.emailIntakeCreate = ''; create.dataset.sourceMessageId = unmatched.dataset.sourceMessageId; create.dataset.sourceTitle = unmatched.dataset.messageTitle; create.textContent = existing ? 'Borrador cliente + claim creado · demo' : 'Crear borrador cliente + claim'; create.disabled = Boolean(existing); unmatched.after(create);
    }
    const phoneRow = phoneScreen?.querySelector('tr[data-phone-id="phone-demo-sms-unmatched"]');
    if (phoneRow && /unmatched|review/i.test(phoneRow.cells[3]?.textContent + ' ' + phoneRow.cells[6]?.textContent)) {
      const sourceMessageId = phoneRow.dataset.phoneId;
      const existing = findScoped(sourceMessageId, renderedScope);const create = document.createElement('button'); create.type = 'button'; create.className = 'btn sm'; create.dataset.phoneIntakeCreate = ''; create.dataset.sourceMessageId = sourceMessageId; create.dataset.sourceTitle = 'SMS entrante de número sin coincidencia · fixture sintético'; create.textContent = existing ? 'Borrador cliente + claim creado · demo' : 'Crear borrador cliente + claim'; create.disabled = Boolean(existing); phoneRow.cells[7]?.append(document.createTextNode(' '), create);
    }
    renderDashboard();
  }

  function renderDashboard() {
    const grid = document.querySelector('#dashboard .dashboardgrid'); if (!grid) return;
    grid.querySelector('[data-email-intake-dashboard]')?.remove();
    const drafts = listScoped();
    const pendingClassification = drafts.filter(item => ['local_draft', 'rejected', 'cancelled'].includes(item.reviewStatus)).length;
    const pendingReview = drafts.filter(item => item.reviewStatus === 'pending_review').length;
    const approvedForApply = drafts.filter(item => item.reviewStatus === 'approved').length;
    if (!pendingClassification && !pendingReview && !approvedForApply) return;
    const card = document.createElement('section'); card.className = 'card'; card.dataset.emailIntakeDashboard = ''; card.setAttribute('aria-labelledby', 'email-intake-dashboard-title');
    const title = document.createElement('h2'); title.id = 'email-intake-dashboard-title'; title.className = 'cardtitle'; title.textContent = translateText('Entradas pendientes');
    const detail = document.createElement('p'); detail.className = 'smalltxt'; detail.textContent = translateText(`${pendingClassification} por clasificar o corregir · ${pendingReview} en revisión humana · ${approvedForApply} aprobados por aplicar.`);
    const button = document.createElement('button'); button.type = 'button'; button.className = 'btn sm'; button.dataset.emailIntakeOpen = ''; button.textContent = 'Abrir inbox y revisar';
    card.append(title, detail, button); grid.prepend(card);
  }

  async function refreshReviewStatuses() {
    const requestedScope = activeScope();
    const requestedContext = activeContext();
    if (!requestedContext) return false;
    const refreshKey = `${requestedScope}\u0000${requestedContext}`;
    if (approvalRefreshes.has(refreshKey)) return approvalRefreshes.get(refreshKey);
    const isCurrent = () => activeScope() === requestedScope && emailIntakeRequestContextIsCurrent(requestedContext, activeContext());
    const refresh = (async () => {
      let changed = false;
      for (const draft of listScoped(requestedScope).filter(item => item.approvalId)) {
        if (!isCurrent()) return false;
        try {
          const approval = await loadApproval(draft.approvalId);
          if (!isCurrent()) return false;
          const updated = syncEmailIntakeApproval(draft.id, approval, { storage, scopeKey: requestedScope, legacyScopeKey: legacyScope() });
          if (updated && (updated.reviewStatus !== draft.reviewStatus || updated.approvalStatus !== draft.approvalStatus || updated.appliedClaimId !== draft.appliedClaimId)) changed = true;
        } catch { /* Keep the last local status when the scoped approval is temporarily unavailable. */ }
      }
      if (changed) { render(); renderDashboard(); }
      return changed;
    })();
    approvalRefreshes.set(refreshKey, refresh);
    try { return await refresh; }
    finally { if (approvalRefreshes.get(refreshKey) === refresh) approvalRefreshes.delete(refreshKey); }
  }

  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-email-intake-open]'); if (!button) return;
    event.preventDefault(); event.stopImmediatePropagation(); globalThis.go?.('email');
  }, true);

  document.addEventListener('click', event => {
    const create = event.target.closest?.('[data-email-intake-create], [data-phone-intake-create]');
    const action = event.target.closest?.('[data-email-intake-action]');
    if (!create && !action) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (create) { openForm({ sourceMessageId: create.dataset.sourceMessageId, sourceTitle: create.dataset.sourceTitle }); return; }
    const actionScope = activeScope();const record = listScoped(actionScope).find(item => item.id === action.dataset.emailIntakeId); if (!record) return;
    if(action.dataset.emailIntakeAction==='submit'){if(record.reviewStatus==='pending_review'||record.reviewStatus==='approved'){openReview(record.approvalId);return}action.disabled=true;Promise.resolve(submitReview(record)).catch(error=>toast(`No se envió a revisión: ${error.message}`)).finally(()=>{action.disabled=false;render()});return}
    if(action.dataset.emailIntakeAction==='open-claim'){if(record.reviewStatus==='applied'&&record.appliedClaimId)openAppliedClaim(record.appliedClaimId);else toast(translateText('El expediente aplicado no está disponible en este navegador.'));return}
    if (action.dataset.emailIntakeAction === 'delete') {
      if (!confirmDelete(`¿Eliminar el borrador local de “${record.fields.displayName}”? No se afectará ningún cliente ni servicio externo.`)) return;
      deleteEmailIntakeDraft(record.id, storage, actionScope, legacyScope()); render(); toast(translateText('Borrador local eliminado. No se modificó ningún cliente/claim.')); return;
    }
    openForm({ record, readOnly: action.dataset.emailIntakeAction === 'view' });
  }, true);
  form.addEventListener('submit', event => {
    event.preventDefault(); if (!form.reportValidity()) return;
    try {
      const fields = Object.fromEntries([...controls].map(([name, input]) => [name, input.value]));
      if (current.scopeKey !== activeScope()) { status.textContent = 'La agencia cambió mientras el formulario estaba abierto. Cierra y vuelve a abrirlo en la agencia actual.'; status.setAttribute('role', 'alert'); return; }
      const record = saveEmailIntakeDraft({ sourceMessageId: current.sourceMessageId, sourceTitle: current.sourceTitle, fields, id: current.id, storage, scopeKey: current.scopeKey, legacyScopeKey: legacyScope() });
      dialog.close(); render(); toast(translateText(`Borrador local guardado · ${record.fields.displayName} · pendiente de clasificación · sin cliente/claim real.`));
    } catch (error) { status.textContent = translateText(error.message); status.setAttribute('role', 'alert'); }
  });
  return { render, renderDashboard, refreshReviewStatuses, list: () => listScoped(), hasDraft: sourceMessageId => Boolean(findScoped(sourceMessageId)), get: sourceMessageId => findScoped(sourceMessageId), openForSource: (sourceMessageId, sourceTitle) => { if (!sourcePattern.test(String(sourceMessageId || ''))) return false; const existing=findScoped(sourceMessageId);openForm(existing?{record:existing,readOnly:lockedReviewStates.has(existing.reviewStatus)}:{sourceMessageId,sourceTitle});return true; }, linkApproval: (id, approvalId) => linkEmailIntakeApproval(id, approvalId, storage, activeScope(), legacyScope()), syncApproval: (id, approval, options) => syncEmailIntakeApproval(id, approval, { ...options, storage, scopeKey: activeScope(), legacyScopeKey: legacyScope() }) };
}
