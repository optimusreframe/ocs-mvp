export const DEMO_PORTAL_APPOINTMENT_ID = 'inspection-follow-up-demo';
const MAX_REASON_LENGTH = 300;

export function latestPortalAppointmentEvent(events, claimId, appointmentId = DEMO_PORTAL_APPOINTMENT_ID) {
  if (!Array.isArray(events) || typeof claimId !== 'string' || !claimId.trim()) return null;
  const matches = events.flatMap((event, index) => event?.appointmentId === appointmentId && event.relatedClaim === claimId
    ? [{ event, index, timestamp: Date.parse(event.updatedAt || event.createdAt || '') }]
    : []);
  matches.sort((left, right) => {
    const leftTime = Number.isFinite(left.timestamp) ? left.timestamp : Number.NEGATIVE_INFINITY;
    const rightTime = Number.isFinite(right.timestamp) ? right.timestamp : Number.NEGATIVE_INFINITY;
    return rightTime - leftTime || left.index - right.index;
  });
  return matches[0]?.event || null;
}

function isValidLocalDateTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const [date, time] = value.split('T');
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day, hour, minute));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day
    && parsed.getUTCHours() === hour
    && parsed.getUTCMinutes() === minute;
}

export function isValidPortalRescheduleDateInput(value, { minimum = '', now = Date.now() } = {}) {
  if (!isValidLocalDateTime(value) || (minimum && value < minimum)) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && timestamp > now;
}

export function renderPortalAppointmentState({ portal, events, claimId, language = 'es', translateText = value => value } = {}) {
  if (!portal || typeof portal.querySelectorAll !== 'function') return;
  const latest = latestPortalAppointmentEvent(events, claimId);
  portal.querySelectorAll('[data-portal-appointment-confirm]').forEach(button => {
    const confirmed = latest?.status === 'Confirmada · demo';
    const pending = latest?.status === 'Pendiente de revisión · demo';
    button.disabled = Boolean(confirmed || pending);
    button.textContent = confirmed ? 'Confirmed · demo' : pending ? 'Request pending · demo' : 'Confirm';
  });
  portal.querySelectorAll('[data-portal-appointment-status]').forEach(status => {
    status.textContent = latest ? translateText(latest.status, language) : '';
    status.hidden = !latest;
  });
}

export function openPortalRescheduleDialog({ document = globalThis.document, language = 'es', translateText = value => value, setModalPrimaryActionVisible = () => {} } = {}) {
  if (!document) return false;
  const backdrop = document.getElementById('modalback'); const body = document.getElementById('modalBody');
  document.getElementById('modalTitle').textContent = 'Request a new appointment time';
  document.getElementById('modalDesc').textContent = 'Local request awaiting agency review. No one is contacted and no real calendar is changed.';
  body.replaceChildren();
  const dateLabel = document.createElement('label'); dateLabel.className = 'field'; dateLabel.textContent = 'Preferred date and time';
  const date = document.createElement('input'); date.type = 'datetime-local'; date.name = 'requestedAt'; date.required = true;
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000); date.min = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000).toISOString().slice(0, 16); dateLabel.append(date);
  const reasonLabel = document.createElement('label'); reasonLabel.className = 'field'; reasonLabel.textContent = 'Reason for the change';
  const reason = document.createElement('textarea'); reason.name = 'reason'; reason.required = true; reason.maxLength = 300; reason.rows = 3; reason.placeholder = 'Tell the agency what time works better.'; reasonLabel.append(reason);
  const validateDate = () => {
    date.setCustomValidity(isValidPortalRescheduleDateInput(date.value, { minimum: date.min, now: Date.now() }) ? '' : translateText('Choose a valid future date and time.', language));
  };
  const validateReason = () => {
    const invalid = !reason.value.trim() ? 'Enter a reason for the change.' : reason.value.trim().length > 300 ? 'Keep the reason to 300 characters or fewer.' : '';
    reason.setCustomValidity(invalid ? translateText(invalid, language) : '');
  };
  date.addEventListener('input', validateDate); date.addEventListener('change', validateDate); reason.addEventListener('input', validateReason); validateDate(); validateReason();
  body.append(dateLabel, reasonLabel); body.dataset.formAction = 'portal-appointment-reschedule'; delete body.dataset.editId;
  setModalPrimaryActionVisible(true); const confirm = backdrop.querySelector('[data-action="modal-confirm"]'); confirm.textContent = 'Submit demo request'; confirm.disabled = false; backdrop.classList.add('show'); date.focus();
  return true;
}

export function createPortalAppointmentRecord({ id, claimId, action, createdAt, requestedAt = '', reason = '' }) {
  if (typeof id !== 'string' || !id.trim() || typeof claimId !== 'string' || !claimId.trim()
      || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) {
    throw new Error('La cita demo necesita ID, claim y fecha de registro válidos.');
  }

  if (action === 'confirm') {
    return {
      id,
      appointmentId: DEMO_PORTAL_APPOINTMENT_ID,
      title: 'Confirmar inspección de propiedad',
      type: 'Cita',
      relatedClaim: claimId,
      origin: 'customer_portal',
      status: 'Confirmada · demo',
      createdAt,
      updatedAt: createdAt,
    };
  }

  if (action === 'reschedule') {
    if (!isValidLocalDateTime(requestedAt) || Date.parse(requestedAt) <= Date.parse(createdAt)) {
      throw new Error('Selecciona una fecha y hora futuras válidas para solicitar el cambio.');
    }
    if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > MAX_REASON_LENGTH) {
      throw new Error(`Explica el cambio con entre 1 y ${MAX_REASON_LENGTH} caracteres.`);
    }
    return {
      id,
      appointmentId: DEMO_PORTAL_APPOINTMENT_ID,
      title: 'Solicitud de cambio de inspección',
      type: 'Cambio de cita',
      relatedClaim: claimId,
      origin: 'customer_portal',
      status: 'Pendiente de revisión · demo',
      requestedAt,
      reason: reason.trim(),
      createdAt,
      updatedAt: createdAt,
    };
  }

  throw new Error('La acción de cita no es válida.');
}
