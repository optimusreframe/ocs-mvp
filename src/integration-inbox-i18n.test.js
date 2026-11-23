import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPortalPreviewTranslations, translatePortalPreviewText } from './portal-preview-i18n.js';

await Promise.all([loadPortalPreviewTranslations('es'), loadPortalPreviewTranslations('en')]);

const visiblePairs = [
  ['Inbox de integraciones', 'Integration Inbox'],
  ['Solo metadatos sintéticos. Conexiones desconectadas; nada se envía a servicios reales. Google Sheets permanece en solo lectura.', 'Synthetic metadata only. Connections stay disconnected; nothing is sent to real services. Google Sheets remains read-only.'],
  ['Conexiones de demostración', 'Demo connections'],
  ['Proponer conexión desconectada', 'Propose disconnected connection'],
  ['Crear solo registra metadata local en estado desconectado. No habilita acceso ni guarda credenciales.', 'Creating a connection records local metadata only and leaves it disconnected. It does not enable access or store credentials.'],
  ['Añadir evento sintético', 'Add synthetic event'], ['Simular email sin coincidencia', 'Simulate unmatched email'],
  ['Buscar por tipo o referencia técnica', 'Search by type or technical reference'],
  ['Claims candidatos para revisión (opcional)', 'Candidate claims for review (optional)'],
  ['Enviar a revisión humana', 'Submit for human review'], ['Asociar claim', 'Associate claim'],
  ['Crear borrador pendiente', 'Create pending draft'], ['Ignorar evento', 'Ignore event'],
  ['Abrir email sintético', 'Open synthetic email'], ['Simular intake de adjunto', 'Simulate attachment intake'],
  ['Borradores de clasificación · 3', 'Classification drafts · 3'],
  ['No hay borradores de clasificación pendientes.', 'There are no pending classification drafts.'],
  ['Candidato previamente seleccionado', 'Previously selected candidate'],
  ['Estado desconocido', 'Unknown status'], ['Proveedor desconocido', 'Unknown provider'],
  ['Revisión pendiente', 'Inbox review pending'], ['Asociado', 'Associated'],
  ['Evento enviado a revisión humana; no se asoció automáticamente.', 'Event submitted for human review; it was not associated automatically.'],
  ['Email sintético sin coincidencia: se creó un borrador vacío pendiente de clasificación. No se guardó contenido ni se contactó un servicio externo.', 'Unmatched synthetic email: an empty draft was created for classification. No content was stored and no external service was contacted.'],
  ['¿Marcar este evento sintético como ignorado?', 'Mark this synthetic event as ignored?'],
  ['¿Rechazar este borrador vacío? Se conservará el registro de auditoría; no se eliminará ningún evento ni se enviarán datos.', 'Reject this empty draft? The audit record will be retained; no event will be deleted and no data will be sent.'],
  ['El servidor negó el acceso; se borraron los datos de esta vista.', 'The server denied access; data in this view was cleared.'],
  ['No se pudo cargar este panel. Los demás paneles disponibles siguen utilizables; vuelve a intentar la carga.', 'Could not load this panel. Other available panels remain usable; try loading again.'],
];

test('Integration Inbox visible labels translate in both directions', () => {
  for (const [spanish, english] of visiblePairs) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, `Spanish → English: ${spanish}`);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, `English → Spanish: ${english}`);
  }
});

test('Integration Inbox dynamic counts, status, metadata, and accessible labels translate', () => {
  const pairs = [
    ['2 eventos en esta página · 5 cargados', '2 events on this page · 5 loaded'],
    ['Pendiente de clasificación · creado Nov 10, 2026 · evento evt-demo1 · versión 4', 'Pending classification · created Nov 10, 2026 · event evt-demo1 · version 4'],
    ['Referencia evt-demo1 · versión 2', 'Reference evt-demo1 · version 2'],
    ['Fixture de email: email-demo-maria', 'Email fixture: email-demo-maria'],
    ['Gmail · recibido Nov 10, 2026', 'Gmail · received Nov 10, 2026'],
    ['Hay paneles sin actualizar: conexiones, borradores.', 'Some panels could not be refreshed: connections, drafts.'],
    ['Abrir email sintético del borrador email-demo-maria', "Open the draft's synthetic email email-demo-maria"],
    ['Abrir el email sintético email-demo-maria', 'Open synthetic email email-demo-maria'],
    ['Preparar propuesta para email-demo-maria; no la envía', 'Prepare a proposal for email-demo-maria; this does not submit it'],
    ['Adjunto demo retenido: la política actual lo rechazó (file_type). No se guardaron archivos.', 'Demo attachment held: the current policy rejected it (file_type). No files were stored.'],
    ['Adjunto ficticio aceptado por policy y registrado en cuarentena (pending_scan). Solo se guardaron metadatos; sin archivo ni servicio externo.', 'Synthetic attachment accepted by policy and recorded in quarantine (pending_scan). Metadata only; no file or external service.'],
    ['No se completó el flujo demo del email: Sin permisos. Actualiza el inbox para revisar el último paso guardado.', 'The email demo flow did not complete: Sin permisos. Refresh the inbox to review the last saved step.'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, `Spanish → English: ${spanish}`);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, `English → Spanish: ${english}`);
  }
});
