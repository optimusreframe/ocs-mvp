const messages = new Map([
  [400, 'La solicitud no es válida. Revisa los campos e inténtalo de nuevo.'],
  [401, 'La sesión local no está disponible. Vuelve a identificarte en la demo.'],
  [403, 'Este rol demo no tiene permiso para completar esta acción.'],
  [404, 'Sin acceso o registro fuera del scope del rol demo.'],
  [409, 'La información cambió o existe un conflicto. Actualiza la vista e inténtalo de nuevo.'],
  [412, 'La información cambió en otra vista. Actualiza antes de volver a intentarlo.'],
  [422, 'La solicitud no pasó la validación. Revisa los campos e inténtalo de nuevo.'],
  [429, 'Se alcanzó el límite temporal de la demo. Espera un momento e inténtalo de nuevo.'],
  [503, 'La función local no está disponible en este momento.'],
]);

/** Map HTTP status to a fixed UI message without reflecting server response content. */
export function localApiErrorMessage(status) {
  const fixedMessage = messages.get(status);
  if (fixedMessage) return fixedMessage;
  if (Number.isInteger(status) && status >= 500 && status <= 599) {
    return 'El servicio local no pudo completar la solicitud. Revisa la conexión e inténtalo de nuevo.';
  }
  return `La API local respondió con estado ${Number.isInteger(status) ? status : 'desconocido'}.`;
}
