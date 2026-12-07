const UI_TRANSLATIONS = Object.freeze([
  ['Rol de agencia', 'Agency role'], ['Seleccionar rol para política de acceso', 'Select a role for the access policy'],
  ['Alcance de clientes', 'Client scope'], ['Alcance de claims', 'Claim scope'], ['Alcance de tareas', 'Task access scope'],
  ['Datos de contacto del cliente', 'Client contact details'], ['Información hipotecaria', 'Mortgage information'],
  ['Acceso a documentos', 'Document access'], ['Acceso a notas', 'Note access'],
  ['Asignados o creados', 'Assigned or created'], ['Toda la agencia', 'Entire agency'],
  ['Visibles', 'Visible'], ['Ocultos', 'Hidden'], ['Documentos estándar', 'Standard documents'],
  ['Todos los documentos', 'All documents'], ['Notas estándar', 'Standard notes'], ['Todas las notas', 'All notes'],
  ['Estas reglas limitan a qué clientes, claims, tareas, datos de contacto, hipotecas, documentos y notas accede cada rol. La API vuelve a aplicar la política por solicitud; los cambios son por agencia y quedan auditados.',
    'These rules limit which clients, claims, tasks, contact details, mortgages, documents, and notes each role can access. The API reapplies the policy on every request; changes are agency-scoped and audited.'],
  ['Cargando políticas vigentes…', 'Loading current policies…'], ['Reintentar lectura de políticas', 'Retry policy read'],
  ['No se pudo actualizar la política vigente. Se muestra una versión anterior; no guardes ni restaures hasta completar la lectura.',
    'Could not refresh the current policy. The displayed version is stale; do not save or restore until the read completes.'],
  ['Actualizar', 'Refresh'], ['Actualizando…', 'Refreshing…'], ['Cargando…', 'Loading…'], ['Cargar más historial', 'Load more history'],
  ['Guardar política', 'Save policy'], ['Guardando…', 'Saving…'], ['Descartar cambios', 'Discard changes'],
  ['Ver historial', 'View history'], ['Ocultar historial', 'Hide history'], ['Cargando historial…', 'Loading history…'],
  ['No hay versiones previas disponibles.', 'No earlier versions are available.'], ['Restaurar como nueva versión', 'Restore as a new version'],
  ['Reintentar', 'Retry'], ['Reintentar lectura de política e historial', 'Retry reading the policy and history'],
  ['Confirmar revisión del estado e historial', 'Confirm review of the current state and history'],
  ['No se confirmó el acuse. Se consultarán la política vigente y el historial. La coincidencia de valores no atribuye el cambio a este envío.',
    'The acknowledgement was not confirmed. The current policy and history will be read. Matching values do not attribute the change to this request.'],
  ['El acuse sigue sin confirmarse. No repitas la operación. Se necesita releer la política y el historial actuales.',
    'The acknowledgement remains unconfirmed. Do not repeat the operation. The current policy and history must be read again.'],
  ['El acuse sigue sin confirmarse. La política y su historial actuales están cargados; no se atribuye el cambio a este envío. Revisa ambos antes de iniciar otra operación.',
    'The acknowledgement remains unconfirmed. The current policy and its history are loaded; the change is not attributed to this request. Review both before starting another operation.'],
  ['Estado e historial actuales revisados. Una nueva propuesta partirá de la versión vigente.',
    'Current state and history reviewed. Any new proposal will start from the current version.'],
  ['Política e historial vigentes consultados. No se repetirá este envío; revisa ambos antes de iniciar otro cambio.',
    'Current policy and history read. This request will not be repeated; review both before starting another change.'],
  ['No se pudo preparar una clave de actualización segura.', 'A secure update key could not be prepared.'],
  ['No se pudo preparar una clave de restauración segura.', 'A secure restore key could not be prepared.'],
  ['La política cambió en el servidor y no se pudo releer. No guardes hasta actualizar la versión vigente.',
    'The policy changed on the server and could not be reread. Do not save until the current version is refreshed.'],
  ['La política cambió en el servidor y no se pudo releer. No restaures hasta actualizar la versión vigente.',
    'The policy changed on the server and could not be reread. Do not restore until the current version is refreshed.'],
  ['No se pudo leer el historial.', 'The history could not be read.'],
]);
const TO_EN = new Map(UI_TRANSLATIONS);
const TO_ES = new Map(UI_TRANSLATIONS.map(([spanish, english]) => [english, spanish]));

function languageCode(language) {
  return String(language ?? '').toLowerCase().startsWith('es') ? 'es' : 'en';
}

export function translateStaffAccessPolicyText(value, language) {
  const text = String(value ?? '');
  const lang = languageCode(language);
  const exact = (lang === 'en' ? TO_EN : TO_ES).get(text);
  if (exact !== undefined) return exact;

  const spanishUpdate = text.match(/^Guardar reglas de alcance y visibilidad para (Adjuster|Assistant)\?\n\nVersión actual: (\d+)\n\n([\s\S]*)\n\nEl servidor aplicará estos límites a las siguientes solicitudes\.$/);
  if (spanishUpdate && lang === 'en') return `Save scope and visibility rules for ${spanishUpdate[1]}?\n\nCurrent version: ${spanishUpdate[2]}\n\n${spanishUpdate[3]}\n\nThe server will enforce these limits on subsequent requests.`;
  const englishUpdate = text.match(/^Save scope and visibility rules for (Adjuster|Assistant)\?\n\nCurrent version: (\d+)\n\n([\s\S]*)\n\nThe server will enforce these limits on subsequent requests\.$/);
  if (englishUpdate && lang === 'es') return `Guardar reglas de alcance y visibilidad para ${englishUpdate[1]}?\n\nVersión actual: ${englishUpdate[2]}\n\n${englishUpdate[3]}\n\nEl servidor aplicará estos límites a las siguientes solicitudes.`;

  const spanishRestore = text.match(/^Restaurar la versión (\d+) de (Adjuster|Assistant) desde la versión actual (\d+)\? Se creará una nueva versión auditada y no se borrará la configuración actual\.$/);
  if (spanishRestore && lang === 'en') return `Restore version ${spanishRestore[1]} of ${spanishRestore[2]} from current version ${spanishRestore[3]}? A new audited version will be created, and the current settings will not be deleted.`;
  const englishRestore = text.match(/^Restore version (\d+) of (Adjuster|Assistant) from current version (\d+)\? A new audited version will be created, and the current settings will not be deleted\.$/);
  if (englishRestore && lang === 'es') return `Restaurar la versión ${englishRestore[1]} de ${englishRestore[2]} desde la versión actual ${englishRestore[3]}? Se creará una nueva versión auditada y no se borrará la configuración actual.`;

  const spanishVersion = text.match(/^Versión (\d+) · actualizado (.+)$/);
  if (spanishVersion && lang === 'en') return `Version ${spanishVersion[1]} · updated ${spanishVersion[2]}`;
  const englishVersion = text.match(/^Version (\d+) · updated (.+)$/);
  if (englishVersion && lang === 'es') return `Versión ${englishVersion[1]} · actualizado ${englishVersion[2]}`;
  const spanishHistory = text.match(/^Historial de (Adjuster|Assistant)$/);
  if (spanishHistory && lang === 'en') return `History for ${spanishHistory[1]}`;
  const englishHistory = text.match(/^History for (Adjuster|Assistant)$/);
  if (englishHistory && lang === 'es') return `Historial de ${englishHistory[1]}`;
  const spanishHistoryVersion = text.match(/^Versión (\d+) · (Adjuster|Assistant)$/);
  if (spanishHistoryVersion && lang === 'en') return `Version ${spanishHistoryVersion[1]} · ${spanishHistoryVersion[2]}`;
  const englishHistoryVersion = text.match(/^Version (\d+) · (Adjuster|Assistant)$/);
  if (englishHistoryVersion && lang === 'es') return `Versión ${englishHistoryVersion[1]} · ${englishHistoryVersion[2]}`;

  const spanishUpdateConflict = text.match(/^La política cambió en el servidor\. Se cargó la versión (\d+); revisa de nuevo antes de proponer otro cambio\.$/);
  if (spanishUpdateConflict && lang === 'en') return `The policy changed on the server. Version ${spanishUpdateConflict[1]} was loaded; review it again before proposing another change.`;
  const englishUpdateConflict = text.match(/^The policy changed on the server\. Version (\d+) was loaded; review it again before proposing another change\.$/);
  if (englishUpdateConflict && lang === 'es') return `La política cambió en el servidor. Se cargó la versión ${englishUpdateConflict[1]}; revisa de nuevo antes de proponer otro cambio.`;
  const spanishRestoreConflict = text.match(/^La política cambió en el servidor\. Se cargó la versión (\d+); vuelve a abrir el historial y revisa antes de restaurar\.$/);
  if (spanishRestoreConflict && lang === 'en') return `The policy changed on the server. Version ${spanishRestoreConflict[1]} was loaded; reopen history and review it before restoring.`;
  const englishRestoreConflict = text.match(/^The policy changed on the server\. Version (\d+) was loaded; reopen history and review it before restoring\.$/);
  if (englishRestoreConflict && lang === 'es') return `La política cambió en el servidor. Se cargó la versión ${englishRestoreConflict[1]}; vuelve a abrir el historial y revisa antes de restaurar.`;

  const spanishSaved = text.match(/^Política guardada y auditada · versión (\d+)\.$/);
  if (spanishSaved && lang === 'en') return `Policy saved and audited · version ${spanishSaved[1]}.`;
  const englishSaved = text.match(/^Policy saved and audited · version (\d+)\.$/);
  if (englishSaved && lang === 'es') return `Política guardada y auditada · versión ${englishSaved[1]}.`;
  const spanishRestored = text.match(/^La versión (\d+) se restauró como versión (\d+)\.$/);
  if (spanishRestored && lang === 'en') return `Version ${spanishRestored[1]} was restored as version ${spanishRestored[2]}.`;
  const englishRestored = text.match(/^Version (\d+) was restored as version (\d+)\.$/);
  if (englishRestored && lang === 'es') return `La versión ${englishRestored[1]} se restauró como versión ${englishRestored[2]}.`;
  return null;
}
