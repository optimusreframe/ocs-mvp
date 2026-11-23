import { fail } from './errors.js';
import { RETENTION_AGENCY_HOLDABLE_CLASSES } from './retention-policy.js';

const dataClasses = new Set(RETENTION_AGENCY_HOLDABLE_CLASSES);
const controlCharacters = /[\u0000-\u001f\u007f]/;

/** Validate a class-wide hold marker; this records an operator decision but never authorizes deletion. */
export function validateRetentionHold(input = {}) {
  const dataClass = input.dataClass;
  if (!dataClasses.has(dataClass)) fail('VALIDATION_ERROR', 'Unknown or platform-scoped retention data class.', 422);
  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  if (reference.length < 1 || reference.length > 160 || controlCharacters.test(reference)) {
    fail('VALIDATION_ERROR', 'Hold reference must be plain text up to 160 characters.', 422);
  }
  return { dataClass, reference };
}
