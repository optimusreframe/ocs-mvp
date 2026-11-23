export function agencyPublicNameValidationMessage(value) {
  return typeof value === 'string' && value.trim().length > 0
    ? ''
    : 'Escribe un nombre visible para la agencia.';
}
