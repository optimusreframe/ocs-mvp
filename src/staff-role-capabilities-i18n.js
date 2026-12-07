const PAIRS = Object.freeze([
  ['Rol de agencia', 'Agency role'],
  ['Seleccionar rol de agencia', 'Select an agency role'],
  ['Clientes', 'Clients'], ['Claims', 'Claims'], ['Tareas', 'Tasks'], ['Calendario', 'Calendar'],
  ['Notas', 'Notes'], ['Documentos', 'Documents'], ['Soporte interno', 'Internal support'],
  ['Portal de clientes', 'Client portal'], ['Mitigation', 'Mitigation'], ['Acceso de partners', 'Partner access'],
  ['Finanzas', 'Finance'], ['Aprobaciones', 'Approvals'], ['Automatizaciones', 'Automations'],
  ['Workflows', 'Workflows'], ['Actividad', 'Activity'],
  ['Ver clientes', 'View clients'], ['Crear/editar clientes', 'Create/edit clients'],
  ['Ver claims', 'View claims'], ['Crear/editar claims', 'Create/edit claims'], ['Asignar claims', 'Assign claims'],
  ['Reabrir claims cerrados', 'Reopen closed claims'], ['Ver tareas', 'View tasks'],
  ['Crear/editar tareas', 'Create/edit tasks'], ['Reabrir tareas completadas', 'Reopen completed tasks'],
  ['Ver calendario', 'View calendar'], ['Crear/editar calendario', 'Create/edit calendar'],
  ['Ver notas internas', 'View internal notes'], ['Crear/editar notas', 'Create/edit notes'],
  ['Ver documentos', 'View documents'], ['Crear/editar documentos', 'Create/edit documents'],
  ['Publicar documentos en el portal', 'Publish documents to the portal'],
  ['Crear borradores de extracción de póliza', 'Create policy extraction drafts'],
  ['Revisar borradores de extracción de póliza', 'Review policy extraction drafts'],
  ['Ver tickets internos de soporte', 'View internal support tickets'],
  ['Crear y editar tickets internos de soporte', 'Create and edit internal support tickets'],
  ['Asignar responsables de soporte', 'Assign support owners'],
  ['Leer solicitudes del portal', 'Read portal requests'], ['Responder solicitudes del portal', 'Respond to portal requests'],
  ['Leer solicitudes de Mitigation', 'Read Mitigation requests'], ['Responder solicitudes de Mitigation', 'Respond to Mitigation requests'],
  ['Administrar acceso de partners Mitigation', 'Manage Mitigation partner access'],
  ['Ver propuestas', 'View proposals'], ['Crear propuestas', 'Create proposals'],
  ['Administrar reglas de automatización', 'Manage automation rules'],
  ['Administrar borradores de workflows', 'Manage workflow drafts'], ['Publicar versiones de workflow', 'Publish workflow versions'],
  ['Administrar templates documentales', 'Manage document templates'], ['Ver actividad', 'View activity'],
  ['Ver mirror financiero sintético', 'View synthetic finance mirror'],
  ['Anotar y asociar conciliaciones localmente', 'Annotate and match reconciliations locally'],
  ['Administra permisos para Adjuster, Assistant y Accounting. Los cambios se guardan y auditan en esta agencia; el servidor vuelve a evaluar los permisos en cada solicitud. Admin no se modifica desde esta pantalla.',
    'Manage permissions for Adjuster, Assistant, and Accounting. Changes are saved and audited for this agency; the server reevaluates permissions on each request. Admin cannot be changed here.'],
  ['Cargando permisos vigentes…', 'Loading current permissions…'], ['Actualizar', 'Refresh'], ['Actualizando…', 'Refreshing…'],
  ['Reintentar lectura de permisos', 'Retry permission read'], ['Guardar permisos', 'Save permissions'], ['Guardando…', 'Saving…'],
  ['Descartar cambios', 'Discard changes'], ['Ver historial', 'View history'], ['Ocultar historial', 'Hide history'],
  ['Cargando historial…', 'Loading history…'], ['No hay versiones previas disponibles.', 'No earlier versions are available.'],
  ['Restaurar como nueva versión', 'Restore as a new version'], ['Cargar más historial', 'Load more history'], ['Reintentar', 'Retry'],
  ['No se pudo completar la operación.', 'The operation could not be completed.'],
  ['No se pudo leer el historial.', 'The history could not be read.'],
  ['No se pudo preparar una clave de actualización segura.', 'A secure update key could not be prepared.'],
  ['No se pudo preparar una clave de restauración segura.', 'A secure restore key could not be prepared.'],
  ['No se pudo actualizar la política vigente. Se muestra una versión anterior; no guardes ni restaures hasta completar la lectura.',
    'Could not refresh the current policy. The displayed version is stale; do not save or restore until the read completes.'],
  ['El acuse de la actualización no se confirmó. Se releerán los permisos vigentes y el historial. La coincidencia de valores no atribuye el cambio a este envío.',
    'The update acknowledgement was not confirmed. Current permissions and history will be read again. Matching values do not attribute the change to this request.'],
  ['El acuse de la restauración no se confirmó. Se releerán los permisos vigentes y el historial. La coincidencia de valores no atribuye el cambio a este envío.',
    'The restore acknowledgement was not confirmed. Current permissions and history will be read again. Matching values do not attribute the change to this request.'],
  ['El acuse sigue sin confirmarse. No repitas la operación. Se necesita releer los permisos y el historial actuales.',
    'The acknowledgement remains unconfirmed. Do not repeat the operation. Current permissions and history must be read again.'],
  ['El acuse sigue sin confirmarse. Los permisos y el historial actuales están cargados; no se atribuye el cambio a este envío. Revisa ambos antes de iniciar otra operación.',
    'The acknowledgement remains unconfirmed. Current permissions and history are loaded; the change is not attributed to this request. Review both before starting another operation.'],
  ['Permisos e historial vigentes consultados. No se repetirá este envío; revisa ambos antes de iniciar otro cambio.',
    'Current permissions and history read. This request will not be repeated; review both before starting another change.'],
  ['Estado e historial actuales revisados. Una nueva propuesta partirá de la versión vigente.',
    'Current state and history reviewed. Any new proposal will start from the current version.'],
  ['La política cambió en el servidor. Se cargó la versión', 'The policy changed on the server. Version'],
]);
const TO_EN = new Map(PAIRS);
const TO_ES = new Map(PAIRS.map(([es, en]) => [en, es]));

function languageCode(language) {
  return String(language ?? '').toLowerCase().startsWith('es') ? 'es' : 'en';
}

export function translateStaffRoleCapabilityText(value, language) {
  const text = String(value ?? '');
  const lang = languageCode(language);
  const exact = (lang === 'en' ? TO_EN : TO_ES).get(text);
  if (exact !== undefined) return exact;

  const roleCapabilityCount = text.match(/^(\d+) (permisos seleccionados|permissions selected) · (?:versión|version) (\d+) · (?:actualizado|updated) (.+)$/);
  if (roleCapabilityCount) return lang === 'en'
    ? `${roleCapabilityCount[1]} permissions selected · version ${roleCapabilityCount[3]} · updated ${roleCapabilityCount[4]}`
    : `${roleCapabilityCount[1]} permisos seleccionados · versión ${roleCapabilityCount[3]} · actualizado ${roleCapabilityCount[4]}`;
  const historyTitle = text.match(/^(Historial de|History for) (adjuster|assistant|accounting)$/);
  if (historyTitle) return lang === 'en' ? `History for ${historyTitle[2]}` : `Historial de ${historyTitle[2]}`;
  const historyVersion = text.match(/^(Versión|Version) (\d+) · (\d+) (permisos|permissions)$/);
  if (historyVersion) return lang === 'en'
    ? `Version ${historyVersion[2]} · ${historyVersion[3]} permissions`
    : `Versión ${historyVersion[2]} · ${historyVersion[3]} permisos`;
  const savePrompt = text.match(/^(Guardar permisos de|Save permissions for) (adjuster|assistant|accounting) (en esta agencia|in this agency)\?\n\n(Agregar|Add): (.*)\n(Quitar|Remove): (.*)\n\n(El servidor aplicará la nueva política a las siguientes solicitudes\.|The server will apply the new policy to subsequent requests\.)$/);
  if (savePrompt) {
    const [, , role, , , added, , removed] = savePrompt;
    return lang === 'en'
      ? `Save permissions for ${role} in this agency?\n\nAdd: ${added === 'ninguno' ? 'none' : added}\nRemove: ${removed === 'ninguno' ? 'none' : removed}\n\nThe server will apply the new policy to subsequent requests.`
      : `Guardar permisos de ${role} en esta agencia?\n\nAgregar: ${added === 'none' ? 'ninguno' : added}\nQuitar: ${removed === 'none' ? 'ninguno' : removed}\n\nEl servidor aplicará la nueva política a las siguientes solicitudes.`;
  }
  const restorePrompt = text.match(/^(Restaurar la versión|Restore permission version) (\d+) (de permisos para|for) (adjuster|assistant|accounting)(\? Se guardará como un cambio nuevo y auditado; la versión actual no se elimina\.|\? This will be saved as a new audited change; the current version will remain\.)$/);
  if (restorePrompt) return lang === 'en'
    ? `Restore permission version ${restorePrompt[2]} for ${restorePrompt[4]}? This will be saved as a new audited change; the current version will remain.`
    : `Restaurar la versión ${restorePrompt[2]} de permisos para ${restorePrompt[4]}? Se guardará como un cambio nuevo y auditado; la versión actual no se elimina.`;
  const saved = text.match(/^(Permisos guardados como versión|Permissions saved as version) (\d+)\.( El API aplica el cambio en las siguientes solicitudes\.| The API applies the change to subsequent requests\.)$/);
  if (saved) return lang === 'en'
    ? `Permissions saved as version ${saved[2]}. The API applies the change to subsequent requests.`
    : `Permisos guardados como versión ${saved[2]}. El API aplica el cambio en las siguientes solicitudes.`;
  const restored = text.match(/^(La versión|Version) (\d+) (se restauró como versión|was restored as version) (\d+)\.$/);
  if (restored) return lang === 'en'
    ? `Version ${restored[2]} was restored as version ${restored[4]}.`
    : `La versión ${restored[2]} se restauró como versión ${restored[4]}.`;
  const stale = text.match(/^(La política cambió en el servidor\. Se cargó la versión|The policy changed on the server\. Version) (\d+)(; revisa de nuevo antes de proponer otro cambio\.| was loaded; review it again before proposing another change\.)$/);
  if (stale) return lang === 'en'
    ? `The policy changed on the server. Version ${stale[2]} was loaded; review it again before proposing another change.`
    : `La política cambió en el servidor. Se cargó la versión ${stale[2]}; revisa de nuevo antes de proponer otro cambio.`;
  return null;
}
