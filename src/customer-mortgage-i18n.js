const mortgageTextPairs = [
  ['Hipoteca · API local', 'Mortgage · Local API'],
  ['Datos sintéticos de la propiedad seleccionada. Nada se envía a servicios externos; no se guardan números de préstamo, montos ni datos bancarios.', 'Synthetic data for the selected property. Nothing is sent to external services; loan numbers, amounts, and bank details are not stored.'],
  ['Cargando propiedades vinculadas para consultar hipotecas…', 'Loading linked properties to view mortgages…'],
  ['Reintentar propiedades', 'Retry properties'],
  ['No hay una propiedad vinculada. Ve a Propiedades para añadir una propiedad ficticia antes de registrar la hipoteca.', 'No linked property. Go to Properties to add a synthetic property before recording a mortgage.'],
  ['Propiedad vinculada', 'Linked property'],
  ['Crea o selecciona una propiedad antes de gestionar hipotecas.', 'Create or select a property before managing mortgages.'],
  ['Tu rol demo no tiene permiso para consultar hipotecas.', 'Your demo role is not allowed to view mortgages.'],
  ['Hipoteca no disponible para este rol y propiedad. Puedes reintentar tras cambiar el rol o actualizar.', 'Mortgage is unavailable for this role and property. You can retry after changing roles or refreshing.'],
  ['Leyendo registros ficticios desde PostgreSQL local…', 'Reading synthetic records from the local PostgreSQL database…'],
  ['Cargando…', 'Loading…'], ['Actualizar', 'Refresh'], ['Actualizando registros de hipoteca…', 'Refreshing mortgage records…'],
  ['Cargando hipotecas de la propiedad seleccionada…', 'Loading mortgages for the selected property…'],
  ['Guardando cambios…', 'Saving changes…'], ['Creando registro…', 'Creating record…'], ['Archivando registro…', 'Archiving record…'],
  ['Eliminando registro…', 'Deleting record…'], ['Cambios guardados y auditados localmente.', 'Changes saved and audited locally.'],
  ['Registro restaurado localmente y auditado.', 'Record restored locally and audited.'],
  ['Registro archivado localmente y auditado.', 'Record archived locally and audited.'],
  ['Hipoteca eliminada de las vistas activas y auditada localmente.', 'Mortgage removed from active views and audited locally.'],
  ['¿Restaurar este registro sintético?', 'Restore this synthetic record?'],
  ['¿Archivar este registro sintético? No se elimina físicamente.', 'Archive this synthetic record? It will not be physically deleted.'],
  ['La hipoteca conserva estados de cuenta en el historial del claim. Archívala para preservar la asociación.', 'This mortgage is referenced by claim statement history. Archive it to preserve the association.'],
  ['Registros', 'Records'], ['Activos', 'Active'], ['Archivados', 'Archived'],
  ['No hay registros de hipoteca visibles.', 'No visible mortgage records.'],
  ['Prestamista', 'Lender'], ['Estado del préstamo', 'Loan status'], ['Activo', 'Active'],
  ['Pagado', 'Paid off'], ['Sin confirmar', 'Unconfirmed'], ['Incluido', 'Included'], ['No incluido', 'Not included'],
  ['Escrow', 'Escrow'], ['Última verificación', 'Last verified'], ['Guardar cambios', 'Save changes'],
  ['Restaurar', 'Restore'], ['Archivar', 'Archive'], ['Eliminar', 'Delete'],
  ['Añadir prestamista', 'Add lender'], ['Nombre ficticio', 'Synthetic name'], ['＋ Añadir hipoteca', '＋ Add mortgage'],
  ['Cargando más registros…', 'Loading more records…'], ['Cargar más hipotecas', 'Load more mortgages'],
  ['active', 'Active'], ['archived', 'Archived'], ['paid_off', 'Paid off'], ['unknown', 'Unconfirmed'],
  ['escrowed', 'Included'], ['not_escrowed', 'Not included'],
];

const spanishToEnglish = new Map(mortgageTextPairs);
const englishToSpanish = new Map(mortgageTextPairs.map(([spanish, english]) => [english, spanish]));

export function translateCustomerMortgageText(value, language = 'en') {
  const text = String(value ?? '');
  const locale = String(language ?? 'en').toLowerCase().startsWith('es') ? 'es' : 'en';
  const exact = (locale === 'en' ? spanishToEnglish : englishToSpanish).get(text);
  if (exact) return exact;

  const mortgageCountEs = text.match(/^(\d+) registro\(s\) · (activos|archivados) · propiedad seleccionada · rol demo (.+) · datos sintéticos\.$/);
  const mortgageCountEn = text.match(/^(\d+) record\(s\) · (active|archived) · selected property · demo role (.+) · synthetic data\.$/);
  if (locale === 'en' && mortgageCountEs) return `${mortgageCountEs[1]} record(s) · ${mortgageCountEs[2] === 'activos' ? 'active' : 'archived'} · selected property · demo role ${mortgageCountEs[3]} · synthetic data.`;
  if (locale === 'es' && mortgageCountEn) return `${mortgageCountEn[1]} registro(s) · ${mortgageCountEn[2] === 'active' ? 'activos' : 'archivados'} · propiedad seleccionada · rol demo ${mortgageCountEn[3]} · datos sintéticos.`;

  const dynamicPairs = [
    [/^No se pudieron consultar las propiedades vinculadas: (.+)$/, 'Could not load linked properties: $1', /^Could not load linked properties: (.+)$/, 'No se pudieron consultar las propiedades vinculadas: $1'],
    [/^No se cargó la página siguiente: (.+)$/, 'Could not load the next page: $1', /^Could not load the next page: (.+)$/, 'No se cargó la página siguiente: $1'],
    [/^No se pudo leer: (.+)$/, 'Could not read: $1', /^Could not read: (.+)$/, 'No se pudo leer: $1'],
    [/^No se guardó: (.+)$/, 'Could not save: $1', /^Could not save: (.+)$/, 'No se guardó: $1'],
    [/^No se pudo cambiar el estado: (.+)$/, 'Could not change status: $1', /^Could not change status: (.+)$/, 'No se pudo cambiar el estado: $1'],
    [/^No se pudo eliminar: (.+)$/, 'Could not delete: $1', /^Could not delete: (.+)$/, 'No se pudo eliminar: $1'],
    [/^¿Eliminar la hipoteca ficticia de (.+)\? Se conservará el registro y la auditoría; si hay estados de cuenta vinculados, el sistema bloqueará la eliminación\.$/, 'Delete the synthetic mortgage for $1? The record and audit history will remain; linked claim statements block deletion.', /^Delete the synthetic mortgage for (.+)\? The record and audit history will remain; linked claim statements block deletion\.$/, '¿Eliminar la hipoteca ficticia de $1? Se conservará el registro y la auditoría; si hay estados de cuenta vinculados, el sistema bloqueará la eliminación.'],
  ];
  for (const [sourceEs, targetEn, sourceEn, targetEs] of dynamicPairs) {
    const match = (locale === 'en' ? sourceEs : sourceEn).exec(text);
    if (match) return (locale === 'en' ? targetEn : targetEs).replace('$1', match[1]);
  }

  if (text === 'Acceso denegado por la política de visibilidad del rol demo.' && locale === 'en') return 'Access is blocked by the demo role visibility policy.';
  if (text === 'Access is blocked by the demo role visibility policy.' && locale === 'es') return 'Acceso denegado por la política de visibilidad del rol demo.';
  return text;
}
