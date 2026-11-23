const LOAN_STATUSES = new Set(['active', 'paid_off', 'unknown']);
const ESCROW_STATUSES = new Set(['escrowed', 'not_escrowed', 'unknown']);

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Normalize the optional mortgage section of the manual claim onboarding form. */
export function normalizeClaimCreateMortgage(values = {}) {
  const lenderName = String(values.lenderName ?? '').trim();
  const loanStatus = String(values.loanStatus ?? 'unknown');
  const escrowStatus = String(values.escrowStatus ?? 'unknown');
  const lastVerifiedOn = String(values.lastVerifiedOn ?? '').trim();
  if (!lenderName) {
    if (loanStatus !== 'unknown' || escrowStatus !== 'unknown' || lastVerifiedOn) {
      throw new TypeError('Indica la entidad hipotecaria o deja en blanco los datos de la hipoteca.');
    }
    return null;
  }
  if (lenderName.length > 160 || /[\u0000-\u001f\u007f]/u.test(lenderName)) {
    throw new TypeError('La entidad hipotecaria debe tener hasta 160 caracteres válidos.');
  }
  if (!LOAN_STATUSES.has(loanStatus) || !ESCROW_STATUSES.has(escrowStatus)) {
    throw new TypeError('Selecciona un estado hipotecario válido.');
  }
  if (lastVerifiedOn && !validDate(lastVerifiedOn)) {
    throw new TypeError('La fecha de verificación hipotecaria no es válida.');
  }
  return Object.freeze({ lenderName, loanStatus, escrowStatus, lastVerifiedOn: lastVerifiedOn || null });
}
