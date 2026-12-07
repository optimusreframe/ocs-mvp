import {translateStaffClaimWorkflowText} from './staff-claim-workflow-i18n.js';
import { translateStaffRoleCapabilityText } from './staff-role-capabilities-i18n.js';
import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { localApiErrorMessage } from './local-api-error-message.js';
import { attachmentClaimChoiceLabel } from './attachment-quarantine-workspace.js';
import { createPortalAppointmentRecord } from './portal-appointment.js';
import { createPortalPhotoMetadata, reviewPortalPhotoMetadata, validatePortalPhotoFiles } from './portal-photo-upload.js';
import { demoRouteAccessDecision, demoRouteAccessMessage } from './demo-route-permissions.js';
import { parseAutomationBrowserForm } from './automation-browser-form.js';
import { parseWorkflowForm } from './workflow-form-state.js';
import { calendarInputToUtc, partsAtZone } from './calendar-time.js';
import { answerPortalAssistantDemo, validatePortalAssistantPrompt } from './portal-assistant-demo.js';
import { validateDocumentListPage } from './document-list-workspace.js';
import { SYNTHETIC_POLICY_SAMPLE, validateSyntheticPolicyUploadResponse } from './policy-intake-demo.js';
import { clearFormsWithoutCapabilities } from './permission-form-state.js';
import { portalLanguageRequestIsCurrent, portalLanguageScope, readPortalLanguage, writePortalLanguage } from './portal-language-scope.js';
import { applyPortalPreviewLanguage, findPortalTranslationCollisions, isPortalPreviewTranslationReady, loadPortalPreviewTranslations, movePortalMobileTabFocus, normalizePortalLanguage, observePortalPreviewLanguage, portalRequestCategoryLabel, portalRequestStatusDisplayLabel, setPortalMobileTab, translatePortalPreviewText } from './portal-preview-i18n.js';

await Promise.all([loadPortalPreviewTranslations('es'), loadPortalPreviewTranslations('en')]);

test('normalizes portal languages to English or Spanish', () => {
  assert.equal(normalizePortalLanguage('es-MX'), 'es');
  assert.equal(normalizePortalLanguage('EN-us'), 'en');
  assert.equal(normalizePortalLanguage(''), 'en');
});

test('Portal language is isolated by agency and claim and stored only in local demo state', () => {
  const state = {};
  const claimA = portalLanguageScope({ agencyId: 'agency-a', claimId: 'claim-a' });
  const claimB = portalLanguageScope({ agencyId: 'agency-a', claimId: 'claim-b' });
  const tenantClaim = portalLanguageScope({ agencyId: 'agency-b', claimId: 'claim-a' });
  assert.equal(writePortalLanguage(state, claimA, 'es'), true);
  assert.equal(readPortalLanguage(state, claimA), 'es');
  assert.equal(readPortalLanguage(state, claimB), 'en');
  assert.equal(readPortalLanguage(state, tenantClaim), 'en');
  assert.equal(writePortalLanguage(state, claimB, 'fr'), false);
  assert.equal(portalLanguageScope({ agencyId: 'agency-a', claimId: '' }), '');
  assert.deepEqual(state.portalLanguagesByScope, { [claimA]: 'es' });
});

test('Portal welcome language responses are rejected after the claim or language changes', () => {
  const claimA = portalLanguageScope({ agencyId: 'agency-a', claimId: 'claim-a' });
  const claimB = portalLanguageScope({ agencyId: 'agency-a', claimId: 'claim-b' });
  assert.equal(portalLanguageRequestIsCurrent(claimA, claimA, 'es', 'es'), true);
  assert.equal(portalLanguageRequestIsCurrent(claimA, claimB, 'es', 'es'), false);
  assert.equal(portalLanguageRequestIsCurrent(claimA, claimA, 'es', 'en'), false);
});

test('staff approval and incoming attachment labels and fields translate in both directions', () => {
  const pairs = [
    ["No se pudo verificar el acceso actual al cliente. Se retiraron sus datos privados.", "Current Client access could not be verified. Its private data was removed."],
    ['No se pudo verificar el acceso actual a los borradores. Vuelve a consultar para verificar permisos.', 'Current draft access could not be verified. Read again to verify permissions.'],
    ['No se pudieron cargar los borradores. Intenta consultar de nuevo.', 'Could not load drafts. Try reading again.'],
    ['Invitaciones de equipo · borradores', 'Team invitations · drafts'],
    ['Crea, edita o cancela una intención de invitar a personal. No se crea una cuenta ni membresía y no se envían email, enlaces o credenciales.', 'Create, edit, or cancel an invitation draft for staff. No account or membership is created, and no email, link, or credentials are sent.'],
    ['Correo del integrante', 'Staff member email'], ['Rol de agencia', 'Agency role'], ['Admin de agencia', 'Agency Admin'],
    ['Vence el', 'Expires'], ['persona@example.invalid', 'person@example.invalid'], ['Guardando…', 'Saving…'],
    ['Guardar cambios', 'Save changes'], ['Crear borrador', 'Create draft'], ['Salir de edición', 'Exit edit'],
    ['Carga los borradores para ver su estado.', 'Load drafts to view their status.'],
    ['No hay borradores de invitación para esta agencia.', 'There are no invitation drafts for this agency.'],
    ['Borrador activo', 'Active draft'], ['Vencido', 'Expired'],
    ['vence', 'expires'], ['correo no enviado', 'email not sent'], ['Editar', 'Edit'], ['Cancelar borrador', 'Cancel draft'],
    ['Revisa correo, rol y vencimiento.', 'Review the email, role, and expiration.'],
    ['El vencimiento debe estar entre 1 minuto y 30 días desde ahora.', 'Expiration must be between one minute and 30 days from now.'],
    ['La API no confirmó que las invitaciones sean borradores sin envío externo.', 'The API did not confirm these invitations are drafts with no external delivery.'],
    ['La API no confirmó el estado sin envío externo.', 'The API did not confirm the no-send state.'],
    ['Actualizando borrador local…', 'Updating local draft…'], ['Guardando borrador local…', 'Saving local draft…'],
    ['Borrador guardado', 'Draft saved'], ['versión', 'version'],
    ['no se creó cuenta, membresía ni correo.', 'no account, membership, or email was created or sent.'],
    ['No se guardó el borrador:', 'Could not save the draft:'],
    ['Cancelando y reteniendo el borrador para auditoría…', 'Cancelling and retaining the draft for audit…'],
    ['La API no confirmó la cancelación local.', 'The API did not confirm the local cancellation.'],
    ['Borrador cancelado y retenido para auditoría; no se envió correo.', 'Draft cancelled and retained for audit; no email was sent.'],
    ['No se canceló el borrador:', 'Could not cancel the draft:'], ['No se cargaron los borradores:', 'Could not load invitation drafts:'],
    ['Usa un correo sintético reservado, por ejemplo user@example.invalid.', 'Use a reserved synthetic email, for example user@example.invalid.'],
    ['Todas', 'All approval statuses'], ['Pendiente', 'Pending'], ['Aprobada', 'Approved request'], ['Rechazada', 'Rejected request'],
    ['Cancelada', 'Cancelled'], ['Desconocido', 'Not confirmed'], ['En escrow', 'Escrow included'], ['Filtrar claims', 'Filter claims'],
    ['Sin escrow', 'No escrow'], ['Contenido', 'Content'], ['Detalles', 'Details'],
    ['Nombre del cliente', 'Client name'], ['Prestamista hipotecario', 'Mortgage lender'],
    ['Estado de escrow', 'Mortgage escrow status'], ['Hipoteca verificada el', 'Mortgage verified on'],
    ['Contenido del SMS', 'SMS content'], ['Nombre del documento', 'Document name'], ['Etiqueta del portal', 'Portal label'],
    ['Etiqueta del modelo', 'Model label'], ['Nombre del paquete', 'Packet name'], ['Buscar propuestas', 'Search proposals'],
    ['Sin resumen', 'No summary'], ['Ver propuesta', 'View proposal'],
    ['Registrar intención de Luis · demo', 'Record Luis demo intent'],
    ['Registrar intención ficticia con consentimiento; no es firma legal', 'Record simulated intent with consent; not a legal signature'],
    ['Esperando intención · demo', 'Waiting for demo intent'],
    ['Intenciones completas · demo no vinculante', 'Intents complete · non-binding demo'],
    ['Selecciona una propuesta para revisar su contenido y estado.', 'Select a proposal to review its content and status.'],
    ['Cancelar borrador', 'Cancel draft'],
    ['Pólizas y documentos de cobertura', 'Policies and coverage documents'], ['Estimados', 'Repair estimates'],
    ['Fotografías', 'Photographs'], ['Facturas', 'Invoices'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, `${spanish} should have an English label`);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, `${english} should have a Spanish label`);
  }
});

test('Portal verified-channel choice remains bilingual after the first factor', () => {
  const pairs = [
    ['Elige el canal de entrega · demo', 'Choose delivery channel · demo'],
    ['Elige un canal verificado · demo', 'Choose a verified channel · demo'],
    ['No hay un canal verificado disponible · demo', 'No verified channel is available · demo'],
    ['Elige solo un contacto demo verificado. No se envía nada ni se contacta a un proveedor.', 'Choose only a verified demo contact. Nothing is sent and no provider is contacted.'],
    ['Canales devueltos tras validar el primer factor. La selección se comprueba de nuevo; no se envía nada.', 'Channels returned after validating the first factor. Your choice is checked again; nothing is sent.'],
    ['Primer factor validado. Elige un canal verificado para el segundo paso.', 'First factor verified. Choose a verified channel for the second step.'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
  }
  assert.equal(translatePortalPreviewText('Verified email · c••••••@example.invalid · demo', 'es'), 'Email verificado · c••••••@example.invalid · demo');
  assert.equal(translatePortalPreviewText('SMS verificado · ••• ••• 0136 · demo', 'en'), 'Verified SMS · ••• ••• 0136 · demo');
});

test('signature packet detail labels stay bilingual with the active interface language', () => {
  assert.equal(translatePortalPreviewText('View details', 'es'), 'Ver detalle');
  assert.equal(translatePortalPreviewText('Ver detalle', 'en'), 'View details');
  assert.equal(translatePortalPreviewText('Selected packet ·', 'es'), 'Paquete seleccionado ·');
  assert.equal(translatePortalPreviewText('Paquete seleccionado ·', 'en'), 'Selected packet ·');
  assert.equal(translatePortalPreviewText('Document not associated', 'es'), 'Documento sin asociar');
  assert.equal(translatePortalPreviewText('Documento sin asociar', 'en'), 'Document not associated');
  assert.equal(translatePortalPreviewText('No document associated · demo', 'es'), 'Documento pendiente de asociar · demo');
  assert.equal(translatePortalPreviewText('Documento pendiente de asociar · demo', 'en'), 'No document associated · demo');
  assert.equal(translatePortalPreviewText('Local demo · no legal signature, signed PDF, or external contact.', 'es'), 'Demo local · sin firma legal, PDF firmado ni contacto externo.');
  assert.equal(translatePortalPreviewText('Demo local · sin firma legal, PDF firmado ni contacto externo.', 'en'), 'Local demo · no legal signature, signed PDF, or external contact.');
  assert.equal(translatePortalPreviewText('Verified email · c••••••@example.invalid · demo', 'es'), 'Email verificado · c••••••@example.invalid · demo');
  assert.equal(translatePortalPreviewText('Email verificado · c••••••@example.invalid · demo', 'en'), 'Verified email · c••••••@example.invalid · demo');
  assert.equal(translatePortalPreviewText('Verified SMS · ••• ••• 0136 · demo', 'es'), 'SMS verificado · ••• ••• 0136 · demo');
  assert.equal(translatePortalPreviewText('SMS verificado · ••• ••• 0136 · demo', 'en'), 'Verified SMS · ••• ••• 0136 · demo');
});

test('loads and caches the active language map on demand', async () => {
  assert.equal(isPortalPreviewTranslationReady('es'), true);
  assert.equal(isPortalPreviewTranslationReady('en-US'), true);
  assert.equal(await loadPortalPreviewTranslations('es-MX'), 'es');
  assert.equal(translatePortalPreviewText('Request a new appointment time', 'es'), 'Solicitar otro horario para la cita');
  assert.equal(translatePortalPreviewText('Solicitar otro horario para la cita', 'en'), 'Request a new appointment time');
});

test('translates portal copy both ways and preserves claim-specific text', () => {
  assert.equal(translatePortalPreviewText('Esta agencia aún no ha configurado el texto español; se muestra la versión inglesa.', 'en'), 'This agency has not configured Spanish text yet; the English version is shown.');
  assert.equal(translatePortalPreviewText('La agencia no muestra avisos de progreso para este claim.', 'en'), 'The agency is not showing progress notices for this claim.');
  assert.equal(translatePortalPreviewText('The agency is not showing progress notices for this claim.', 'es'), 'La agencia no muestra avisos de progreso para este claim.');
  assert.equal(translatePortalPreviewText('La agencia no habilitó categorías de solicitud para este portal.', 'en'), 'The agency has not enabled any request categories in this portal.');
  assert.equal(translatePortalPreviewText('The agency has not enabled any request categories in this portal.', 'es'), 'La agencia no habilitó categorías de solicitud para este portal.');
  assert.equal(translatePortalPreviewText('This agency has not configured Spanish text yet; the English version is shown.', 'es'), 'Esta agencia aún no ha configurado el texto español; se muestra la versión inglesa.');
  assert.equal(translatePortalPreviewText('Your claim is under review', 'es'), 'Tu reclamo está en revisión');
  assert.equal(translatePortalPreviewText('Tu reclamo está en revisión', 'en'), 'Your claim is under review');
  assert.equal(translatePortalPreviewText('OCS-26-01482', 'es'), 'OCS-26-01482');
  assert.equal(translatePortalPreviewText('Home', 'es'), 'Inicio');
  assert.equal(translatePortalPreviewText('Files', 'es'), 'Archivos');
  assert.equal(translatePortalPreviewText('Updates', 'es'), 'Novedades');
  assert.equal(translatePortalPreviewText('Support', 'es'), 'Soporte');
});

test('covers portal actions, progress, and mobile preview copy', () => {
  for (const english of [
    'Documents shared with you', 'Confirm', 'Request a new time', 'Upload photos',
    'Your agency shares updates as the claim moves forward.', 'Shared documents', 'Cancel verification and start over · local demo',
    'Message your claim team',
  ]) {
    assert.notEqual(translatePortalPreviewText(english, 'es'), english, `${english} should be translated`);
  }
});

test('translates interpolated local workflow, save-error, and task-move messages in both directions', () => {
  assert.equal(translatePortalPreviewText('Fase inicial: intake · Estado: Borrador · versión 3', 'en'), 'Initial phase: intake · Status: Draft · version 3');
  assert.equal(translatePortalPreviewText('Initial phase: intake · Status: Draft · version 3', 'es'), 'Fase inicial: intake · Estado: Borrador · versión 3');
  assert.equal(translatePortalPreviewText('No se guardó: conflicto de versión', 'en'), 'Could not save: conflicto de versión');
  assert.equal(translatePortalPreviewText('Could not save: version conflict', 'es'), 'No se guardó: version conflict');
  assert.equal(translatePortalPreviewText('Mover Solicitar fotos a estado', 'en'), 'Move Solicitar fotos to status');
  assert.equal(translatePortalPreviewText('Move Request photos to status', 'es'), 'Mover Request photos a estado');
  assert.equal(translatePortalPreviewText('No se pudieron cargar responsables: timeout', 'en'), 'Could not load assignees: timeout');
  assert.equal(translatePortalPreviewText('Could not load assignees: timeout', 'es'), 'No se pudieron cargar responsables: timeout');
  assert.equal(translatePortalPreviewText('¿Cancelar el evento ficticio “Inspection”?', 'en'), 'Cancel fictional event “Inspection”?');
  assert.equal(translatePortalPreviewText('Cancel fictional event “Inspection”?', 'es'), '¿Cancelar el evento ficticio “Inspection”?');
});

test('translates local appointment scheduling, rescheduling, and cancellation responses in both directions', () => {
  const scheduledEs='La cita quedó programada para: 2026-12-17 09:30 (America/New_York). Ubicación: 1200 Lake Eola Dr, Suite 5. Calendario interno de la agencia; no se envió ninguna notificación externa.';
  const scheduledEn='The agency scheduled the appointment for: 2026-12-17 09:30 (America/New_York). Location: 1200 Lake Eola Dr, Suite 5. Agency calendar only; no external notification was sent.';
  const rescheduledEs='La agencia actualizó la cita. Nuevo horario local: 2026-12-18 10:30 (America/New_York). Calendario interno de la agencia; no se envió ninguna notificación externa.';
  const rescheduledEn='The agency updated the appointment. New local time: 2026-12-18 10:30 (America/New_York). Agency calendar only; no external notification was sent.';
  const cancelledEs='La cita fue cancelada por la agencia. Si necesitas otro horario, envía una nueva solicitud desde el portal. No se envió ninguna notificación externa.';
  const cancelledEn='The agency canceled the appointment. If you need a different time, submit a new request through the portal. No external notification was sent.';
  assert.equal(translatePortalPreviewText(scheduledEs,'en'),scheduledEn);
  assert.equal(translatePortalPreviewText(scheduledEn,'es'),scheduledEs);
  assert.equal(translatePortalPreviewText(rescheduledEs,'en'),rescheduledEn);
  assert.equal(translatePortalPreviewText(rescheduledEn,'es'),rescheduledEs);
  assert.equal(translatePortalPreviewText(cancelledEs,'en'),cancelledEn);
  assert.equal(translatePortalPreviewText(cancelledEn,'es'),cancelledEs);
  assert.equal(translatePortalPreviewText('Synthetic custom agency response','en'),'Synthetic custom agency response');
});

test('translates persisted Portal appointment statuses in both directions', () => {
  assert.equal(translatePortalPreviewText('Confirmada · demo','en'),'Confirmed · demo');
  assert.equal(translatePortalPreviewText('Pendiente de revisión · demo','en'),'Pending review · demo');
  assert.equal(translatePortalPreviewText('Confirmed · demo','es'),'Confirmada · demo');
  assert.equal(translatePortalPreviewText('Pending review · demo','es'),'Pendiente de revisión · demo');
});

test('translates the appointment reschedule dialog while preserving the client reason', () => {
  const pairs = [
    ['Request a new appointment time', 'Solicitar otro horario para la cita'],
    ['Preferred date and time', 'Fecha y hora preferidas'],
    ['Reason for the change', 'Motivo del cambio'],
    ['Tell the agency what time works better.', 'Indica qué horario te conviene.'],
    ['Submit demo request', 'Enviar solicitud de demo'],
    ['Local request awaiting agency review. No one is contacted and no real calendar is changed.', 'Solicitud local pendiente de revisión por la agencia. No se contacta a nadie ni se modifica un calendario real.'],
    ['Choose a valid future date and time.', 'Elige una fecha y hora futuras válidas.'],
    ['Enter a reason for the change.', 'Escribe el motivo del cambio.'],
    ['Keep the reason to 300 characters or fewer.', 'El motivo debe tener 300 caracteres o menos.'],
    ['Demo request saved; the agency still needs to review it.', 'Solicitud guardada en la demo · la agencia aún debe revisarla'],
    ['Could not save the demo appointment request.', 'No se pudo guardar la solicitud de cita demo.'],
  ];
  for (const [english, spanish] of pairs) {
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
  }
  assert.equal(translatePortalPreviewText('I can meet after 3 PM.', 'en'), 'I can meet after 3 PM.');
});

test('translates Portal request metadata while preserving user-authored content', () => {
  assert.deepEqual(['general','appointment','documents','other'].map((category)=>portalRequestCategoryLabel(category,'en')),['General question','Appointment','Documents','Other request']);
  assert.deepEqual(['new','in_review','answered','closed'].map((status)=>portalRequestStatusDisplayLabel(status,'en')),['New','In review','Answered','Closed']);
  assert.deepEqual(['general','appointment','documents','other'].map((category)=>portalRequestCategoryLabel(category,'es')),['Pregunta general','Cita','Documentos','Otra solicitud']);
  assert.deepEqual(['new','in_review','answered','closed'].map((status)=>portalRequestStatusDisplayLabel(status,'es')),['Nueva','En revisión','Respondida','Cerrada']);
  assert.equal(portalRequestCategoryLabel('unknown','en'),'unknown');
  assert.equal(portalRequestStatusDisplayLabel('unknown','es'),'unknown');
  assert.equal(translatePortalPreviewText('Policy review question · Demo', 'en'), 'Policy review question · Demo');
});

test('translates communication workspace navigation, filters, and human review actions both ways', () => {
  const pairs = [
    ['Gestionar buzones', 'Manage mailboxes'],
    ['Necesitan coincidencia', 'Needs matching'],
    ['Actividad sin coincidencia', 'Unmatched activity'],
    ['Borrar filtros', 'Clear filters'],
    ['Cambiar asociación', 'Change match'],
    ['Centro de aprobaciones', 'Approval center'],
    ['Revisar antes de publicar', 'Review before publishing'],
    ['Aprobar y simular', 'Approve and simulate'],
    ['Eliminar borrador', 'Delete draft'],
    ['La coincidencia se guardó solo en la demo local.', 'The match was saved in the local demo only.'],
    ['No hay elementos pendientes de revisión.', 'No items are waiting for review.'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  }
});

test('translates dynamic email matching, empty states, phone activity, and internal call notes both ways', () => {
  const pairs = [
    ['Asociaciones de mensajes demo · persistidas solo localmente · Gmail desconectado.', 'Demo message matches · stored locally only · Gmail disconnected.'],
    ['Cargando asociaciones de mensajes ficticios desde la base local…', 'Loading demo message matches from the local database…'],
    ['Sin asociación · pendiente de clasificar', 'Unmatched · awaiting classification'],
    ['Coincidencia ambigua · requiere revisión humana', 'Ambiguous match · human review required'],
    ['Contenido sintético para revisión local. Ningún mensaje se envió.', 'Synthetic content for local review. No message was sent.'],
    ['Clasificación pendiente', 'Classification pending'],
    ['Asociación guardada', 'Match saved'],
    ['clasificación local', 'local classification'],
    ['No se envió ningún correo real desde esta demo.', 'No real email was sent from this demo.'],
    ['Mensaje sintético de demostración.', 'Synthetic demo message.'],
    ['Clasificación pendiente · cola local', 'Classification pending · local queue'],
    ['Enviar a clasificación · revisión humana', 'Submit for classification · human review'],
    ['Cargando más propuestas locales…', 'Loading more local proposals…'],
    ['Registro de llamada sintético', 'Synthetic call record'],
    ['No se encontró la llamada demo relacionada.', 'The related demo call was not found.'],
    ['La nota interna local se quitará de este navegador. No afecta la actividad fuente ni envía información.', 'The local internal note will be removed from this browser. The source activity is unaffected and no information is sent.'],
    ['Cambiar asociación · demo', 'Change match · demo'],
    ['Asociar actividad · demo', 'Match activity · demo'],
    ['El vínculo se guarda localmente para esta actividad sintética. No se inicia una llamada ni se envía SMS.', 'The match is stored locally for this synthetic activity. No call is placed and no SMS is sent.'],
    ['La vista se aplica a los datos ficticios locales de esta sesión.', 'The view applies to this session’s local demo data.'],
    ['No hay actividad ficticia que coincida con estos filtros.', 'No fictional activity matches these filters.'],
    ['Notas internas locales', 'Local internal notes'],
    ['Añadir nota interna', 'Add internal note'],
    ['Nota interna ficticia: se guarda en localStorage de este navegador y no se envía por SMS, email ni a Vonage.', 'Fictional internal note: saved in this browser localStorage and not sent by SMS, email, or Vonage.'],
    ['Claim demo para asociar', 'Demo claim to match'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  }
  assert.equal(translatePortalPreviewText('No se pudieron cargar las asociaciones: timeout', 'en'), 'Could not load message matches: timeout');
  assert.equal(translatePortalPreviewText('Could not load message matches: timeout', 'es'), 'No se pudieron cargar las asociaciones: timeout');
  assert.equal(translatePortalPreviewText('No hay emails asociados al expediente OCS-26-01482. Puedes revisar “Needs matching” para clasificar mensajes manualmente.', 'en'), 'No emails are locally matched to case OCS-26-01482. Review “Needs matching” to classify messages manually.');
  assert.equal(translatePortalPreviewText('No emails are locally matched to case OCS-26-01482. Review “Needs matching” to classify messages manually.', 'es'), 'No hay emails asociados al expediente OCS-26-01482. Puedes revisar “Needs matching” para clasificar mensajes manualmente.');
});

test('translates the document, template, signature, and partner portal workspaces', () => {
  for (const [english, spanish] of [
    ['Document operations', 'Operaciones documentales'],
    ['Local API QA · agency text templates · synthetic data. The demo PDF uses fixed values and downloads locally; it is not attached, signed, shared, or sent.', 'API QA local · templates de texto por agencia · datos sintéticos. El PDF demo usa valores fijos, se descarga localmente y no se adjunta, firma, comparte ni envía.'],
    ['＋ New draft', '＋ Nuevo borrador'],
    ['Archive item', 'Archivar'], ['Archive template', 'Archivar plantilla'],
    ['Archive property', 'Archivar propiedad'], ['Archive policy', 'Archivar póliza'],
    ['Restore property', 'Restaurar propiedad'], ['Restore policy', 'Restaurar póliza'],
    ['Map output field names to allowed values from the demo context. The result is a locally generated text PDF; it does not fill in or modify an uploaded PDF.', 'Asocia nombres de campo de salida con valores permitidos del contexto demo. El archivo resultante es texto PDF generado localmente; no rellena ni modifica un PDF cargado.'],
    ['Destination field', 'Campo destino'],
    ['Remove', 'Quitar'],
    ['＋ Add target mapping', '＋ Agregar campo'],
    ['Content · plain text; allowed placeholders: {{agency.name}}, {{client.name}}, {{claim.number}}, {{claim.lossDate}}, {{claim.lossType}}, {{claim.region}}', 'Contenido · texto plano; placeholders permitidos: {{agency.name}}, {{client.name}}, {{claim.number}}, {{claim.lossDate}}, {{claim.lossType}}, {{claim.region}}'],
    ['Records saved in the local API and illustrative fixtures are clearly separated; no external service is connected.', 'Registros guardados en el API local y fixtures ilustrativos claramente separados; ningún servicio externo está conectado.'],
    ['The table and library below are visual demo fixtures. The persisted, permission-filtered list is above.', 'La tabla y biblioteca de abajo son fixtures visuales de demostración. La lista persistida y filtrada por permisos está arriba.'],
    ['Document case file · Local API', 'Expediente documental · API local'],
    ['Synthetic data persisted locally · the server applies claim scope, classification, and mortgage visibility · metadata only, no files or download links.', 'Datos sintéticos persistidos localmente · el servidor aplica el scope del claim, clasificación y visibilidad hipotecaria · solo metadata, sin archivos ni enlaces de descarga.'],
    ['Search file name', 'Buscar nombre de archivo'],
    ['The current role cannot view documents.', 'El rol actual no tiene permiso para consultar documentos.'],
    ['Checking local permissions…', 'Verificando permisos locales…'],
    ['Loading document metadata…', 'Cargando metadata de documentos…'],
    ['Local document list not requested.', 'Lista documental local no consultada.'],
    ['No documents match these filters for this role.', 'No hay documentos que coincidan con estos filtros para este rol.'],
    ['Open client', 'Abrir cliente'],
    ['Document activity · local demo', 'Actividad documental · demo local'],
    ['Only synthetic events saved in this browser session. This is not a server audit log.', 'Solo eventos sintéticos guardados en esta sesión del navegador. No es un registro de auditoría del servidor.'],
    ['Back to documents', 'Volver a documentos'],
    ['Search activity', 'Buscar actividad'],
    ['Search document activity', 'Buscar actividad documental'],
    ['Review · demo', 'Revisar · demo'],
    ['Preview · demo', 'Vista previa · demo'],
    ['Required documents', 'Documentos requeridos'],
    ['Private agency vault', 'Bóveda privada de la agencia'],
    ['Needs review', 'Requiere revisión'],
    ['Manage templates', 'Gestionar plantillas'],
    ['Template field mapping', 'Mapeo de campos de plantilla'],
    ['Generation rules', 'Reglas de generación'],
    ['Electronic signatures', 'Firmas electrónicas'],
    ['Signature packets', 'Paquetes de firma'],
    ['Audit trail', 'Registro de auditoría'],
    ['Mitigation partner portal', 'Portal del socio de mitigación'],
    ['Folder view', 'Vista de carpetas'],
    ['All folders', 'Todas las carpetas'],
    ['All files', 'Todos los archivos'],
    ['Client-visible', 'Visible para el cliente'],
    ['Client uploads', 'Archivos del cliente'],
    ['Review queue', 'Cola de revisión'],
    ['Originals preserved', 'Originales conservados'],
    ['All envelopes', 'Todos los sobres'],
    ['Needs my action', 'Requiere mi acción'],
    ['Waiting on signer', 'Esperando al firmante'],
    ['Internal until approved', 'Interno hasta aprobación'],
    ['Simulate reminder · demo only', 'Simular recordatorio · solo demo'],
    ['Simulated steps are non-binding and create no signed file.', 'Los pasos simulados no son vinculantes y no crean un archivo firmado.'],
  ]) {
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
  }
});

test('translates finance, reports, and local AI demo controls', () => {
  for (const [english, spanish] of [
    ['Financial activity', 'Actividad financiera'],
    ['Payments to verify', 'Pagos por verificar'],
    ['Unmatched entries', 'Registros sin coincidencia'],
    ['Claim match', 'Coincidencia de claim'],
    ['Carrier payment', 'Pago de aseguradora'],
    ['Source row', 'Fila de origen'],
    ['Insights / Agency performance', 'Análisis / Rendimiento de agencia'],
    ['Reports & analytics', 'Reportes y análisis'],
    ['Claims opened', 'Claims abiertos'],
    ['Tasks completed on time', 'Tareas completadas a tiempo'],
    ['OCS Intelligence / Agency copilot', 'Inteligencia OCS / Copiloto de agencia'],
    ['Suggested next actions', 'Siguientes acciones sugeridas'],
    ['Create internal task', 'Crear tarea interna'],
    ['Change financial records', 'Cambiar registros financieros'],
    ['Usage this month', 'Uso este mes'],
    ['Open AI policy settings', 'Abrir configuración de políticas de IA'],
  ]) {
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
  }
});

test('translates the read-only finance mirror and reconciliation annotations in both directions', () => {
  for (const [spanish, english] of [
    ['Filas sintéticas de solo lectura · las asociaciones y notas viven en OCS local.', 'Synthetic rows are read-only · associations and notes stay in local OCS.'],
    ['La vista necesita una sesión demo local activa para mostrar el mirror financiero.', 'An active local demo session is required to show the financial mirror.'],
    ['La respuesta del mirror no tiene el formato esperado.', 'The mirror response has an unexpected format.'],
    ['El resumen del mirror no tiene el formato esperado.', 'The mirror summary has an unexpected format.'],
    ['No se pudo conectar con el API local. Comprueba que esté disponible e inténtalo de nuevo.', 'Could not connect to the local API. Check that it is available and try again.'],
    ['No se pudo cargar el mirror local.', 'Could not load the local mirror.'],
    ['Anotación de conciliación', 'Reconciliation annotation'],
    ['Solo se guarda en OCS local. No modifica el archivo fuente ni envía información.', 'Saved in local OCS only. It does not modify the source file or send information.'],
    ['Referencia existente', 'Existing reference'],
    ['Revisión manual', 'Manual review'],
    ['Sin anotación local', 'No local annotation'],
    ['Editar anotación', 'Edit annotation'],
    ['Editar anotación local de', 'Edit local annotation for'],
    ['Crear anotación local para', 'Create local annotation for'],
    ['Con coincidencia', 'Matched records'],
    ['Todos los periodos', 'All periods'],
    ['Todas las pestañas', 'All sheets'],
    ['Pago de aseguradora', 'Carrier payment'],
    ['Ingreso de agencia', 'Agency receipt'],
    ['Cheque notificado', 'Check notification'],
    ['Gasto', 'Expense'],
    ['Más reciente', 'Newest'],
    ['Más antiguo', 'Oldest'],
    ['Cliente / claim demo', 'Demo client / claim'],
    ['Importe ficticio', 'Fictional amount'],
    ['Rango de fechas', 'Date range'],
    ['Conciliación', 'Reconciliation'],
    ['Ordenar', 'Sort'],
    ['Referencia, cliente o claim', 'Reference, client, or claim'],
    ['7 días', '7 days'],
    ['30 días', '30 days'],
    ['Orden', 'Order'],
    ['Resumen y filas ocultos para este rol.', 'Summary and rows are hidden for this role.'],
    ['Sin permiso para consultar esta vista', 'No permission to view this data'],
    ['No hay filas que coincidan con estos filtros.', 'No rows match these filters.'],
    ['No hay filas sintéticas para esta búsqueda.', 'No synthetic rows for this search.'],
    ['Sin claim asociado', 'No linked claim'],
    ['Nota local', 'Local note'],
    ['Cliente demo', 'Demo client'],
    ['Sin datos', 'No data'],
    ['Selecciona un claim para usar el estado Asociado.', 'Select a claim to use the Associated status.'],
    ['La nota no puede superar 500 caracteres.', 'The note cannot exceed 500 characters.'],
    ['Guardando anotación local…', 'Saving local annotation…'],
    ['Anotación guardada solo en localStorage · fuente de solo lectura sin conexión', 'Annotation saved in localStorage only · offline read-only source'],
    ['Anotación guardada en el API local · la fuente permanece intacta', 'Annotation saved to the local API · the source remains unchanged'],
    ['Anotación eliminada localmente · fila sintética intacta', 'Annotation deleted locally · synthetic row remains intact'],
    ['Esta perspectiva puede consultar, pero no anotar conciliaciones.', 'This view can read but cannot annotate reconciliations.'],
    ['Esta perspectiva no puede editar conciliaciones.', 'This view cannot edit reconciliations.'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  for (const [english, spanish] of [
    ['Financial activity · source mirror', 'Actividad financiera · espejo de fuente'],
    ['Source sheet', 'Hoja de origen'],
    ['Filtered synthetic carrier payments · read-only', 'Pagos sintéticos de carrier filtrados · solo lectura'],
    ['Records matched', 'Registros asociados'],
    ['Matching counts cover the full filtered snapshot', 'Los conteos de asociaciones cubren toda la instantánea filtrada'],
    ['Entries to review', 'Movimientos por revisar'],
    ['Filtered snapshot · verify before linking', 'Instantánea filtrada · verifica antes de asociar'],
    ['Snapshot only · source not connected', 'Solo instantánea · fuente no conectada'],
    ['Leads', 'Prospectos'],
    ['Transactions', 'Transacciones'],
  ]) {
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
  }
  for (const [value, english, spanish] of [
    ['carrier-payment', 'Carrier payment', 'Pago de aseguradora'],
    ['agency-receipt', 'Agency receipt', 'Ingreso de agencia'],
    ['check-received', 'Check notification', 'Cheque notificado'],
    ['expense', 'Expense', 'Gasto'],
    ['lead', 'Lead', 'Prospecto'],
  ]) {
    assert.equal(translatePortalPreviewText(value, 'en'), english);
    assert.equal(translatePortalPreviewText(value, 'es'), spanish);
  }
  assert.equal(translatePortalPreviewText('Gastos · source mirror', 'en'), 'Expenses · source mirror');
  assert.equal(translatePortalPreviewText('Gastos · source mirror', 'es'), 'Gastos · espejo de fuente');
  for (const [sheet, english] of [['Leads', 'Leads'], ['Transactions', 'Transactions'], ['Gastos', 'Expenses'], ['Entradas', 'Income']]) {
    assert.equal(translatePortalPreviewText(`${sheet} · source mirror`, 'en'), `${english} · source mirror`);
    const spanish = { Leads: 'Prospectos', Transactions: 'Transacciones', Gastos: 'Gastos', Entradas: 'Entradas' }[sheet];
    assert.equal(translatePortalPreviewText(`${sheet} · source mirror`, 'es'), `${spanish} · espejo de fuente`);
  }
  for (const [spanish, english] of [['Asociado · demo', 'Associated · demo'], ['Revisar · demo', 'Review · demo'], ['Pendiente · demo', 'Pending · demo']]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  }
  assert.equal(translatePortalPreviewText('2 filas en esta vista · 2 cargadas · snapshot SYNTHETIC-READONLY · versión 3', 'en'), '2 rows in this view · 2 loaded · snapshot SYNTHETIC-READONLY · version 3');
  assert.equal(translatePortalPreviewText('2 rows in this view · 2 loaded · snapshot SYNTHETIC-READONLY · version 3', 'es'), '2 filas en esta vista · 2 cargadas · snapshot SYNTHETIC-READONLY · versión 3');
  assert.equal(translatePortalPreviewText('Claim asociado · nota libre · associated · v2', 'en'), 'Associated claim · nota libre · Associated · v2');
  assert.equal(translatePortalPreviewText('Associated claim · free note · Associated · v2', 'es'), 'Claim asociado · free note · Asociado · v2');
  assert.equal(translatePortalPreviewText('Asociado local · TX-DEMO-001 · nota libre · Asociado · demo', 'en'), 'Associated locally · TX-DEMO-001 · nota libre · Associated · demo');
  assert.equal(translatePortalPreviewText('Associated locally · TX-DEMO-001 · free note · Associated · demo', 'es'), 'Asociado local · TX-DEMO-001 · free note · Asociado · demo');
  assert.equal(translatePortalPreviewText('¿Eliminar la anotación local de TX-DEMO-001? La fila fuente seguirá intacta.', 'en'), 'Delete the local annotation for TX-DEMO-001? The source row will remain unchanged.');
});

test('translates the synthetic report snapshot summary, export actions, and metric definition', () => {
  assert.equal(translatePortalPreviewText('Resumen sintético · datos ficticios', 'en'), 'Synthetic report snapshot · demo data');
  assert.equal(translatePortalPreviewText('Synthetic report snapshot · demo data', 'es'), 'Resumen sintético · datos ficticios');
  assert.equal(translatePortalPreviewText('Snapshot ficticio · 24 claims · Last 30 days · All adjusters · All claim types · Florida + Georgia', 'es'), 'Resumen sintético · 24 claims · Últimos 30 días · Todos los ajustadores · Todos los tipos de claim · Florida y Georgia');
  assert.equal(translatePortalPreviewText('Resumen sintético · 24 claims · Últimos 30 días · Todos los ajustadores · Todos los tipos de claim · Florida y Georgia', 'en'), 'Synthetic snapshot · 24 claims · Last 30 days · All adjusters · All claim types · Florida + Georgia');
  assert.equal(translatePortalPreviewText('Export report snapshot', 'es'), 'Exportar instantánea del reporte');
  assert.equal(translatePortalPreviewText('Export synthetic report snapshot using current filters', 'es'), 'Exportar instantánea sintética del reporte con los filtros actuales');
  for (const [source, target] of [
    ['Los KPIs del reporte se calculan sobre fixtures sintéticos de la demo; no representan datos reales ni una consulta a fuentes externas.', 'Report KPIs are calculated from synthetic demo fixtures; they do not represent real data or queries to external sources.'],
    ['Definición de métricas', 'Metric definitions'],
    ['Origen y alcance · Demo', 'Source and scope · Demo'],
    ['Reporte sintético descargado con los filtros actuales · sin datos individuales de claims.', 'Synthetic report downloaded with the current filters · no individual claim data.'],
  ]) {
    assert.equal(translatePortalPreviewText(source, 'en'), target);
    assert.equal(translatePortalPreviewText(target, 'es'), source);
  }
  assert.equal(translatePortalPreviewText('No se pudo exportar el reporte: timeout', 'en'), 'Could not export the report: timeout');
  assert.equal(translatePortalPreviewText('Could not export the report: timeout', 'es'), 'No se pudo exportar el reporte: timeout');
});

test('translates claim export filters, jobs, failures, and native revocation confirmation', async () => {
  for (const [source, target] of [
    ['CSV privado · filtros aplicados por el API local · hasta 1.000 claims · enlace temporal de 1 hora · nada se envía a servicios externos', 'Private CSV · filters applied by the local API · up to 1,000 claims · one-hour temporary link · nothing is sent to external services'],
    ['Exportaciones privadas de claims', 'Private claim exports'],
    ['Responsable del claim', 'Claim assignee'],
    ['Responsable visible', 'Visible assignee'],
    ['Guarda una solicitud para procesarla con el worker local', 'Saves a request for processing by the local worker'],
    ['Las solicitudes quedan en cola hasta iniciar el worker local. Los datos no salen de este entorno.', 'Requests remain queued until the local worker starts. Data does not leave this environment.'],
    ['Actualizando la cola local…', 'Refreshing the local queue…'],
    ['Este rol demo no puede leer la cola de exportaciones.', 'This demo role cannot read the export queue.'],
    ['Este rol no puede exportar claims.', 'This role cannot export claims.'],
    ['Este rol demo no puede leer exportaciones.', 'This demo role cannot read exports.'],
    ['Este rol demo no puede leer responsables ni exportaciones.', 'This demo role cannot read assignees or exports.'],
    ['Guardando solicitud…', 'Saving request…'],
    ['Estos filtros limitan el CSV de claims. El snapshot KPI superior sigue siendo sintético y usa sus propios filtros.', 'These filters restrict the claims CSV. The KPI snapshot above remains synthetic and uses its own filters.'],
    ['Crear exportación en cola', 'Queue export request'],
    ['Cola de exportación local', 'Local export queue'],
    ['Aún no has creado exportaciones. Usa Export para generar un CSV de los claims visibles.', 'You have not created any exports yet. Use Export to generate a CSV of visible claims.'],
  ]) {
    assert.equal(translatePortalPreviewText(source, 'en'), target);
    assert.equal(translatePortalPreviewText(target, 'es'), source);
  }
  assert.equal(translatePortalPreviewText('Create and download filtered authorized claims CSV', 'es'), 'Crear y descargar CSV filtrado de claims autorizados');
  assert.equal(translatePortalPreviewText('Claims CSV · 18 filas · Nov 1, 2026, 10:30 AM', 'en'), 'Claims CSV · 18 rows · Nov 1, 2026, 10:30 AM');
  assert.equal(translatePortalPreviewText('Exportación procesándose · aabbccdd', 'en'), 'Export processing · aabbccdd');
  assert.equal(translatePortalPreviewText('Export processing · aabbccdd', 'es'), 'Exportación procesándose · aabbccdd');
  assert.equal(translatePortalPreviewText('Actualizada Nov 1, 2026 · intentos 2 · JOB_FAILED · El historial del job se conserva; el archivo no está disponible. · servicios externos: no', 'en'), 'Updated Nov 1, 2026 · attempts 2 · JOB_FAILED · job history is retained; the file is unavailable. · external services: no');
  assert.equal(translatePortalPreviewText('¿Revocar la exportación aabbccdd? Dejará de poder descargarse; los bytes se eliminarán tras el periodo de retención.', 'en'), 'Revoke export aabbccdd? It will no longer be downloadable; the bytes will be deleted after the retention period.');
  assert.equal(translatePortalPreviewText('Revoke export aabbccdd? It will no longer be downloadable; the bytes will be deleted after the retention period.', 'es'), '¿Revocar la exportación aabbccdd? Dejará de poder descargarse; los bytes se eliminarán tras el periodo de retención.');
  assert.equal(translatePortalPreviewText('No se pudo revocar: timeout', 'en'), 'Could not revoke: timeout');
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /window\.confirm\(translatePortalPreviewText\(`¿Revocar la exportación/);
});

test('wires the finance native delete confirmation through the active interface language', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /window\.confirm\(translatePortalPreviewText\(`¿Eliminar la anotación local de \$\{item\.sourceReference\}\? La fila fuente seguirá intacta\.`,state\.uiLanguage\)\)/);
});

test('translates isolated local task and calendar demo controls both ways', () => {
  for (const [spanish, english] of [
    ['＋ Nueva tarea', '＋ New task'],
    ['Tareas persistidas · API local', 'Persisted tasks · Local API'],
    ['Datos sintéticos de PostgreSQL local · cada cambio requiere permiso y queda auditado.', 'Synthetic local PostgreSQL data · every change requires permission and is audited.'],
    ['Abrir demo sin API', 'Open demo without API'],
    ['Buscar por título', 'Search by title'],
    ['Título sintético', 'Synthetic title'],
    ['Ordenar por', 'Sort by'],
    ['Claim restringido', 'Restricted claim'],
    ['Finalizada', 'Finished'],
    ['Completa la checklist', 'Complete the checklist'],
    ['Claim vinculado', 'Linked claim'],
    ['Reintentar claims', 'Retry claims'],
    ['Reintentar responsables', 'Retry assignees'],
    ['Vencimiento', 'Task due date'],
    ['Exigir pasos requeridos antes de completar', 'Require checklist steps before completion'],
    ['La edición conserva el estado actual; usa las acciones del renglón para moverla.', 'Editing keeps the current status; use the row actions to change it.'],
    ['Volver a API local', 'Return to local API'],
    ['Título o referencia', 'Title or reference'],
    ['Todos', 'All'],
    ['Abierta', 'Open'],
    ['Recientes', 'Recent'],
    ['Aplicar', 'Apply'],
    ['Cola abierta', 'Open queue'],
    ['Editar tarea demo', 'Edit demo task'],
    ['Fecha de vencimiento', 'Deadline'],
    ['Guardar demo', 'Save demo'],
    ['Sin tareas', 'No tasks'],
    ['Mover a estado', 'Move to status'],
    ['Título, claim o ubicación', 'Title, claim, or location'],
    ['Aplicar filtros', 'Apply filters'],
    ['＋ Nuevo evento', '＋ New event'],
    ['Nuevo evento demo', 'New demo event'],
    ['Hora de inicio', 'Start time'],
    ['Fin', 'End'],
    ['Rellenar horario de ejemplo', 'Fill sample time'],
    ['Guardar evento demo', 'Save demo event'],
    ['Detalle de evento demo', 'Demo event details'],
    ['Evento guardado solo en la demo local del navegador.', 'Event saved only in this browser’s local demo.'],
    ['El rol actual no permite editar eventos demo.', 'The current role cannot edit demo events.'],
    ['Completa un título y un intervalo válido.', 'Enter a title and a valid time range.'],
    ['‹ Anterior', '‹ Previous'],
    ['Siguiente ›', 'Next ›'],
    ['Buscar tarea', 'Search tasks'],
    ['Título de tarea', 'Task title'],
    ['Abrir Tareas', 'Open Tasks'],
    ['Abrir en Tareas', 'Open in Tasks'],
    ['Citas y recordatorios', 'Appointments and reminders'],
    ['Actualizar eventos', 'Refresh events'],
    ['Título o ubicación', 'Title or location'],
    ['Evento de agencia', 'Agency event'],
    ['Sin responsable', 'No assignee'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  }
  assert.equal(translatePortalPreviewText('4 tareas ficticias.', 'en'), '4 fictional tasks.');
  assert.equal(translatePortalPreviewText('4 fictional tasks.', 'es'), '4 tareas ficticias.');
  assert.equal(translatePortalPreviewText('2 eventos ficticios.', 'en'), '2 fictional events.');
  assert.equal(translatePortalPreviewText('2 fictional events.', 'es'), '2 eventos ficticios.');
});

test('translates the external approvals queue, proposal forms, and approved-task action', () => {
  for (const [spanish, english] of [
    ['Revisión de propuestas · API local', 'Proposal review · Local API'],
    ['Cola persistida para revisión humana. Clasificar email guarda la asociación local; una propuesta de tarea interna requiere aprobación y una segunda acción explícita. Nada se envía a servicios externos.', 'Persisted queue for human review. Email classification saves a local association; an internal task proposal requires approval and a second explicit action. Nothing is sent to external services.'],
    ['＋ Nueva propuesta', '＋ New proposal'],
    ['Solo datos sintéticos en el entorno local. Email, SMS, llamadas, IA, firmas, portal y pagos son etiquetas/previas visuales; ningún servicio externo se invoca.', 'Synthetic data in the local environment only. Email, SMS, calls, AI, signatures, portal, and payments are visual labels/previews; no external service is invoked.'],
    ['Tu rol demo no tiene permiso para consultar propuestas.', 'Your demo role cannot view proposals.'],
    ['Borrador abierto desde una regla de automatización · revisión humana local · sin envío ni ejecución externa.', 'Draft opened from an automation rule · local human review · no sending or external execution.'],
    ['Confirmar acción de demo', 'Confirm demo action'],
    ['Confirmar en demo', 'Confirm in demo'],
    ['Volver', 'Back'],
    ['No hay propuestas con estos filtros. Crea una propuesta ficticia para iniciar el flujo.', 'No proposals match these filters. Create a fictional proposal to begin.'],
    ['Aplicar · crear cliente + claim', 'Apply · create client + claim'],
    ['Reintentar página', 'Retry page'],
    ['Abrir bandeja de tareas', 'Open task inbox'],
    ['Preparar tarea interna', 'Prepare internal task'],
    ['Vincula un claim en el borrador antes de aprobar para poder crear una tarea interna.', 'Link a claim in the draft before approval to create an internal task.'],
    ['Nota de revisión · opcional', 'Review note · optional'],
    ['Selecciona un claim autorizado', 'Select an authorized claim'],
    ['ID sintético del mensaje', 'Synthetic message ID'],
    ['Solo se conserva una clave de demo; no se guarda el mensaje ni sus adjuntos.', 'Only a demo key is retained; the message and its attachments are not stored.'],
    ['Alcance de la propuesta de IA', 'AI action scope'],
    ['Guardar borrador', 'Save draft'],
    ['Crear tarea interna aprobada', 'Create approved internal task'],
    ['Selecciona un responsable activo', 'Select an active assignee'],
    ['Prioridad · propuesta, editable', 'Priority · proposed, editable'],
    ['Fecha límite · propuesta editable', 'Due date · proposed, editable'],
    ['Exigir checklist antes de completar', 'Require checklist before completion'],
    ['Cargando responsables autorizados…', 'Loading authorized assignees…'],
    ['Título o resumen', 'Title or summary'],
    ['Email · borrador', 'Email · draft'],
    ['Clasificación de email', 'Email classification'],
    ['SMS · borrador', 'SMS · draft'],
    ['Propuesta IA', 'AI proposal'],
    ['Propuesta de pago', 'Payment proposal'],
    ['Firma', 'Signature'],
    ['Regla', 'Rule'],
    ['Clasificación de email · revisión', 'Email classification · review'],
    ['Acción de IA', 'AI action'],
    ['Paquete de firma', 'Signature packet'],
    ['Cambio de regla', 'Rule change'],
    ['Búsqueda autorizada', 'Authorized search'],
    ['Tarea interna', 'Internal task'],
    ['Borrador de email', 'Email draft'],
    ['Cambio visible al cliente', 'Client-visible change'],
    ['Cambio financiero · bloqueado', 'Financial change · blocked'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  assert.equal(translatePortalPreviewText('Tipo de propuesta: Clasificación de email', 'en'), 'Proposal type: Email classification');
  assert.equal(translatePortalPreviewText('Proposal type: Email classification', 'es'), 'Tipo de propuesta: Clasificación de email');
  assert.equal(translatePortalPreviewText('Nota humana: Aprobar solo el borrador.', 'en'), 'Human note: Aprobar solo el borrador.');
  assert.equal(translatePortalPreviewText('Human note: Revoke the proposal.', 'es'), 'Nota humana: Revoke the proposal.');
  assert.equal(translatePortalPreviewText('No se cargó la siguiente página: timeout', 'en'), 'Could not load the next approvals page: timeout');
  assert.equal(translatePortalPreviewText('3 propuesta(s) persistidas · agencia local · rol Admin revisor demo.', 'en'), '3 persisted proposal(s) · local agency · role Admin revisor demo.');
  assert.equal(translatePortalPreviewText('2 mostradas · demo local', 'en'), '2 shown · local demo');
});

test('translates agency support, customer requests, mitigation inbox copy, and dynamic paging both ways', () => {
  for (const [spanish, english] of [
    ['Cola de soporte · datos de agencia', 'Support queue · datos de agencia'],
    ['Datos sintéticos del API local. No se envían correos, SMS ni notificaciones.', 'Synthetic local API data. No email, SMS, or notifications are sent.'],
    ['No se pudieron verificar los permisos. La cola permanece oculta.', 'Permissions could not be verified. The queue remains hidden.'],
    ['La respuesta de soporte no pasó la validación local.', 'The support response did not pass local validation.'],
    ['Revisa el asunto y la descripción del ticket.', 'Check the ticket subject and description.'],
    ['Ticket guardado en esta agencia. No se envió ninguna notificación.', 'Ticket saved for this agency. No notification was sent.'],
    ['El estado seleccionado no es válido.', 'The selected status is invalid.'],
    ['Abierto · soporte', 'Open · support'],
    ['Verificando permisos de esta agencia…', 'Checking this agency’s permissions…'],
    ['＋ Nuevo ticket', '＋ New ticket'],
    ['Tu rol demo no puede consultar tickets internos de soporte.', 'Your demo role cannot view internal support tickets.'],
    ['Resumen del ticket ficticio', 'Fictional ticket summary'],
    ['Detalles sintéticos para esta demo', 'Synthetic details for this demo'],
    ['Asignados a mí', 'Assigned to me'],
    ['Sin responsable', 'No assignee'],
    ['No hay tickets que coincidan con estos filtros.', 'No tickets match these filters.'],
    ['Solicitudes del portal', 'Portal requests'],
    ['Bandeja del API local. El acceso se limita a claims visibles; las respuestas quedan en OCS y no activan email/SMS.', 'Local API inbox. Access is limited to visible claims; replies stay in OCS and do not trigger email/SMS.'],
    ['Filtrar por estado', 'Filter by status'],
    ['Todos los estados', 'All statuses'],
    ['Cargar más claims', 'Load more claims'],
    ['Reintentar claims', 'Retry claims'],
    ['No hay claims en el alcance de esta perspectiva.', 'No claims are in scope for this view.'],
    ['No hay solicitudes para este claim.', 'No requests for this claim.'],
    ['La solicitud nueva no puede publicar una respuesta. Pásala a revisión antes de responder.', 'A new request cannot publish a reply. Move it to review before responding.'],
    ['Crea una cita interna ligada a este claim. Solo demo local: no sincroniza calendarios ni envía avisos.', 'Create an internal appointment linked to this claim. Local demo only: calendars are not synced and notifications are not sent.'],
    ['El horario debe ser válido y la hora final posterior al inicio.', 'Enter a valid schedule with an end time after the start.'],
    ['¿Registrar esta cita en el calendario interno del claim?', 'Record this appointment in the claim’s internal calendar?'],
    ['Solicitudes del partner de mitigación', 'Mitigation partner requests'],
    ['Bandeja de agencia limitada al tenant. Las respuestas aparecen solo en el portal compartido del partner; no se envían emails ni mensajes externos.', 'Tenant-scoped agency inbox. Replies appear only in the shared partner portal; nothing is emailed or sent externally.'],
    ['Filtrar por estado', 'Filter by status'],
    ['Todos los estados', 'All statuses'],
    ['Solo lectura. Un Admin debe delegar mitigation_requests.write a este rol.', 'Read access only. An Admin must delegate mitigation_requests.write to this role.'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  assert.equal(translatePortalPreviewText('4 solicitud(es) cargadas · hay más · solo datos sintéticos', 'en'), '4 request(s) loaded · more available · synthetic data only');
  assert.equal(translatePortalPreviewText('4 request(s) loaded · more available · synthetic data only', 'es'), '4 solicitud(es) cargadas · hay más · solo datos sintéticos');
  assert.equal(translatePortalPreviewText('No se cargó la siguiente página de solicitudes: timeout', 'en'), 'Could not load the next requests page: timeout');
  assert.equal(translatePortalPreviewText('Could not load the next requests page: timeout', 'es'), 'No se cargó la siguiente página de solicitudes: timeout');
  assert.equal(translatePortalPreviewText('Claim ABC12345 · Abierto · soporte · Prioridad Alta · Responsable: tú', 'en'), 'Claim ABC12345 · Open · support · Priority High · Assigned to you');
  assert.equal(translatePortalPreviewText('Claim ABC12345 · Open · support · Priority High · Assigned to you', 'es'), 'Claim ABC12345 · Abierto · soporte · Prioridad Alta · Responsable: tú');
});

test('translates the authenticated role-capability editor and preserves version/date values', () => {
  for (const [spanish, english] of [
    ['No se pudo completar la operación.', 'The operation could not be completed.'],
    ['Restaurar como nueva versión', 'Restore as a new version'],
    ['Cargar más historial', 'Load more history'],
    ['Crear borradores de extracción de póliza', 'Create policy extraction drafts'],
    ['Revisar borradores de extracción de póliza', 'Review policy extraction drafts'],
    ['Administrar reglas de automatización', 'Manage automation rules'],
    ['Ver mirror financiero sintético', 'View synthetic finance mirror'],
    ['Ajustador', 'Adjuster'],
    ['Asistente', 'Assistant'],
    ['Contabilidad', 'Accounting'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  assert.equal(translatePortalPreviewText('3 permisos seleccionados · versión 7 · actualizado 11/1/2026, 9:40:00 AM', 'en'), '3 permissions selected · version 7 · updated 11/1/2026, 9:40:00 AM');
  assert.equal(translatePortalPreviewText('3 permissions selected · version 7 · updated 11/1/2026, 9:40:00 AM', 'es'), '3 permisos seleccionados · versión 7 · actualizado 11/1/2026, 9:40:00 AM');
  assert.equal(translatePortalPreviewText('Historial de adjuster', 'en'), 'History for adjuster');
  assert.equal(translatePortalPreviewText('History for adjuster', 'es'), 'Historial de adjuster');
  assert.equal(translatePortalPreviewText('Versión 7 · 3 permisos', 'en'), 'Version 7 · 3 permissions');
  assert.equal(translatePortalPreviewText('Version 7 · 3 permissions', 'es'), 'Versión 7 · 3 permisos');
  const savePrompt = 'Guardar permisos de assistant en esta agencia?\n\nAgregar: claims.read, tasks.write\nQuitar: ninguno\n\nEl servidor aplicará la nueva política a las siguientes solicitudes.';
  const savePromptEnglish = 'Save permissions for assistant in this agency?\n\nAdd: claims.read, tasks.write\nRemove: none\n\nThe server will apply the new policy to subsequent requests.';
  assert.equal(translatePortalPreviewText(savePrompt, 'en'), savePromptEnglish);
  assert.equal(translatePortalPreviewText(savePromptEnglish, 'es'), savePrompt);
  const restorePrompt = 'Restaurar la versión 4 de permisos para adjuster? Se guardará como un cambio nuevo y auditado; la versión actual no se elimina.';
  const restorePromptEnglish = 'Restore permission version 4 for adjuster? This will be saved as a new audited change; the current version will remain.';
  assert.equal(translatePortalPreviewText(restorePrompt, 'en'), restorePromptEnglish);
  assert.equal(translatePortalPreviewText(restorePromptEnglish, 'es'), restorePrompt);
  assert.equal(translatePortalPreviewText('Permisos guardados como versión 8. El API aplica el cambio en las siguientes solicitudes.', 'en'), 'Permissions saved as version 8. The API applies the change to subsequent requests.');
  assert.equal(translatePortalPreviewText('La versión 4 se restauró como versión 8.', 'en'), 'Version 4 was restored as version 8.');
});

test('translates agency branding admin validation and keeps tenant label/version values intact', () => {
  for (const [spanish, english] of [
    ['Teléfono', 'Phone number'],
    ['Escribe códigos de estado únicos de dos letras, separados por comas.', 'Enter unique two-letter state codes separated by commas.'],
    ['Escribe una URL pública válida.', 'Enter a valid public URL.'],
    ['Usa una URL HTTP o HTTPS pública, sin usuario ni contraseña.', 'Use a public HTTP or HTTPS URL without a username or password.'],
    ['Configuración guardada en la agencia seleccionada y aplicada a su espacio. Los cambios se auditan; no conectan correo, dominio, pagos ni servicios externos.', 'Settings were saved for the selected agency and applied to its workspace. Changes are audited; email, domains, payments, and external services are not connected.'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  assert.equal(translatePortalPreviewText('Perfil y marca guardados para Coastal Demo · versión 9.', 'en'), 'Profile and branding saved for Coastal Demo · version 9.');
  assert.equal(translatePortalPreviewText('Profile and branding saved for Coastal Demo · version 9.', 'es'), 'Perfil y marca guardados para Coastal Demo · versión 9.');
  assert.equal(translatePortalPreviewText('Coastal Demo · configuración versión 9', 'en'), 'Coastal Demo · settings version 9');
  assert.equal(translatePortalPreviewText('Coastal Demo · settings version 9', 'es'), 'Coastal Demo · configuración versión 9');
});

test('role permission reconciliation copy has explicit Spanish and English pairs', () => {
  for (const [spanish, english] of [
    ['El acuse de la actualización no se confirmó. Se releerán los permisos vigentes y el historial. La coincidencia de valores no atribuye el cambio a este envío.', 'The update acknowledgement was not confirmed. Current permissions and history will be read again. Matching values do not attribute the change to this request.'],
    ['El acuse de la restauración no se confirmó. Se releerán los permisos vigentes y el historial. La coincidencia de valores no atribuye el cambio a este envío.', 'The restore acknowledgement was not confirmed. Current permissions and history will be read again. Matching values do not attribute the change to this request.'],
    ['El acuse sigue sin confirmarse. No repitas la operación. Se necesita releer los permisos y el historial actuales.', 'The acknowledgement remains unconfirmed. Do not repeat the operation. Current permissions and history must be read again.'],
    ['El acuse sigue sin confirmarse. Los permisos y el historial actuales están cargados; no se atribuye el cambio a este envío. Revisa ambos antes de iniciar otra operación.', 'The acknowledgement remains unconfirmed. Current permissions and history are loaded; the change is not attributed to this request. Review both before starting another operation.'],
    ['Permisos e historial vigentes consultados. No se repetirá este envío; revisa ambos antes de iniciar otro cambio.', 'Current permissions and history read. This request will not be repeated; review both before starting another change.'],
  ]) {
    assert.equal(translateStaffRoleCapabilityText(spanish, 'en'), english, spanish);
    assert.equal(translateStaffRoleCapabilityText(english, 'es'), spanish, english);
  }
});

test('static Spanish UI literals in the current authenticated admin surfaces have an English pair', async () => {
  const {translateStaffTaskRuntimeText}=await import('./staff-task-runtime-i18n.js');
  const files = [
    './staff-core-claim-loader.js',
    './staff-portfolio-loader.js',
    './staff-task-reader.js',
    './staff-task-mutations.js',
    './staff-task-checklist-preflight.js','./staff-checklist-mutation-view.js','./staff-checklist-creation.js','./staff-checklist-creation-journal.js',
    './staff-task-creation-journal.js',
    './staff-task-mutation-refresh.js',
    './staff-task-mutation-view.js',
    './staff-checklist-mutations.js',
    './staff-checklist-mutation-refresh.js',
    './staff-checklist-mutation-view.js',
    './staff-activity-reader.js',
    './staff-notes-reader.js',
    './staff-relationship-history-reader.js',
    './staff-relationship-restore.js',
    './staff-relationship-restore-refresh.js',
    './staff-auth-gate-view.js',
    './admin-settings-view.js',
    './staff-role-capabilities-admin.js',
    './role-capability-labels.js',
    './staff-agency-branding-admin.js',
    './staff-agency-closure-assessment.js',
    './support-ticket-workspace.js',
    './staff-access-policies-admin.js',
    './staff-custom-fields-admin.js',
    './staff-client-directory.js',
    './staff-document-library.js',
    './import-studio-view.js',
    './staff-auth-session.js',
    './staff-claims-workspace.js','./staff-claim-view-record.js',
    './staff-welcome-approvals.js',
    './staff-claim-document-panel.js',
    './staff-task-inbox.js',
    './email-attachment-policy.js',
    './attachment-quarantine-workspace.js',
    './platform-operator-admin.js',
    './email-intake-drafts.js',
  ];
  for (const file of files) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    const literals = [...new Set([...source.matchAll(/'((?:\\.|[^'\\])*)'/g)].map((match) => match[1]))];
    const untranslated = literals.filter((value) => /[áéíóúñ¿¡]/i.test(value)
      && !['· hay más', 'Responsable: tú'].includes(value)
      && translatePortalPreviewText(value, 'en') === value
      && !(file==='./staff-auth-gate-view.js'&&translateStaffClaimWorkflowText(value,'en')&&translateStaffClaimWorkflowText(value,'en')!==value)
      && !(file==='./staff-role-capabilities-admin.js'&&translateStaffRoleCapabilityText(value,'en')&&translateStaffRoleCapabilityText(value,'en')!==value)
      && !(['./staff-auth-gate-view.js','./staff-task-mutations.js','./staff-task-creation-journal.js','./staff-task-mutation-view.js','./staff-task-checklist-preflight.js','./staff-checklist-mutation-view.js','./staff-checklist-creation.js','./staff-checklist-creation-journal.js'].includes(file)&&translateStaffTaskRuntimeText(value,'en')&&translateStaffTaskRuntimeText(value,'en')!==value));
    assert.deepEqual(untranslated, [], `${file} contains untranslated Spanish UI literals`);
  }
});

test('every Spanish static text and accessible label in index sections has an English pair', async () => {
  const html = await fullDemoShellHtml;
  const sections = [...html.matchAll(/<section\b[\s\S]*?<\/section>/gi)].map((match) => match[0]);
  const missing = [];
  for (const [sectionIndex, section] of sections.entries()) {
    const clean = section.replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<style\b[\s\S]*?<\/style>/gi, '');
    const candidates = [
      ...[...clean.matchAll(/>([^<>]+)</g)].map((match) => match[1]
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim()),
      ...[...clean.matchAll(/(?:placeholder|aria-label|aria-description|title|alt)="([^"]*)"/g)].map((match) => match[1].trim()),
    ];
    for (const value of candidates) {
      if (/[áéíóúñ¿¡]/i.test(value) && translatePortalPreviewText(value, 'en') === value) {
        missing.push({ sectionIndex, value });
      }
    }
  }
  assert.equal(sections.length, 31, 'the static inventory includes all 31 primary UI sections');
  assert.deepEqual(missing, []);
});

test('translates staff visibility, custom fields, client verification, and document library controls', () => {
  for (const [spanish, english] of [
    ['Información hipotecaria', 'Mortgage information'],
    ['Seleccionar rol para política de acceso', 'Select a role for the access policy'],
    ['Guardar política', 'Save policy'],
    ['Restringido bloquea la lectura y edición para todos los roles excepto Admin; los alcances por rol configurados abajo no se aplican.', 'Restricted blocks reading and editing for every role except Admin; the role scopes configured below do not apply.'],
    ['Clave estable · minúsculas y guion bajo', 'Stable key · lowercase with underscores'],
    ['Número', 'Numeric input'],
    ['Sí / no', 'Yes / no'],
    ['Clasificación', 'Data classification'],
    ['Aún no hay clientes visibles para tu rol.', 'No clients are visible to your role yet.'],
    ['Verificación de contacto · DEMO', 'Contact verification · DEMO'],
    ['Simulación local. No se envía email ni SMS y este resultado no confirma control del destino.', 'Local simulation. No email or SMS is sent, and this result does not verify control of the destination.'],
    ['Este desafío ya se había creado; solicita uno nuevo para mostrar el código.', 'This challenge was already created; request a new one to display its code.'],
    ['Metadatos de documentos de la agencia con permisos del servidor. Esta vista no descarga archivos ni cambia clasificación o visibilidad.', 'Agency document metadata scoped by server permissions. This view does not download files or change classification or visibility.'],
    ['Acción disponible: solo consulta de metadatos', 'Available action: view metadata only'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
});

test('translates dynamic staff admin confirmations and preserves records, versions, codes, and dates', () => {
  const policyPrompt = 'Guardar reglas de alcance y visibilidad para adjuster?\n\nclients.read\nclaims.read\n\nEl servidor aplicará estos límites a las siguientes solicitudes.';
  const policyPromptEnglish = 'Save scope and visibility rules for adjuster?\n\nclients.read\nclaims.read\n\nThe server will enforce these limits on subsequent requests.';
  assert.equal(translatePortalPreviewText(policyPrompt, 'en'), policyPromptEnglish);
  assert.equal(translatePortalPreviewText(policyPromptEnglish, 'es'), policyPrompt);
  assert.equal(translatePortalPreviewText('Restaurar la versión 3 de assistant? Se creará una nueva versión auditada y no se borrará la configuración actual.', 'en'), 'Restore version 3 of assistant? A new audited version will be created, and the current settings will not be deleted.');
  assert.equal(translatePortalPreviewText('¿Quieres archivar “Mortgage Notes”? Los valores existentes se conservan.', 'en'), 'Do you want to archive “Mortgage Notes”? Existing values will be preserved.');
  assert.equal(translatePortalPreviewText('client_mortgage_status · client · select · sensitive · versión 7 · obligatorio', 'en'), 'client_mortgage_status · client · Selection · Sensitive · version 7 · required');
  assert.equal(translatePortalPreviewText('client_mortgage_status · client · Selection · Sensitive · version 7 · required', 'es'), 'client_mortgage_status · client · Selección · Sensible · versión 7 · obligatorio');
  assert.equal(translatePortalPreviewText('Código local: 482916', 'en'), 'Local code: 482916');
  assert.equal(translatePortalPreviewText('Resultado de la simulación: simulated.', 'en'), 'Simulation result: simulated.');
  assert.equal(translatePortalPreviewText('¿Eliminar a Demo Client? Se marcará como eliminado y dejará de aparecer en las carteras activas. El registro se puede restaurar con los controles de administración de la agencia.', 'en'), 'Delete Demo Client? The record will be marked deleted and removed from active directories. An agency Admin can restore it.');
  assert.equal(translatePortalPreviewText('Estado: quarantined · escaneo: pending', 'en'), 'Status: Quarantined · scan: Pending');
  assert.equal(translatePortalPreviewText('Clasificación: internal · Visible al cliente', 'en'), 'Classification: Internal · Client-visible');
});

test('translates the synthetic import center while retaining read-only and human-approval boundaries', () => {
  for (const [spanish, english] of [
    ['Elige qué colecciones se incluirían en una futura importación aprobada.', 'Choose which collections would be included in a future approved import.'],
    ['Relaciona columnas sintéticas con los campos permitidos de OCS.', 'Match synthetic columns to allowed OCS fields.'],
    ['Resuelve duplicados y datos incompletos; nada se importa automáticamente.', 'Resolve duplicates and incomplete data; nothing is imported automatically.'],
    ['Solo datos sintéticos', 'Synthetic data only'],
    ['ID externo sintético', 'Synthetic external ID'],
    ['Versión opaca de origen · demo', 'Opaque source revision · demo'],
    ['Versión de origen', 'Source revision'],
    ['Número de claim', 'Claim number'],
    ['Preparar para revisión · no importar', 'Prepare for review · do not import'],
    ['Google Sheets permanece en solo lectura. Esta demo solo presenta filas sintéticas y no incluye transacciones, cheques, gastos ni datos bancarios.', 'Google Sheets remains read-only. This demo shows synthetic rows only and includes no transactions, checks, expenses, or banking data.'],
    ['No hay propuestas de importación en esta agencia demo.', 'No import proposals for this demo agency.'],
    ['Revertir importación', 'Reverse import'],
    ['Más recientes primero', 'Newest first'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  assert.equal(translatePortalPreviewText('Colecciones disponibles para ClaimWizard · datos de muestra; no se consultó el servicio.', 'en'), 'Collections available for ClaimWizard · sample data; the service was not queried.');
  assert.equal(translatePortalPreviewText('12 candidatas · 4 ya importadas · 2 necesitan revisión. No se crea ningún claim.', 'en'), '12 candidates · 4 already imported · 2 need review. No claims are created.');
  assert.equal(translatePortalPreviewText('Resumen: 12 candidatas · 4 coincidencias · 2 conflictos · 1 inválidas · 3 ya importadas · 2 omitidas · 1 separadas.', 'en'), 'Summary: 12 candidates · 4 matches · 2 conflicts · 1 invalid · 3 already imported · 2 omitted · 1 separated.');
  assert.equal(translatePortalPreviewText('Propuesta IMP-123456 · versión 4 · 11/1/2026', 'en'), 'Proposal IMP-123456 · version 4 · 11/1/2026');
  assert.equal(translatePortalPreviewText('No se cargó la siguiente página de importaciones: timeout', 'en'), 'Could not load the next import page: timeout');
});

test('translates the exact email/SMS intake inventory while preserving synthetic fixture data', () => {
  const inventory = [
    ['Escribe el nombre ficticio del cliente (máximo 200 caracteres).', 'Enter the fictional client name (200 characters maximum).'],
    ['El teléfono de ejemplo supera 40 caracteres.', 'The example phone number exceeds 40 characters.'],
    ['La dirección ficticia es obligatoria (máximo 200 caracteres).', 'The fictional address is required (200 characters maximum).'],
    ['La ciudad es obligatoria (máximo 100 caracteres).', 'The city is required (100 characters maximum).'],
    ['Usa un código de estado de dos letras.', 'Use a two-letter state code.'],
    ['El ZIP ficticio es obligatorio (máximo 16 caracteres).', 'The fictional ZIP code is required (16 characters maximum).'],
    ['Selecciona un tipo de pérdida válido.', 'Select a valid loss type.'],
    ['Selecciona un estado de hipoteca válido.', 'Select a valid mortgage status.'],
    ['Selecciona un estado de escrow válido.', 'Select a valid escrow status.'],
    ['La fecha de verificación hipotecaria no es válida.', 'The mortgage verification date is invalid.'],
    ['Selecciona una fecha válida.', 'Select a valid date.'],
    ['Email sintético', 'Synthetic email'],
    ['La propuesta de revisión no tiene un ID válido.', 'The review proposal does not have a valid ID.'],
    ['El borrador ya está vinculado a una revisión activa.', 'The draft is already linked to an active review.'],
    ['Teléfono sintético', 'Synthetic phone'],
    ['Dirección ficticia *', 'Fictional address *'],
    ['Tipo de pérdida *', 'Loss type *'],
    ['Fecha de pérdida *', 'Date of loss *'],
    ['Última verificación de hipoteca', 'Last mortgage verification'],
    ['en revisión humana', 'under human review'],
    ['pendiente de clasificación humana', 'pending human classification'],
    ['Los valores sugeridos son inventados para esta demo y no se extrajeron de ningún email real.', 'Suggested values are fictional for this demo and were not extracted from any real email.'],
    ['Los datos son inventados y requieren clasificación humana. Guardar aquí no crea un cliente ni un expediente real.', 'The data is fictional and requires human classification. Saving here does not create a real client or claim file.'],
    ['pendiente de clasificación', 'pending classification'],
    ['Abrir revisión', 'Open review'],
    ['Revisión API local no disponible', 'Local review API unavailable'],
    ['La aplicación backend de intake está limitada a emails sintéticos; el borrador SMS permanece local.', 'The intake backend is limited to synthetic emails; the SMS draft stays local.'],
    ['El flujo API de revisión funciona solo en desarrollo local y requiere permisos approvals.write.', 'The review API flow works only in local development and requires approvals.write permission.'],
    ['SMS entrante de número sin coincidencia · fixture sintético', 'Incoming SMS from unmatched number · synthetic fixture'],
    ['Borrador local eliminado. No se modificó ningún cliente/claim.', 'Local draft deleted. No client or claim was changed.'],
  ];
  for (const [spanish, english] of inventory) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  for (const [spanish, english] of [
    ['El mensaje de origen no pertenece a un fixture local.', 'The source message is not a local fixture.'],
    ['Revisa el formato del email de ejemplo.', 'Check the example email format.'],
    ['El prestamista ficticio supera 160 caracteres.', 'The fictional lender exceeds 160 characters.'],
    ['El borrador ya no existe; actualiza la vista.', 'The draft no longer exists; refresh the view.'],
    ['Este mensaje ya tiene un borrador de cliente y claim.', 'This message already has a client and claim draft.'],
    ['El borrador local ya no existe.', 'The local draft no longer exists.'],
    ['Nombre ficticio del cliente *', 'Fictional client name *'],
    ['Ej.: Jordan Sample', 'E.g.: Jordan Sample'],
    ['Moho', 'Mold'],
    ['Agua', 'Water'],
    ['Viento', 'Wind'],
    ['Huracán', 'Hurricane'],
    ['Incendio', 'Fire'],
    ['Otro', 'Other'],
    ['Ciudad *', 'City *'],
    ['Estado · dos letras *', 'State · two letters *'],
    ['ZIP ficticio *', 'Fictional ZIP *'],
    ['Prestamista hipotecario ficticio', 'Fictional mortgage lender'],
    ['Opcional · nombre de ejemplo', 'Optional · example name'],
    ['Estado de hipoteca', 'Mortgage status'],
    ['No confirmado', 'Unconfirmed'],
    ['Pagada', 'Paid off'],
    ['Hipoteca activa', 'Active mortgage'],
    ['Hipoteca pagada', 'Paid-off mortgage'],
    ['Estado escrow', 'Escrow status'],
    ['Incluido', 'Included'],
    ['No incluido', 'Not included'],
    ['Borrador de cliente + claim · demo', 'Client + claim draft · demo'],
    ['Editar borrador de cliente + claim', 'Edit client + claim draft'],
    ['Nuevo borrador de cliente + claim', 'New client + claim draft'],
    ['Borrador cliente + claim · pendiente de clasificar · demo', 'Client + claim draft · pending classification · demo'],
    ['Borradores de cliente + claim sin coincidencia', 'Unmatched client + claim drafts'],
    ['No hay borradores de intake locales.', 'No local intake drafts.'],
    ['Ver', 'View'],
    ['Cerrar', 'Close'],
    ['Editar', 'Edit'],
    ['Eliminar', 'Delete'],
    ['SMS · solo borrador local', 'SMS · local draft only'],
    ['Borrador cliente + claim creado · demo', 'Client + claim draft created · demo'],
    ['Crear borrador cliente + claim', 'Create client + claim draft'],
    ['Entradas pendientes de clasificar', 'Intakes pending classification'],
    ['Abrir inbox y revisar', 'Open inbox and review'],
    ['Guardar borrador local', 'Save draft locally'],
    ['No se pudo cargar el inbox local de clasificación. Vuelve a abrir la sección.', 'Could not load the local classification inbox. Reopen the section.'],
    ['Tu rol demo no puede enviar este intake a revisión.', 'Your demo role cannot submit this intake for review.'],
    ['Intake sintético enviado a revisión humana independiente · sin Gmail, envío ni servicio externo.', 'Synthetic intake submitted for independent human review · no Gmail, sending, or external service.'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
});

test('translates intake draft summaries both ways without translating names, source titles, IDs, or dates', () => {
  const examples = [
    ['Origen: Lead form · fixture sintético email-demo-new-lead-form. Solo se guardará un borrador local; no se crea cliente/claim y no se contacta ningún servicio.', 'Source: Lead form · synthetic fixture email-demo-new-lead-form. Only a local draft will be saved; no client/claim is created and no service is contacted.'],
    ['Borrador intakedemo123 · v4 · en revisión humana.', 'Draft intakedemo123 · v4 · under human review.'],
    ['1 pendiente(s) · DEMO local', '1 pending · local DEMO'],
    ['2 borrador(es) sintético(s) · datos solo en este navegador · requieren revisión humana.', '2 synthetic draft(s) · data stays in this browser · requires human review.'],
    ['Borrador local guardado · Jordan Sample · pendiente de clasificación · sin cliente/claim real.', 'Local draft saved · Jordan Sample · pending classification · no real client/claim.'],
    ['Lead form · Winter Park, FL 32789 · Agua · pendiente de clasificación', 'Lead form · Winter Park, FL 32789 · Water · pending classification'],
    ['No se envió a revisión: OCS-ERROR-17', 'Not submitted for review: OCS-ERROR-17'],
    ['¿Eliminar el borrador local de “Jordan Sample”? No se afectará ningún cliente ni servicio externo.', 'Delete local draft for “Jordan Sample”? No client or external service will be affected.'],
  ];
  for (const [spanish, english] of examples) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  for (const [spanish, english] of [
    ['El borrador está en revisión humana y no se puede editar.', 'The draft is under human review and cannot be edited.'],
    ['El borrador está en revisión humana y no se puede eliminar.', 'The draft is under human review and cannot be deleted.'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  }
});

test('wires the intake native delete confirmation through the active interface language', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /mountEmailIntakeDrafts\(\{\s*scopeKey:localEmailIntakeScopeKey,contextKey:localEmailIntakeContextKey,legacyScopeKey:DEMO_AGENCY_ID,toast,\s*translateText:\s*value\s*=>\s*translatePortalPreviewText\(value,\s*state\.uiLanguage\),\s*confirmDelete:\s*message\s*=>\s*window\.confirm\(translatePortalPreviewText\(message,\s*state\.uiLanguage\)\)/);
});

test('email intake lifecycle outcomes stay bilingual and preserve source, address, and claim identifiers', () => {
  for (const [spanish, english] of [
    ['aprobado · pendiente de aplicar', 'approved · pending application'],
    ['rechazado · editable para corregir', 'rejected · editable to correct'],
    ['cancelado · editable para reenviar', 'cancelled · editable to resubmit'],
    ['aplicado · cliente y claim creados', 'applied · client and claim created'],
    ['El borrador está en revisión o ya fue aplicado y no se puede editar.', 'The draft is under review or already applied and cannot be edited.'],
    ['El borrador está en revisión o ya fue aplicado y no se puede eliminar.', 'The draft is under review or already applied and cannot be deleted.'],
    ['Abrir expediente', 'Open case file'],
    ['Reenviar a revisión', 'Resubmit for review'],
    ['Entradas pendientes', 'Pending intakes'],
    ['por clasificar o corregir', 'to classify or correct'],
    ['aprobados por aplicar', 'approved to apply'],
    ['El expediente aplicado no está disponible en este navegador.', 'The applied claim is unavailable in this browser.'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  }
  assert.equal(translatePortalPreviewText('Jordan Sample · Winter Park, FL 32789 · Agua · aplicado · cliente y claim creados', 'en'), 'Jordan Sample · Winter Park, FL 32789 · Water · applied · client and claim created');
  assert.equal(translatePortalPreviewText('Draft intake-abc · v4 · applied · client and claim created.', 'es'), 'Borrador intake-abc · v4 · aplicado · cliente y claim creados.');
  assert.equal(translatePortalPreviewText('1 por clasificar o corregir · 2 en revisión humana · 3 aprobados por aplicar.', 'en'), '1 to classify or correct · 2 under human review · 3 approved to apply.');
  assert.equal(translatePortalPreviewText('1 to classify or correct · 2 under human review · 3 approved to apply.', 'es'), '1 por clasificar o corregir · 2 en revisión humana · 3 aprobados por aplicar.');
});

test('translates authentication and agency-session failures while keeping access-closed messaging explicit', () => {
  for (const [spanish, english] of [
    ['No fue posible consultar la sesión del API local.', 'Could not retrieve the local API session.'],
    ['El proveedor de autenticación no está disponible; el acceso permanece cerrado.', 'The identity provider is unavailable; access remains closed.'],
    ['El API no pudo verificar la sesión de personal.', 'The API could not verify the staff session.'],
    ['La respuesta de sesión no coincide con una sesión válida de personal.', 'The session response does not match a valid staff session.'],
    ['No fue posible cargar las agencias asignadas a esta sesión.', 'Could not load the agencies assigned to this session.'],
    ['La paginación de agencias repitió un cursor.', 'Agency pagination repeated a cursor.'],
    ['No fue posible cerrar la sesión.', 'Could not end the session.'],
    ['El API no confirmó el cierre de sesión.', 'The API did not confirm sign-out.'],
    ['El alta inicial requiere una sesión verificada sin agencias.', 'Initial agency setup requires a verified session with no agencies.'],
    ['La sesión cambió mientras se creaba la agencia.', 'The session changed while the agency was being created.'],
    ['La sesión expiró. Inicia sesión otra vez.', 'The session expired. Sign in again.'],
    ['La agencia ya existe o su alta está en curso. Actualiza la lista de agencias.', 'The agency already exists or setup is in progress. Refresh the agency list.'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
});

test('translates dynamic staff scope and stale-record errors without translating record labels', () => {
  assert.equal(translatePortalPreviewText('El claim demo OCS-123 no existe o está fuera del alcance de tu rol.', 'en'), 'The claim demo OCS-123 does not exist or is outside your role scope.');
  assert.equal(translatePortalPreviewText('The claim demo OCS-123 does not exist or is outside your role scope.', 'es'), 'El claim demo OCS-123 no existe o está fuera del alcance de tu rol.');
  assert.equal(translatePortalPreviewText('La propiedad DEMO-456 cambió desde que la abriste. Actualiza y vuelve a intentarlo.', 'en'), 'The property DEMO-456 changed since you opened it. Refresh and try again.');
  assert.equal(translatePortalPreviewText('The property DEMO-456 changed since you opened it. Refresh and try again.', 'es'), 'La propiedad DEMO-456 cambió desde que la abriste. Actualiza y vuelve a intentarlo.');
  assert.equal(translatePortalPreviewText('La tarea TASK-123 no existe o está fuera del alcance de tu rol.', 'en'), 'The task TASK-123 does not exist or is outside your role scope.');
  assert.equal(translatePortalPreviewText('The task TASK-123 does not exist or is outside your role scope.', 'es'), 'La tarea TASK-123 no existe o está fuera del alcance de tu rol.');
  assert.equal(translatePortalPreviewText('La lista de pólizas no pasó la validación del cliente.', 'en'), 'The policies list did not pass client validation.');
  assert.equal(translatePortalPreviewText('The policies list did not pass client validation.', 'es'), 'La lista de pólizas no pasó la validación del cliente.');
});

test('translates authenticated staff claim counts and relationship restore while preserving keys and provider IDs', () => {
  assert.equal(translatePortalPreviewText('Pólizas · 4', 'en'), 'Policies · 4');
  assert.equal(translatePortalPreviewText('Policies · 4', 'es'), 'Pólizas · 4');
  assert.equal(translatePortalPreviewText('Pólizas y anexos · 2', 'en'), 'Policies and attachments · 2');
  assert.equal(translatePortalPreviewText('Expediente del claim · 1', 'en'), 'Claim file · 1');
  assert.equal(translatePortalPreviewText('Origen automatizado · provider-x · model-y · versión v3', 'en'), 'Automated source · provider-x · model-y · version v3');
  assert.equal(translatePortalPreviewText('Automated source · provider-x · model-y · version v3', 'es'), 'Origen automatizado · provider-x · model-y · versión v3');
  assert.equal(translatePortalPreviewText('Origen: simulación local de datos sintéticos · no IA/OCR ni apertura del archivo almacenado', 'en'), 'Source: local simulation with synthetic data · no AI/OCR or access to the stored file');
  assert.equal(translatePortalPreviewText('Source: local simulation with synthetic data · no AI/OCR or access to the stored file', 'es'), 'Origen: simulación local de datos sintéticos · no IA/OCR ni apertura del archivo almacenado');
  const spanish = 'Se volverá a vincular email-demo-abc123 con este claim, tras validar su estado actual. La acción quedará registrada; no se contactará ningún servicio externo.';
  const english = 'This will relink email-demo-abc123 to this claim after validating its current status. The action will be recorded; no external service will be contacted.';
  assert.equal(translatePortalPreviewText(spanish, 'en'), english);
  assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  assert.equal(translatePortalPreviewText('Demo lender · préstamo Current · escrow Open · verificada 2026-10-30 · Activa', 'en'), 'Demo lender · loan Current · escrow Open · verified 2026-10-30 · Active');
  assert.equal(translatePortalPreviewText('Demo lender · loan Current · escrow Open · verified 2026-10-30 · Active', 'es'), 'Demo lender · préstamo Current · escrow Open · verificada 2026-10-30 · Activa');
  assert.equal(translatePortalPreviewText('policy_source · internal · quarantined · scanner pending · 12 bytes', 'en'), 'Policy source · Internal · Quarantined · scan Pending · 12 bytes');
  assert.equal(translatePortalPreviewText('Policy source · Internal · Quarantined · scan Pending · 12 bytes', 'es'), 'Póliza de origen · Interno · En cuarentena · scanner Pendiente · 12 bytes');
});

test('translates Claims and Customer 360 local workflows in both directions', () => {
  for (const [spanish, english] of [
    ['Claims · Demo local', 'Claims · Local demo'],
    ['Crea y administra expedientes ficticios guardados en este navegador.', 'Create and manage fictional claim records saved in this browser.'],
    ['Cartera de claims', 'Claims portfolio'],
    ['Claims sintéticos de PostgreSQL local · actor de rol demo · datos separados del mock visual.', 'Synthetic local PostgreSQL claims · demo role actor · data is separate from the visual mock.'],
    ['Reintentar conexión', 'Retry connection'],
    ['Tu rol demo no tiene permiso para consultar claims.', 'Your demo role cannot view claims.'],
    ['Buscar por cliente o claim', 'Search by client or claim'],
    ['Nombre sintético o ID', 'Synthetic name or ID'],
    ['No hay claims para estos filtros o el actor demo no tiene acceso.', 'No claims match these filters, or the demo actor has no access.'],
    ['Crea y administra perfiles y claims ficticios guardados en este navegador.', 'Create and manage fictional client profiles and claims saved in this browser.'],
    ['Reintentar directorio', 'Retry directory'],
    ['＋ Cargar póliza · demo', '＋ Upload Policy · demo'],
    ['Asociar a póliza existente (opcional)', 'Link existing policy (optional)'],
    ['Sin póliza · solo expediente del cliente', 'No policy · client record only'],
    ['Cargar PDF sintético a cuarentena', 'Upload synthetic PDF to quarantine'],
    ['Todavía no hay documentos de póliza de demo para este cliente.', 'This client has no demo policy documents yet.'],
    ['Extracción y revisión deshabilitadas hasta que el archivo esté interno, disponible y escaneado limpio.', 'Extraction and review stay disabled until the file is internal, available, and scan-cleared.'],
    ['Aplicar campos…', 'Apply fields…'],
    ['Eliminar cliente', 'Delete client'],
    ['Policyholders vinculados', 'Linked policyholders'],
    ['Estado de los registros', 'Record status'],
    ['Tu rol demo no tiene permiso para consultar esta sección del expediente.', 'Your demo role cannot view this case section.'],
    ['Cargando pestaña del expediente…', 'Loading case tab…'],
    ['No hay transiciones publicadas desde esta etapa.', 'No transitions are published from this stage.'],
    ['Ver ficha y versiones', 'View record and versions'],
    ['Cargando destinatarios vinculados…', 'Loading linked recipients…'],
    ['Reintentar destinatarios', 'Retry recipients'],
    ['Policyholder vinculado', 'Linked policyholder'],
    ['Abrir hilo en Email', 'Open thread in Email'],
    ['Descargar archivo verificado', 'Download verified file'],
    ['Restaurar nota', 'Restore note'],
    ['Abrir Phone & SMS de la demo', 'Open demo Phone & SMS'],
    ['¿Tienes la póliza?', 'Do you have the policy?'],
    ['Upload Policy · empezar desde la póliza', 'Upload Policy · start from policy'],
    ['Estado (2 letras)', 'State (2-letter code)'],
    ['Responsable inicial · opcional', 'Initial assignee · optional'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
});

test('translates interpolated claim workspace states and pagination errors without changing identifiers', () => {
  assert.equal(translatePortalPreviewText('wind · intake · open · 2026-09-21', 'es'), 'Viento · Ingreso · Abierto · 2026-09-21');
  assert.equal(translatePortalPreviewText('Viento · Ingreso · Abierto · 2026-09-21', 'en'), 'Wind · Intake · Open · 2026-09-21');
  assert.equal(translatePortalPreviewText('intake · open', 'es'), 'Ingreso · Abierto');
  assert.equal(translatePortalPreviewText('Agua · 2026-09-20', 'en'), 'Water · 2026-09-20');
  assert.equal(translatePortalPreviewText('Claims · datos sintéticos de API local · rol Adjuster.', 'en'), 'Claims · synthetic local API data · role Adjuster.');
  assert.equal(translatePortalPreviewText('Expediente OCS-26-01482 · API local.', 'en'), 'Case file OCS-26-01482 · Local API.');
  for (const [spanish, english] of [
    ['Expediente · Inspección · Abierta', 'Case file · Inspection · Open'],
    ['Borrador · Aprobado · v3', 'Draft · Approved · v3'],
    ['No se pudieron consultar borradores: timeout', 'Could not load drafts: timeout'],
    ['No se cargó la siguiente página de borradores: timeout', 'Could not load the next drafts page: timeout'],
    ['No se cargó la siguiente página de documentos: timeout', 'Could not load the next documents page: timeout'],
    ['No se pudieron cargar los policyholders: timeout', 'Could not load policyholders: timeout'],
    ['No se pudieron cargar los destinatarios: timeout', 'Could not load recipients: timeout'],
    ['No se cargó la siguiente página: timeout. Las filas anteriores siguen disponibles.', 'Could not retrieve the next page: timeout. Previous rows remain available.'],
    ['Tu rol puede crear registros en esta pestaña, pero no consultar los existentes (claims.read).', 'Your role can create records in this tab, but cannot view existing ones (claims.read).'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  }
});

test('translates document metadata enums while preserving claim references, dates, and counts', () => {
  for(const [spanish,english] of [
    ['Ordenar resultados cargados','Sort loaded results'],
    ['Actualizados recientemente','Recently updated'],
    ['Actualizados primero','Least recently updated'],
    ['Nombre A–Z','Name A–Z'],
    ['Nombre Z–A','Name Z–A'],
    ['Claim / cliente A–Z','Claim / client A–Z'],
  ]){assert.equal(translatePortalPreviewText(spanish,'en'),english);assert.equal(translatePortalPreviewText(english,'es'),spanish)}
  assert.equal(translatePortalPreviewText('DEMO-CLM-1042 · policy_source · internal · available_internal · clean · Oct 22, 2026', 'es'), 'DEMO-CLM-1042 · Póliza de origen · Interno · Disponible internamente · Escaneado limpio · Oct 22, 2026');
  assert.equal(translatePortalPreviewText('DEMO-CLM-1042 · Póliza de origen · Interno · Disponible internamente · Escaneado limpio · Oct 22, 2026', 'en'), 'DEMO-CLM-1042 · Policy source · Internal · Available internally · Scan cleared · Oct 22, 2026');
  assert.equal(translatePortalPreviewText('v3 · generated_template', 'es'), 'v3 · Plantilla generada');
  assert.equal(translatePortalPreviewText('archived', 'es'), 'Archivado');
  assert.equal(translatePortalPreviewText('3 documento(s) visible(s) · Adjuster · datos sintéticos.', 'en'), '3 visible document(s) · Adjuster · synthetic data.');
  assert.equal(translatePortalPreviewText('2 templates locales · borradores', 'en'), '2 local templates · drafts');
  assert.equal(translatePortalPreviewText('2 local templates · archived', 'es'), '2 templates locales · archivados');
  assert.equal(translatePortalPreviewText('No se pudieron cargar claims para el documento: timeout', 'en'), 'Could not load claims for the document: timeout');
  assert.equal(translatePortalPreviewText('2 evento(s) visible(s) · localStorage demo.', 'en'), '2 visible event(s) · localStorage demo.');
  assert.equal(translatePortalPreviewText('2 visible event(s) · localStorage demo.', 'es'), '2 evento(s) visible(s) · localStorage demo.');
});

test('translates agency administration and migration workspace copy', () => {
  for (const [english, spanish] of [
    ['Roles & permissions', 'Roles y permisos'],
    ['Users & invitations', 'Usuarios e invitaciones'],
    ['Claim processes', 'Procesos de claims'],
    ['AI providers & limits', 'Proveedores y límites de IA'],
    ['Connector previews only. This demo stores no credentials and makes no external requests.', 'Solo vistas previas de conectores. Esta demo no guarda credenciales ni realiza solicitudes externas.'],
    ['Import & reconciliation studio', 'Estudio de importación y conciliación'],
    ['No automatic migration', 'Sin migración automática'],
    ['Data workspace builder', 'Constructor del espacio de datos'],
    ['Offline access & sync', 'Acceso y sincronización sin conexión'],
    ['Backups & recovery', 'Copias de seguridad y recuperación'],
    ['Temporary support access', 'Acceso temporal de soporte'],
    ['Support & activity audit', 'Soporte y auditoría de actividad'],
    ['Source access is read-only. OCS creates no source edits, rows, comments or deletions.', 'El acceso al origen es de solo lectura. OCS no edita el origen ni crea filas, comentarios o eliminaciones.'],
    ['Match existing customers', 'Asociar clientes existentes'],
    ['Resolve duplicate records', 'Resolver registros duplicados'],
    ['Secure document viewer', 'Visor seguro de documentos'],
    ['Offline access & sync', 'Acceso y sincronización sin conexión'],
    ['Encrypted cache', 'Caché cifrada'],
    ['Run recovery rehearsal', 'Ejecutar simulacro de recuperación'],
    ['Export audit log', 'Exportar registro de auditoría'],
    ['Assign to me', 'Asignármelo'],
    ['Candidate matches show evidence; unresolved records stay unlinked.', 'Las coincidencias candidatas muestran su evidencia; los registros no resueltos quedan sin asociar.'],
    ['Dry run only', 'Solo simulación'],
    ['Configure signatures', 'Configurar firmas'],
    ['Read-only migration source', 'Origen de migración de solo lectura'],
    ['VIEW RULES', 'REGLAS DE VISTA'],
    ['This workspace is a relational claim product with configurable views: changing the schema updates the claim experience, saved views, forms, imports and role permissions.', 'Este espacio de trabajo organiza claims de forma relacional y permite vistas configurables: los cambios de esquema actualizan la experiencia del claim, vistas guardadas, formularios, importaciones y permisos por rol.'],
    ['Plans & pricing', 'Planes y precios'],
    ['Queued local changes', 'Cambios locales en cola'],
    ['Conflicts needing review', 'Conflictos que requieren revisión'],
    ['Visibility is controlled per document, with claim-level defaults.', 'La visibilidad se controla por documento y usa valores predeterminados del claim.'],
  ]) {
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
  }
});

test('translates all seven navigation groups and the agency onboarding entry point both ways', () => {
  const expected = new Map([
    ['INICIO', 'HOME'],
    ['CLAIMS Y CLIENTES', 'CLAIMS & CLIENTS'],
    ['OPERACIONES', 'OPERATIONS'],
    ['COMUNICACIONES', 'COMMUNICATIONS'],
    ['EXPEDIENTES Y PORTALES', 'CASE FILES & PORTALS'],
    ['FINANZAS E INTELIGENCIA', 'FINANCE & INTELLIGENCE'],
    ['CONFIGURACIÓN Y ADMINISTRACIÓN', 'SETTINGS & ADMINISTRATION'],
    ['Crear Agencia de Public Adjuster', 'Create Public Adjusting Agency'],
    ['Crear agencia de demostración', 'Create demo agency'],
    ['Hola, Alex', 'Hello, Alex'],
    ['Tu equipo tiene 3 prioridades y 2 decisiones pendientes esta mañana.', 'Your team has 3 priorities and 2 decisions awaiting review this morning.'],
    ['Base de claims', 'Claims database'],
    ['Crear claim', 'Create claim'],
    ['Espacio de trabajo / Claims', 'Workspace / Claims'],
    ['Datos y contactos', 'Contact information'],
    ['Claims relacionados', 'Related claims'],
    ['Abrir conversación de email', 'Open email thread'],
    ['Abrir cliente y claim', 'Open client and claim'],
    ['Abrir Client 360 y el claim creado por este intake sintético', 'Open Client 360 and the claim created by this synthetic intake'],
    ['Cliente + claim · intake', 'Client + claim · intake'],
    ['Nuevo intake de cliente · demo', 'New client intake · demo'],
    ['Candidatos estructurados para revisión humana; sin cuerpo ni adjuntos.', 'Structured candidates for human review; no message body or attachments.'],
    ['Perfil', 'Profile'],
    ['Pólizas', 'Policies'],
    ['Hipotecas', 'Mortgages'],
    ['Solo equipo interno', 'Internal team only'],
    ['Cargando clientes…', 'Loading clients…'],
    ['Notas internas', 'Internal notes'],
    ['Editar claim', 'Edit claim'],
    ['Cuarentena privada local', 'Private local quarantine'],
    ['Aún no hay elementos en Hipotecas.', 'No items yet in Mortgages.'],
    ['Causa de la pérdida', 'Cause of loss'],
    ['Línea de tiempo de actividad', 'Activity timeline'],
    ['Etapa operativa privada vinculada al estado visible para el cliente.', 'Private operational phase mapped to customer-facing status.'],
    ['Solo lectura', 'Read only'],
    ['Operaciones / Trabajo en equipo', 'Operations / Team work'],
    ['Gestión de tareas', 'Task management'],
    ['Estudio de workflows', 'Workflow studio'],
    ['Reglas de automatización', 'Automation rules'],
    ['Operaciones / Agenda', 'Operations / Schedule'],
    ['Seguridad y controles de ejecución', 'Safety and run controls'],
    ['Lo tomo', 'I’ll take it'],
    ['Tareas · Demo local', 'Tasks · Local demo'],
    ['Crear tarea demo', 'Create demo task'],
    ['Más próximos', 'Soonest first'],
    ['La agencia demo no tiene un claim disponible para probar la regla.', 'The demo agency has no claim available to test this rule.'],
    ['¿Cancelar esta tarea? El cambio quedará auditado localmente.', 'Cancel this task? The change will be audited locally.'],
    ['Editar workflow demo', 'Edit demo workflow'],
    ['No hay eventos para estos filtros. Crea un evento demo o ajusta la búsqueda.', 'No events match these filters. Create a demo event or adjust the search.'],
    ['Buscar', 'Search'],
    ['Este rol no puede abrir tareas.', 'This role cannot open tasks.'],
    ['Vista general · Leads · Transactions · Gastos · Entradas · Dashboard · solo lectura', 'Overview · Leads · Transactions · Expenses · Income · Dashboard · read only'],
    ['Valor (separa con comas para “está en”)', 'Value (comma-separated for “is one of”)'],
    ['Prioridad', 'Priority'],
    ['Responsable', 'Owner'],
    ['Fecha y hora de inicio', 'Start date and time'],
    ['Cancelado', 'Canceled'],
  ]);
  for (const [spanish, english] of expected) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  }
});

test('agency hosting choices both state the approved dedicated-per-agency model', () => {
  const pairs = [
    ['Administración del entorno · demo', 'Demo environment administration'],
    ['Quién administra la infraestructura (propuesta)', 'Who would administer the infrastructure (proposal)'],
    ['Gestionado por OCS · entorno dedicado por agencia', 'OCS-managed · dedicated agency environment'],
    ['Infraestructura propia · entorno dedicado por agencia', 'Agency-owned infrastructure · dedicated agency environment'],
    ['Ambas opciones conservan el entorno dedicado por agencia. La demo no aprovisiona infraestructura ni crea cuentas reales.', 'Both options preserve a dedicated environment per agency. The demo provisions no infrastructure or real accounts.'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  }
});

test('translates fixed copy across dashboard, email, finance, integrations, platform admin, phone, backups, and access',()=>{
  const translations=[
    ['No hay más reservas.','There are no more reservations.'],['Cargar más workflows','Load more workflows'],['Histórica','Historical'],
    ['La respuesta del historial de extracción no es válida.','The extraction history response is invalid.'],
    ['El historial incluye un job fuera del cliente o con campos no permitidos.','The history contains a job outside the client scope or with unsupported fields.'],
    ['Los metadatos del motor de extracción no son válidos.','The extraction engine metadata is invalid.'],
    ['El borrador de extracción no coincide con el job o su alcance autorizado.','The extraction draft does not match the job or its authorized scope.'],
    ['Los metadatos del borrador de extracción no son válidos.','The extraction draft metadata is invalid.'],
    ['Los campos candidatos del borrador no son válidos.','The draft candidate fields are invalid.'],
    ['14 días','14 days'],['2 días','2 days'],['1 día','1 day'],
    ['Vista simulada de buzones de agencia. No se conecta ni envía mensajes reales.','Simulated agency mailbox view. No real messages are connected or sent.'],
    ['Resend se muestra como proveedor futuro. Ningún correo se envía desde esta demo.','Resend is shown as a future provider. This demo sends no email.'],['Español','Spanish'],
    ['Snapshot sintético de solo lectura. No hay ninguna cuenta de Sheets conectada; las notas se guardan solo en OCS local.','Synthetic read-only snapshot. No Sheets account is connected; annotations are saved only in local OCS.'],
    ['Pestañas de referencia: Leads · Transactions · Gastos · Entradas · Dashboard','Reference worksheet tabs: Leads · Transactions · Expenses · Income · Dashboard'],
    ['Demo only · sin conexión','Demo preview · offline'],['Actualización de muestra: 8:42 AM','Sample update: 8:42 AM'],
    ['Propuesta local de administración de plataforma. No hay agencias, suscripciones, medición de IA ni servicios productivos conectados.','Local platform administration proposal. No agencies, subscriptions, AI metering, or production services are connected.'],
    ['Estado de esta versión: el API es local, los servicios externos y comerciales no están configurados. Los nombres y ejemplos siguientes son datos sintéticos; no representan clientes ni estado real de producción.','This build uses a local API; external and commercial services are not configured. The following names and examples are synthetic data, not customers or actual production status.'],
    ['No existe catálogo SaaS conectado','No SaaS catalog is connected'],['Facturación no implementada','Billing is not implemented'],['Renovación','Renewal'],
    ['El API tiene solicitudes JIT persistentes y revisión de agencia. No hay proveedor OIDC configurado para que operadores globales inicien sesión en esta instancia.','The API has persistent JIT requests and agency review. No OIDC provider is configured for global operators to sign in to this instance.'],
    ['Sesión global requerida','Global session required'],
    ['Lista y ciclo de vida conectados al API. Las identidades y capacidades solo se cargan tras verificar autorización global; el rol de demo no concede acceso.','List and lifecycle are connected to the API. Identities and capabilities load only after global authorization is verified; the demo role grants no access.'],
    ['Billing y créditos IA · simulador','Billing & AI credits · simulator'],['Créditos demo restantes','Demo credits remaining'],['créditos','credits'],
    ['Escenario medio · 280 créditos ficticios · no representa medición ni costo.','Medium scenario · 280 fictional credits · not usage metering or cost.'],
    ['Bajo · 80 créditos','Low · 80 credits'],['Medio · 280 créditos','Medium · 280 credits'],['Alto · 760 créditos','High · 760 credits'],
    ['Los cambios de este simulador solo se guardan en el navegador de esta demo. Suscripciones, facturas, compras y ejecución de modelos no están conectadas.','Changes in this simulator are saved only in this demo browser. Subscriptions, invoices, purchases, and model execution are not connected.'],
    ['Consumo ficticio de créditos IA','Fictional AI credit usage'],['Español · detección automática','Spanish · automatic detection'],
    ['Vista interactiva con actividad telefónica ficticia. No se conecta a Vonage ni envía mensajes.','Interactive view with fictional phone activity. It does not connect to Vonage or send messages.'],
    ['2m 14s · grabación simulada, sin audio','2m 14s · simulated recording, no audio'],
    ['Simulación local · Oct 17 3:15 PM · Alex Parker · demo','Local simulation · Oct 17 3:15 PM · Alex Parker · demo'],
    ['Recibido en fixture sintético · Oct 17 3:22 PM · demo','Received in synthetic fixture · Oct 17 3:22 PM · demo'],
    ['Vista de propuesta. OCS no crea ni almacena copias reales aquí; las acciones disponibles solo agregan puntos ficticios a localStorage.','Proposal view. OCS does not create or store real backups here; available actions only add fictional restore points to localStorage.'],
    ['Demo local · sin conexión a almacenamiento externo, correo ni servicio de respaldo. No uses esta pantalla como prueba de recuperación ni como política de retención activa.','Local demo · no external storage, email, or backup service is connected. Do not use this screen as recovery evidence or an active retention policy.'],
    ['No se envía correo','Email is not sent'],
    ['No hay puntos de recuperación reales configurados. Los puntos de demo aparecen en “Puntos de recuperación simulados”.','No real restore points are configured. Demo points appear in “Simulated recovery points”.'],
    ['Política de conservación','Retention policy'],['Pendientes de aprobación','Pending approval'],
    ['El lifecycle JIT de la API local incluye solicitud, aprobación de agencia, activación, expiración y revocación. Esta pantalla aún guarda borradores locales; no usa OIDC ni concede acceso.','The local API JIT lifecycle includes request, agency approval, activation, expiry, and revocation. This screen still saves local drafts; it does not use OIDC or grant access.'],
    ['Los borradores de esta pantalla no se conectan con el flujo de aprobación autenticado de la API.','Drafts on this screen are not connected to the API authenticated approval workflow.'],
    ['Todavía no hay borradores locales. Usa “Create local request draft” para explorar el formulario CRUD; no se enviará una solicitud.','There are no local drafts yet. Use “Create local request draft” to explore the CRUD form; no request will be sent.'],
    ['Estado de implementación','Implementation status'],['Aprobación y revocación API','API approval and revocation'],
    ['Solo borradores locales · sin elevación','Local drafts only · no privilege elevation'],['Límite de seguridad','Security boundary'],
    ['La política de roles de agencia no es un grant de soporte. Esta pantalla no llama a la API ni habilita acceso de Superadmin a datos de agencias.','Agency role policy is not a support grant. This screen does not call the API or enable Superadmin access to agency data.'],
  ];
  for(const [spanish,english] of translations){
    assert.equal(translatePortalPreviewText(spanish,'en'),english,`Spanish → English: ${spanish}`);
    assert.equal(translatePortalPreviewText(english,'es'),spanish,`English → Spanish: ${english}`);
  }
  assert.equal(translatePortalPreviewText('Consumo ficticio de créditos IA','en'),'Fictional AI credit usage','accessible labels use the same locale map');
});

test('translates policy extraction review actions and preserves source values', () => {
  for (const [spanish, english] of [
    ['Listo para revisión', 'Ready for human review'], ['No se completó', 'Did not complete'],
    ['El proveedor de extracción está apagado; el documento no salió del entorno local.', 'The extraction provider is off; the document did not leave the local environment.'],
    ['La extracción agotó el tiempo permitido.', 'The extraction exceeded its time limit.'], ['Se alcanzó el límite de solicitudes.', 'The request limit was reached.'],
    ['La solicitud de extracción fue rechazada.', 'The extraction request was rejected.'], ['El resultado no cumplió el formato permitido.', 'The result did not match the allowed format.'],
    ['El documento cambió desde que se creó el job.', 'The document changed after the job was created.'],
    ['Extracción automática de póliza', 'Automated policy extraction'], ['Extracción automática', 'Automated extraction'],
    ['Demo local · ningún servicio externo está conectado. La solicitud se acepta solo si el servidor tiene worker y política aprobada; la IA/OCR permanece apagada por defecto.', 'Local demo · no external service is connected. A request is accepted only when the server has a worker and approved policy; AI/OCR remains off by default.'],
    ['Disponible cuando el documento esté interno, disponible y escaneado limpio.', 'Available when the document is internal, available, and scan-clean.'],
    ['Ya hay una extracción en curso para este documento.', 'An extraction is already in progress for this document.'], ['Solicitar extracción', 'Request extraction'],
    ['Este rol puede consultar jobs autorizados, pero no solicitar ni cancelar extracción.', 'This role can view authorized jobs but cannot request or cancel an extraction.'],
    ['Cargando historial de extracción…', 'Loading extraction history…'], ['No hay solicitudes de extracción para este documento.', 'There are no extraction requests for this document.'],
    ['La respuesta de borradores de extracción no es válida.', 'The extraction drafts response is invalid.'],
    ['Tu rol demo no puede leer este borrador de extracción.', 'Your demo role cannot read this extraction draft.'],
    ['Borrador cargado desde su job y validado dentro del expediente. Requiere revisión humana antes de aplicar cambios.', 'Draft loaded from its job and validated within the case file. Human review is required before applying changes.'],
    ['El borrador no está disponible para este rol o ya no pertenece a un documento visible. No se mostraron sus campos.', 'The draft is unavailable to this role or no longer belongs to a visible document. Its fields were not shown.'],
    ['Tu rol demo no puede solicitar extracción para este documento.', 'Your demo role cannot request extraction for this document.'],
    ['La extracción requiere un documento interno, disponible y escaneado limpio.', 'Extraction requires an internal, available, scan-clean document.'],
    ['¿Solicitar la extracción del documento de póliza? El API local solo acepta el job si hay un worker y una política aprobada; este demo mantiene el proveedor apagado y no envía nada a servicios externos.', 'Request extraction from this policy document? The local API accepts the job only if a worker and approved policy are available; this demo keeps the provider off and sends nothing to external services.'],
    ['La cola de extracción local está apagada o no tiene una política aprobada; no se creó ningún job ni se envió el documento.', 'The local extraction queue is off or has no approved policy; no job was created and the document was not sent.'],
    ['Ya existe un job activo para esta póliza; actualiza el historial antes de solicitar otro.', 'An active job already exists for this policy; refresh the history before requesting another.'],
    ['¿Cancelar este job local que aún está en cola?', 'Cancel this local job that is still queued?'], ['Cancelando job de extracción…', 'Canceling extraction job…'],
    ['Cargando PDF sintético a cuarentena local…', 'Loading synthetic PDF into local quarantine…'],
    ['Tu rol demo ya no puede archivar documentos de póliza.', 'Your demo role can no longer archive policy documents.'],
    ['El documento cambió o contiene archivo; actualiza la pestaña antes de volver a intentarlo.', 'The document changed or contains a file; refresh the tab before trying again.'],
    ['Se bloqueará su descarga hasta restaurarlo. ', 'Downloads will be blocked until it is restored. '],
    ['El documento cambió en otra vista. Actualiza la lista antes de volver a intentarlo.', 'The document changed in another view. Refresh the list before trying again.'],
    ['El documento cambió o tu rol ya no puede corregir su metadata.', 'The document changed or your role can no longer edit its metadata.'],
    ['La metadata cambió en otra vista. Actualiza la lista antes de volver a intentarlo.', 'The metadata changed in another view. Refresh the list before trying again.'],
    ['Póliza', 'Policy'], ['Editar borrador de extracción', 'Edit extraction draft'],
    ['Captura campos detectados usando datos ficticios. Completa confidence (0–1) y página de origen para cada valor. Este formulario no lee el archivo ni llama a un modelo.', 'Enter detected fields using fictional data. Complete confidence (0–1) and source page for each value. This form does not read the file or call a model.'],
    ['Página', 'Page'],
    ['Guardando borrador sintético en la base local…', 'Saving synthetic draft in the local database…'],
    ['Borrador guardado. No se ejecutó IA ni se modificó el perfil.', 'Draft saved. No AI ran and the profile was not changed.'],
    ['Tu rol demo ya no puede realizar esta acción sobre el borrador.', 'Your demo role can no longer perform this action on the draft.'],
    ['Completa al menos un campo antes de guardar.', 'Complete at least one field before saving.'],
    ['¿Enviar este borrador a revisión humana? No se aplicarán cambios al cliente.', 'Send this draft for human review? No changes will be applied to the client.'],
    ['Guardando acción de revisión en la base local…', 'Saving the review action in the local database…'],
    ['Enviado a revisión humana local.', 'Sent for local human review.'],
    ['Decisión guardada; no se aplicaron campos al cliente.', 'Decision saved; no fields were applied to the client.'],
    ['Selecciona relaciones existentes o marca las altas nuevas que correspondan. La operación requiere confirmación y deja auditoría local.', 'Select existing relationships or mark the new records to create. The operation requires confirmation and is audited locally.'],
    ['Aplicando campos seleccionados en una transacción local…', 'Applying selected fields in a local transaction…'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  for (const sourceValue of ['FRC-DEMO-POLICY-0042', '5a8ebdb8-4d28-41cc-9174-2c7a9d84cc5b', '2026-11-02T13:28:59.618Z', 'confidence: 0.91 · page: 2']) {
    assert.equal(translatePortalPreviewText(sourceValue, 'en'), sourceValue);
    assert.equal(translatePortalPreviewText(sourceValue, 'es'), sourceValue);
  }
});

test('translates customer tab policy visibility and Customer 360 local dossier feedback', () => {
  for (const [spanish, english] of [
    ['Esta pestaña no está disponible.', 'This tab is unavailable.'],
    ['No se pudo verificar la política de visibilidad de hipotecas.', 'The mortgage visibility policy could not be verified.'],
    ['Hipotecas ocultas por la política de acceso de la agencia.', 'Mortgages are hidden by the agency access policy.'],
    ['Póliza vinculada actual', 'Current linked policy'],
    ['Se agregó un expediente sintético de Customer 360', 'A synthetic Customer 360 dossier was added'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  assert.equal(translatePortalPreviewText('OCS-26-01482 · FEMA-00001824 · 2026-11-02', 'en'), 'OCS-26-01482 · FEMA-00001824 · 2026-11-02');
});

test('translates bounded local API failures without reflecting server details', () => {
  for (const status of [400, 401, 403, 404, 409, 412, 422, 429, 503, 500]) {
    const spanish = localApiErrorMessage(status);
    const english = translatePortalPreviewText(spanish, 'en');
    assert.notEqual(english, spanish, `status ${status} should have an English message`);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, `status ${status} should reverse to Spanish`);
    assert.equal(english.includes('private response detail'), false);
  }
  for (const status of [600, undefined]) {
    const spanish = localApiErrorMessage(status);
    const english = translatePortalPreviewText(spanish, 'en');
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  }
});

test('translates temporary support-access review labels and validation without changing the requested scope', () => {
  for (const [spanish, english] of [
    ['Leer el claim', 'Read claim'], ['Leer actividad', 'Read activity'],
    ['Leer documentos del claim', 'Read claim documents'],
    ['Actualizar el claim · permiso legado sin sink JIT', 'Update claim · legacy permission without a JIT sink'],
    ['La solicitud ya no está pendiente. Actualiza la lista.', 'The request is no longer pending. Refresh the list.'],
    ['Selecciona aprobar o denegar.', 'Select approve or deny.'],
    ['La razón debe tener entre 10 y 500 caracteres visibles.', 'The reason must contain 10 to 500 visible characters.'],
    ['Aprueba al menos un permiso solicitado.', 'Approve at least one requested permission.'],
    ['Solo puedes aprobar permisos únicos incluidos en la solicitud.', 'You can approve only unique permissions included in the request.'],
    ['Los permisos de actividad y documentos requieren también lectura del claim.', 'Activity and document permissions also require claim read access.'],
    ['Solo se puede revocar una solicitud aprobada o activa.', 'Only an approved or active request can be revoked.'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  const humanReason = 'Temporary review for the requested activity';
  assert.equal(translatePortalPreviewText(humanReason, 'es'), humanReason);
  for (const scope of ['claim.read', 'claim.activity.read', 'claim.documents.read']) {
    assert.equal(translatePortalPreviewText(scope, 'en'), scope);
  }
});

test('translates import-lineage exports and retention warnings without changing source references', () => {
  for (const [spanish, english] of [
    ['Número de claim OCS', 'OCS claim number'], ['Fecha de aprobación', 'Approval date'],
    ['La fila de trazabilidad no es válida.', 'The lineage row is invalid.'],
    ['La exportación requiere páginas de filas válidas.', 'The export requires pages of valid rows.'],
    ['El límite de exportación no es válido.', 'The export limit is invalid.'],
    ['La expiración sigue un TTL operativo separado; esta política de agencia no controla ni cambia ese plazo.', 'Expiration follows a separate operational TTL; this agency policy does not control or change that period.'],
    ['El historial conserva relaciones necesarias para recuperación; requiere revisión manual antes de cualquier preview o limpieza.', 'History retains relationships needed for recovery; manual review is required before any preview or cleanup.'],
    ['Conteo no disponible; no se aplicará borrado.', 'Count unavailable; no deletion will be applied.'],
    ['Evaluación de holds incompleta; no se aplicará borrado.', 'The hold assessment is incomplete; no deletion will be applied.'],
    ['Vista previa no disponible; no se aplicará borrado.', 'Preview unavailable; no deletion will be applied.'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  for (const sourceValue of ['OCS-26-01482', 'FEMA-00001824', '2026-11-02T13:28:59.618Z', '2026-11-02 09:28 AM']) {
    assert.equal(translatePortalPreviewText(sourceValue, 'en'), sourceValue);
    assert.equal(translatePortalPreviewText(sourceValue, 'es'), sourceValue);
  }
});

test('translates portal photo and inspection flows while preserving local evidence', () => {
  for (const [spanish, english] of [
    ['Selecciona únicamente imágenes JPEG o PNG.', 'Select JPEG or PNG images only.'],
    ['Cada imagen debe tener un tamaño mayor a 0 y máximo de 10 MB.', 'Each image must be larger than 0 and no more than 10 MB.'],
    ['Requiere aprobación', 'Requires approval'], ['Pendiente de revisión · demo', 'Pending review · demo'],
    ['revisión pendiente', 'review pending'], ['Revisado · metadatos únicamente', 'Reviewed · metadata only'],
    ['La cita demo necesita ID, claim y fecha de registro válidos.', 'The demo appointment requires a valid ID, claim, and submission date.'],
    ['Confirmar inspección de propiedad', 'Confirm property inspection'],
    ['Selecciona una fecha y hora futuras válidas para solicitar el cambio.', 'Select a valid future date and time to request the change.'],
    ['Solicitud de cambio de inspección', 'Inspection change request'], ['La acción de cita no es válida.', 'The appointment action is invalid.'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  assert.equal(translatePortalPreviewText('El máximo para esta vista demo es 10 imágenes.', 'en'), 'The maximum for this demo view is 10 images.');
  assert.equal(translatePortalPreviewText('The maximum for this demo view is 10 images.', 'es'), 'El máximo para esta vista demo es 10 imágenes.');
  assert.equal(translatePortalPreviewText('Explica el cambio con entre 1 y 300 caracteres.', 'en'), 'Explain the change in 1 to 300 characters.');
  assert.equal(translatePortalPreviewText('Explain the change in 1 to 300 characters.', 'es'), 'Explica el cambio con entre 1 y 300 caracteres.');

  const claimId = 'OCS-26-01482';
  const createdAt = '2026-11-02T13:28:59.618Z';
  let nextId = 1;
  const photoResult = createPortalPhotoMetadata([{ type: 'image/jpeg', size: 100 }], claimId, (prefix) => `${prefix}-${nextId++}`, createdAt);
  assert.equal(validatePortalPhotoFiles([{ type: 'image/jpeg', size: 100 }]), '');
  assert.equal(translatePortalPreviewText(photoResult.documents[0].title, 'en'), 'Photo 1 · review pending');
  assert.equal(translatePortalPreviewText(photoResult.event.title, 'en'), '1 photo(s) received · demo');
  const reviewedPhoto = reviewPortalPhotoMetadata(photoResult.documents[0], '2026-11-03T14:00:00.000Z');
  assert.equal(translatePortalPreviewText(reviewedPhoto.title, 'en'), 'Photo 1 · reviewed · metadata only');
  assert.equal(reviewedPhoto.relatedClaim, claimId);
  assert.equal(reviewedPhoto.updatedAt, '2026-11-03T14:00:00.000Z');

  const appointment = createPortalAppointmentRecord({ id: 'APPT-DEMO-001', claimId, action: 'confirm', createdAt });
  assert.equal(translatePortalPreviewText(appointment.title, 'en'), 'Confirm property inspection');
  assert.equal(appointment.relatedClaim, claimId);
  assert.equal(appointment.createdAt, createdAt);
});

test('translates role-gated route messages without changing access decisions', () => {
  const cases = [
    ['dashboard', 'Customer', 'This demo view only allows access to the client portal.'],
    ['portal', 'Mitigation', 'This demo view only allows access to the partner portal.'],
    ['claims', 'Accounting', 'This demo view only allows the finance mirror and authorized reconciliation annotations.'],
    ['admin', 'Adjuster', 'Agency settings are reserved for Admin in this demo.'],
    ['superadmin', 'Admin', 'Platform administration is reserved for Superadmin in this demo.'],
    ['import', 'Assistant', 'The import center is reserved for Admin in this demo.'],
    ['offline', 'Adjuster', 'Agency offline settings are reserved for Admin in this demo.'],
    ['backups', 'Assistant', 'Backups and retention are reserved for Admin in this demo.'],
    ['access', 'Adjuster', 'Temporary access is requested from agency administration in this demo.'],
    ['unknown', 'Assistant', 'The requested route is unavailable in this demo.'],
  ];
  for (const [route, role, english] of cases) {
    const spanish = demoRouteAccessMessage(route, role);
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, `${role} / ${route}`);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, `${role} / ${route}`);
    assert.equal(demoRouteAccessDecision(route, role), 'denied', `${role} / ${route} remains denied`);
  }
  assert.equal(demoRouteAccessDecision('portal', 'Customer'), 'allowed');
  assert.equal(demoRouteAccessDecision('mitigation', 'Mitigation'), 'allowed');
  assert.equal(demoRouteAccessDecision('accounting', 'Accounting'), 'allowed');
  assert.equal(demoRouteAccessDecision('dashboard', 'Adjuster'), 'allowed');
});

test('translates template mapping and artifact validation while retaining machine values', () => {
  for (const [spanish, english] of [
    ['El mapeo de campos no pasó la validación del cliente.', 'The field mapping did not pass client validation.'],
    ['El mapeo contiene nombres de campo duplicados.', 'The mapping contains duplicate field names.'],
    ['El template no pasó la validación del cliente.', 'The template did not pass client validation.'],
    ['La vista previa del template no pasó la validación segura.', 'The template preview did not pass safe validation.'],
    ['El template no existe o está fuera del alcance de esta agencia.', 'The template does not exist or is outside this agency’s scope.'],
    ['El template está archivado y no puede modificarse ni previsualizarse.', 'The template is archived and cannot be edited or previewed.'],
    ['El template cambió. Actualiza la lista y vuelve a intentarlo.', 'The template changed. Refresh the list and try again.'],
    ['El template creado no devolvió una versión vigente.', 'The created template did not return a current version.'],
    ['El template no pasó la validación de versión.', 'The template did not pass version validation.'],
    ['El template actualizado no pasó la validación de versión.', 'The updated template did not pass version validation.'],
    ['El PDF no pasó la validación segura de artefacto sintético.', 'The PDF did not pass synthetic artifact safety validation.'],
    ['El documento no pasó la validación de cuarentena privada.', 'The document did not pass private quarantine validation.'],
    ['La lista de documentos no pasó la validación del cliente.', 'The document list did not pass client validation.'],
    ['Un documento recibido no pasó la validación segura.', 'A received document did not pass safe validation.'],
    ['La procedencia del documento no pasó la validación.', 'The document provenance did not pass validation.'],
    ['Selecciona un template demo válido.', 'Select a valid demo template.'], ['Selecciona un claim demo válido.', 'Select a valid demo claim.'],
    ['Completa nombres y valores válidos para los campos mapeados.', 'Enter valid names and values for the mapped fields.'],
    ['Cada campo PDF debe tener un nombre único.', 'Each PDF field must have a unique name.'],
    ['Documento sintético OCS DEMO. No es un documento legal ni un archivo listo para firmar.', 'Synthetic OCS DEMO document. This is not a legal document or a file ready for signature.'],
    ['Datos sintéticos · DEMO', 'Synthetic data · DEMO'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  const row = { id: '11111111-1111-4111-8111-111111111111', claimId: '22222222-2222-4222-8222-222222222222', claimReference: 'OCS-22222222', clientId: '44444444-4444-4444-8444-444444444444', clientReference: 'CLIENT-44444444', documentType: 'generated_template', fileName: 'letter.pdf', mediaType: 'application/pdf', byteSize: 64, classification: 'internal', scanStatus: 'pending', status: 'quarantined', visibility: 'internal', templateSource: { draftId: '33333333-3333-4333-8333-333333333333', version: 2, name: 'Letter', claimVersion: 4 }, version: 1, visibilityRevision: 1, createdAt: '2026-10-24T12:00:00.000000Z', updatedAt: '2026-10-24T12:00:00.000000Z' };
  for (const [badPage, spanish] of [
    [{ items: [{ ...row, content: 'private-bytes' }], nextCursor: null }, 'Un documento recibido no pasó la validación segura.'],
    [{ items: [{ ...row, templateSource: { ...row.templateSource, storageKey: '/private' } }], nextCursor: null }, 'La procedencia del documento no pasó la validación.'],
    [{ items: [row], nextCursor: null }, 'La lista de documentos no pasó la validación del cliente.'],
  ]) {
    try { validateDocumentListPage(...(spanish.includes('lista') ? [badPage, 0] : [badPage])); assert.fail('expected document validation to reject the page'); }
    catch (error) { assert.equal(error.message, spanish); }
    assert.notEqual(translatePortalPreviewText(spanish, 'en'), spanish);
  }
  for (const [english, spanish] of [
    ['Template filters are invalid.', 'Los filtros de templates no son válidos.'],
    ['Template fields and idempotency key are invalid.', 'Los campos del template y la clave de idempotencia no son válidos.'],
    ['A valid template ID is required.', 'Se requiere un ID de template válido.'],
    ['Template update is invalid.', 'La actualización del template no es válida.'],
    ['A valid template ID and version are required.', 'Se requieren un ID y una versión de template válidos.'],
    ['Claim, template version, and idempotency key are required.', 'Se requieren claim, versión de template y clave de idempotencia.'],
  ]) {
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
  }
  assert.equal(translatePortalPreviewText('No se pudo completar la operación del template (HTTP 412).', 'en'), 'The template operation could not be completed (HTTP 412).');
  assert.equal(translatePortalPreviewText('The template operation could not be completed (HTTP 412).', 'es'), 'No se pudo completar la operación del template (HTTP 412).');
  assert.equal(translatePortalPreviewText('No se pudo generar el artefacto (HTTP 503).', 'en'), 'The artifact could not be generated (HTTP 503).');
  assert.equal(translatePortalPreviewText('The artifact could not be generated (HTTP 503).', 'es'), 'No se pudo generar el artefacto (HTTP 503).');
  for (const value of ['policy_number', 'claim.lossDate', 'OCS-26-01482', '2026-11-02']) {
    assert.equal(translatePortalPreviewText(value, 'en'), value);
    assert.equal(translatePortalPreviewText(value, 'es'), value);
  }
});

test('policy intake quarantine mismatch is localized without weakening the expected synthetic association', () => {
  const expected = { clientId: 'c1111111-1111-4111-8111-111111111111', policyId: 'p1111111-1111-4111-8111-111111111111' };
  const response = { id: 'd1111111-1111-4111-8111-111111111111', ...expected, documentType: 'policy_source', fileName: SYNTHETIC_POLICY_SAMPLE.fileName, mediaType: SYNTHETIC_POLICY_SAMPLE.mediaType, byteSize: SYNTHETIC_POLICY_SAMPLE.byteSize, classification: 'internal', scanStatus: 'pending', status: 'available_internal', visibility: 'customer' };
  const message = 'La API local no confirmó cliente, asociación y cuarentena esperados.';
  assert.throws(() => validateSyntheticPolicyUploadResponse(response, expected), error => error.message === message);
  assert.equal(translatePortalPreviewText(message, 'en'), 'The local API did not confirm the expected client, association, and quarantine state.');
  assert.equal(translatePortalPreviewText('The local API did not confirm the expected client, association, and quarantine state.', 'es'), message);
  assert.equal(response.status, 'available_internal');
  assert.equal(response.visibility, 'customer');
});

test('document visibility denial is localized after the real permission helper clears protected state', () => {
  const state = { customer: { policyDocuments: [{ id: 'synthetic-doc' }], policyDocumentsError: '', policyDrafts: { 'synthetic-doc': [{ id: 'synthetic-draft' }] }, claimDetail: { tab: 'documents', data: { documents: { body: { items: [{ id: 'synthetic-doc' }] } } } } } };
  const allowed = new Set(['clients.read']);
  clearFormsWithoutCapabilities(state, capability => allowed.has(capability));
  const message = state.customer.policyDocumentsError;
  assert.equal(message, 'Los documentos están ocultos para este rol.');
  assert.deepEqual(state.customer.policyDocuments, []);
  assert.deepEqual(state.customer.policyDrafts, {});
  assert.equal(state.customer.claimDetail.data.documents, null);
  assert.equal(translatePortalPreviewText(message, 'en'), 'Documents are hidden for this role.');
  assert.equal(translatePortalPreviewText('Documents are hidden for this role.', 'es'), message);
});

test('translates workflow studio guidance and summaries while preserving stage keys and counts', () => {
  for (const [spanish, english] of [
    ['Diseña, revisa y publica versiones de workflow para claims nuevos. Los claims existentes conservan su versión.', 'Design, review, and publish workflow versions for new claims. Existing claims keep their current version.'],
    ['API QA local · datos sintéticos. Publicar solo afecta claims nuevos; los existentes mantienen su versión. No se envían datos ni se ejecutan integraciones externas.', 'Local QA API · synthetic data. Publishing affects new claims only; existing claims keep their version. No data is sent and no external integrations run.'],
    ['Permisos no disponibles; el módulo queda bloqueado.', 'Permissions are unavailable; this module is locked.'],
    ['Todavía no hay borradores. Crea una propuesta para comenzar.', 'There are no drafts yet. Create a proposal to get started.'],
    ['Publicar versión', 'Publish version'],
    ['El grafo está listo, pero tu rol no tiene la capacidad workflows.publish. Solicita delegación al Admin de la agencia.', 'The graph is ready, but your role does not have the workflows.publish capability. Request delegation from the agency Admin.'],
    ['Fases · una por línea: clave|nombre', 'Stages · one per line: key|name'],
    ['Transiciones · una por línea: clave|desde|hacia|documentos requeridos (opcional)', 'Transitions · one per line: key|from|to|required documents (optional)'],
    ['Las versiones publicadas son inmutables. Revertir crea una versión nueva y solo cambia la selección para claims futuros.', 'Published versions are immutable. Reverting creates a new version and changes the selection for future claims only.'],
    ['Todavía no hay versiones publicadas.', 'There are no published versions yet.'],
    ['Ver configuración de esta versión', 'View this version’s configuration'], ['Revertir a esta versión', 'Revert to this version'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  assert.equal(translatePortalPreviewText('3 fases · 4 transiciones · inicio: intake · versión inmutable', 'en'), '3 stages · 4 transitions · initial: intake · immutable version');
  assert.equal(translatePortalPreviewText('3 stages · 4 transitions · initial: intake · immutable version', 'es'), '3 fases · 4 transiciones · inicio: intake · versión inmutable');
  assert.equal(translatePortalPreviewText('intake_review', 'en'), 'intake_review');
  assert.equal(translatePortalPreviewText('workflow.publish', 'es'), 'workflow.publish');
});

test('translates calendar, workflow, and automation form errors while preserving entered keys', () => {
  for (const [spanish, english] of [
    ['Escribe un nombre de 1 a 120 caracteres.', 'Enter a name with 1 to 120 characters.'],
    ['Selecciona un evento compatible.', 'Select a supported event.'], ['Usa eq, neq, in o not_in.', 'Use eq, neq, in, or not_in.'],
    ['Una por línea; operadores eq, neq, in y not_in. Separa listas con comas; not_in excluye las fases indicadas en este evento.', 'One per line; operators eq, neq, in, and not_in. Separate list values with commas; not_in excludes the phases listed in this event.'],
    ['no está en · excluir fases', 'is not in · exclude phases'], ['Valor (separa con comas para listas)', 'Value (separate list values with commas)'],
    ['Añade un valor de condición.', 'Add a condition value.'], ['Añade al menos una condición.', 'Add at least one condition.'],
    ['Incluye como máximo 20 condiciones.', 'Include no more than 20 conditions.'],
    ['Usa task|prioridad|título o approval|tipo|resumen; para ai_proposal incluye el scope.', 'Use task|priority|title or approval|type|summary; include the scope for ai_proposal.'],
    ['Añade al menos una propuesta.', 'Add at least one proposal.'], ['Incluye como máximo 10 propuestas.', 'Include no more than 10 proposals.'],
    ['La propuesta de tarea no es válida.', 'The task proposal is invalid.'], ['La solicitud de aprobación no es válida.', 'The approval request is invalid.'],
    ['El tipo de propuesta no es compatible.', 'The proposal type is not supported.'], ['Incluye entre 1 y 30 fases.', 'Include 1 to 30 stages.'],
    ['Incluye como máximo 100 transiciones.', 'Include no more than 100 transitions.'],
    ['Añade un nombre de fase de 1 a 80 caracteres después de “|”.', 'Enter a stage name of 1 to 80 characters after “|”.'],
    ['Selecciona una fase inicial.', 'Select an initial stage.'],
    ['Usa el formato clave|desde|hacia|documentos opcionales.', 'Use the format key|from|to|optional documents.'],
    ['Usa como máximo cuatro columnas: clave|desde|hacia|documentos opcionales.', 'Use no more than four columns: key|from|to|optional documents.'],
    ['El origen y el destino deben ser fases distintas.', 'The source and destination must be different stages.'],
    ['Indica como máximo 20 tipos de documentos.', 'Specify no more than 20 document types.'],
    ['Fecha inválida para el calendario.', 'The calendar date is invalid.'],
    ['Completa una fecha y hora local válida.', 'Enter a valid local date and time.'],
    ['La hora seleccionada no existe por el cambio de horario de esta zona. Elige otra hora.', 'The selected time does not exist because of this time zone’s daylight saving change. Choose another time.'],
  ]) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  const automation = parseAutomationBrowserForm({ name: 'Demo rule', trigger: 'claim.created', knownFields: { 'claim.created': ['status'] }, conditionsText: 'unknown|eq|ready', actionsText: 'unsupported|demo' });
  const fieldError = automation.errors.find((error) => error.field === 'conditions').message;
  assert.equal(translatePortalPreviewText(fieldError, 'en'), 'The field “unknown” does not belong to this event.');
  assert.equal(translatePortalPreviewText('El campo “(vacío)” no corresponde al evento.', 'en'), 'The field “(empty)” does not belong to this event.');
  const workflow = parseWorkflowForm({ name: 'Demo flow', initialStage: 'missing', stagesText: 'BadKey|Start', transitionsText: 'next|missing|finish|Bad-Type' });
  const messages = workflow.errors.map((error) => translatePortalPreviewText(error.message, 'en'));
  assert.ok(messages.includes('The key “BadKey” must start with a lowercase letter and use only letters, numbers, hyphens, or underscores (max 40).'));
  assert.ok(messages.includes('Initial stage “missing” is not in the stage list.'));
  assert.ok(messages.includes('The source stage “missing” does not exist; check the “from” column.'));
  assert.ok(messages.includes('The destination stage “finish” does not exist; check the “to” column.'));
  assert.ok(messages.includes('Document type “Bad-Type” is not a valid key.'));
  assert.equal(translatePortalPreviewText('Bad-Type', 'es'), 'Bad-Type');
  assert.throws(() => calendarInputToUtc('bad-date', 'America/New_York'), /fecha y hora local válida/);
  assert.throws(() => partsAtZone('not-a-date', 'UTC'), /Fecha inválida para el calendario/);
});

test('bilingual Client Portal assistant preserves its demo-only scope and request behavior', () => {
  for (const prompt of ['hello', 'agent']) {
    const spanish = answerPortalAssistantDemo(prompt, 'es');
    const english = answerPortalAssistantDemo(prompt, 'en');
    assert.equal(spanish.ok, true);
    assert.equal(english.ok, true);
    assert.equal(translatePortalPreviewText(spanish.response, 'en'), english.response);
    assert.equal(translatePortalPreviewText(english.response, 'es'), spanish.response);
    assert.match(english.response, /does not look up|No message is sent/);
  }
  assert.equal(validatePortalAssistantPrompt('   ').error, 'Escribe una pregunta para continuar.');
  assert.equal(translatePortalPreviewText('Escribe una pregunta para continuar.', 'en'), 'Enter a question to continue.');
  assert.equal(translatePortalPreviewText('OCS-26-01482 · local pending request', 'es'), 'OCS-26-01482 · local pending request');
});

test('keeps both translation maps reversible without duplicate target labels', () => {
  assert.deepEqual(findPortalTranslationCollisions(), []);
});

test('installs only one language observer per root and follows the current locale', () => {
  let observerCallback;
  let observeOptions;
  const textNode = { nodeType: 3, nodeValue: 'Crear claim' };
  class FakeObserver {
    constructor(callback) { observerCallback = callback; }
    observe(_root, options) { observeOptions = options; }
  }
  const root = { dataset: {}, ownerDocument: { defaultView: { MutationObserver: FakeObserver, NodeFilter: { SHOW_TEXT: 4 } }, createTreeWalker() { let read = false; return { nextNode() { if (read) return null; read = true; return textNode; } }; } }, querySelectorAll() { return []; }, getAttribute() { return null; }, setAttribute() {} };
  let language = 'es';
  assert.equal(observePortalPreviewLanguage(root, () => language), true);
  assert.equal(observePortalPreviewLanguage(root, () => language), false);
  assert.equal(observeOptions.subtree, true);
  assert.deepEqual(observeOptions.attributeFilter, ['title', 'aria-label', 'aria-description', 'placeholder', 'alt']);
  assert.equal(typeof observerCallback, 'function');
  language = 'en';
  observerCallback();
  assert.equal(root.dataset.portalLanguage, 'en');
  assert.equal(textNode.nodeValue, 'Create claim');
});

test('wires persistent dynamic translation to every current and future navigation screen', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /state\.uiLanguage \|\|= \(navigator\.language \|\| 'en'\)/);
  assert.match(source, /async function changeDemoInterfaceLanguage\(language,\{renderInterface=true\}=\{\}\)[\s\S]*?await loadPortalPreviewTranslations\(language\);if\(request!==interfaceLanguageChangeRequest\|\|preferenceScope!==currentLocalDashboardPriorityViewScope\(\)\)return;state\.uiLanguage=/);
  assert.match(source, /\.\.\.document\.querySelectorAll\('\.screen'\)/);
  assert.match(source, /document\.getElementById\('modalback'\).*document\.querySelectorAll\('\.screen'\)/);
  assert.match(source, /document\.getElementById\('navPopover'\).*document\.getElementById\('toast'\)/);
  assert.match(source, /observePortalPreviewLanguage\(root, \(\) => state\.uiLanguage\)/);
});

test('translates changed text nodes incrementally instead of rescanning the whole screen', async () => {
  await loadPortalPreviewTranslations('en');
  let observerCallback;
  let fullRootScans = 0;
  class FakeObserver { constructor(callback) { observerCallback = callback; } observe() {} }
  const root = {
    dataset: { portalLanguage: 'en' },
    ownerDocument: { defaultView: { MutationObserver: FakeObserver, NodeFilter: { SHOW_TEXT: 4 } }, createTreeWalker() { fullRootScans += 1; return { nextNode: () => null }; } },
    querySelectorAll() { fullRootScans += 1; return []; },
    getAttribute() { return null; }, setAttribute() {},
  };
  assert.equal(observePortalPreviewLanguage(root, () => 'en'), true);
  const changedText = { nodeType: 3, nodeValue: 'Crear claim', parentElement: { closest: () => null } };
  observerCallback([{ type: 'characterData', target: changedText }]);
  assert.equal(changedText.nodeValue, 'Create claim');
  assert.equal(fullRootScans, 0);
});

test('deduplicates nested DOM additions before translating their inserted subtree', async () => {
  await loadPortalPreviewTranslations('en');
  let observerCallback;
  const translatedRoots = [];
  class FakeObserver { constructor(callback) { observerCallback = callback; } observe() {} }
  const document = {
    defaultView: { MutationObserver: FakeObserver, NodeFilter: { SHOW_TEXT: 4 } },
    createTreeWalker(root) { translatedRoots.push(root); return { nextNode: () => null }; },
  };
  const root = { nodeType: 1, dataset: { portalLanguage: 'en' }, ownerDocument: document, querySelectorAll() { return []; } };
  const outer = { nodeType: 1, dataset: {}, parentElement: root, ownerDocument: document, querySelectorAll() { return []; } };
  const inner = { nodeType: 1, dataset: {}, parentElement: outer, ownerDocument: document, querySelectorAll() { return []; } };
  const text = { nodeType: 3, nodeValue: 'Crear claim', parentElement: inner };
  assert.equal(observePortalPreviewLanguage(root, () => 'en'), true);
  observerCallback([
    { type: 'childList', addedNodes: [outer] },
    { type: 'childList', addedNodes: [inner, text] },
  ]);
  assert.deepEqual(translatedRoots, [outer]);
});

test('applies interface translations to text and accessible/placeholder attributes and reverses them cleanly', () => {
  const textNodes = [{ nodeType: 3, nodeValue: 'Crear Agencia de Public Adjuster' }, { nodeType: 3, nodeValue: 'CLAIMS Y CLIENTES' }];
  const children = [{
    nodeType: 1,
    attrs: { title: 'Expandir barra lateral', 'aria-label': 'Navegación OCS' },
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = value; },
  }, {
    nodeType: 1,
    attrs: { placeholder: 'Ej. Coastal Adjusting Demo' },
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = value; },
  }, {
    nodeType: 1,
    attrs: { 'aria-label': 'Filtrar claims' },
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = value; },
  }];
  const root = {
    attrs: {}, dataset: {},
    ownerDocument: {
      defaultView: { NodeFilter: { SHOW_TEXT: 4 } },
      createTreeWalker() { let index = 0; return { nextNode: () => textNodes[index++] || null }; },
    },
    querySelectorAll(selector) { return selector === '*' ? children : []; },
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = value; },
  };

  applyPortalPreviewLanguage(root, 'en');
  assert.equal(textNodes[0].nodeValue, 'Create Public Adjusting Agency');
  assert.equal(textNodes[1].nodeValue, 'CLAIMS & CLIENTS');
  assert.equal(children[0].attrs.title, 'Expand sidebar');
  assert.equal(children[0].attrs['aria-label'], 'OCS navigation');
  assert.equal(children[1].attrs.placeholder, 'e.g. Coastal Adjusting Demo');
  assert.equal(children[2].attrs['aria-label'], 'Filter claims');
  applyPortalPreviewLanguage(root, 'es');
  assert.equal(textNodes[0].nodeValue, 'Crear Agencia de Public Adjuster');
  assert.equal(textNodes[1].nodeValue, 'CLAIMS Y CLIENTES');
  assert.equal(children[0].attrs.title, 'Expandir barra lateral');
  assert.equal(children[1].attrs.placeholder, 'Ej. Coastal Adjusting Demo');
  assert.equal(children[2].attrs['aria-label'], 'Filtrar claims');
});

test('does not translate user-authored text marked as content', () => {
  let visited = false;
  const textNode = {
    nodeType: 3,
    nodeValue: 'Pendiente',
    parentElement: { closest: selector => selector === '[data-portal-translate="off"]' ? {} : null },
  };
  const root = {
    dataset: {},
    ownerDocument: { defaultView: { NodeFilter: { SHOW_TEXT: 4 } }, createTreeWalker: () => ({ nextNode: () => { if (visited) return null; visited = true; return textNode; } }) },
    querySelectorAll: () => [],
  };
  assert.equal(applyPortalPreviewLanguage(root, 'en'), 'en');
  assert.equal(textNode.nodeValue, 'Pendiente');
});

test('attachment quarantine interpolations translate without changing filenames, IDs, names, or errors', () => {
  const pairs = [
    ['claim package · sample.pdf · Pólizas y documentos de cobertura', 'claim package · sample.pdf · Policies and coverage documents'],
    ['Ficha metadata-only registrada en el claim OCS-DEMO-001 · documento DOC-DEMO-42. No hay bytes ni descarga disponible.', 'Metadata-only record registered on claim OCS-DEMO-001 · document DOC-DEMO-42. No bytes or download are available.'],
    ['Anotación local de inbox: Taylor · Demo · no modifica el registro del API.', 'Local Inbox annotation: Taylor · Demo · does not change the API record.'],
    ['La anotación local apunta al intake email-demo-orphan-7, que ya no está disponible.', 'The local annotation points to intake email-demo-orphan-7, which is no longer available.'],
    ['No se pudieron cargar claims: QA_ERROR_42 · retry', 'Could not load claims: QA_ERROR_42 · retry'],
    ['El borrador email-demo-orphan-7 ya no está en el inbox; este vínculo demo quedó huérfano.', 'Draft email-demo-orphan-7 is no longer in the Inbox; this demo link is orphaned.'],
    ['Vínculo demo: Jordan · Sample · carga el inbox para comprobar el estado vigente.', 'Demo link: Jordan · Sample · load the Inbox to verify the current status.'],
    ['Vínculo demo: Jordan · Sample · intake en revisión humana. Sin asociación real.', 'Demo link: Jordan · Sample · intake under human review. No real association.'],
    ['Metadatos rechazados por la política (category); no se creó una entrada.', 'Metadata rejected by policy (category); no entry was created.'],
    ['Metadatos rechazados por la política (extension); no se guardó un archivo.', 'Metadata rejected by policy (extension); no file was stored.'],
    ['Cargados 12 claims autorizados; selecciona el expediente correcto.', 'Loaded 12 authorized claims; select the correct claim.'],
    ['Cargados 12 claims autorizados.', 'Loaded 12 authorized claims.'],
    ['Versión 7 · cambios locales', 'Version 7 · local changes'],
    ['No se pudo evaluar la política: QA_TIMEOUT_7', 'Could not evaluate the policy: QA_TIMEOUT_7'],
    ['No se pudo cargar: QA_UNAVAILABLE_3', 'Could not load: QA_UNAVAILABLE_3'],
    ['Versión 3 restaurada como versión 8 · solo configuración local.', 'Version 3 restored as version 8 · local configuration only.'],
    ['Versión 4 · habilitada · PDF, JPEG · .pdf, .jpg · 5 MB', 'Version 4 · enabled · PDF, JPEG · .pdf, .jpg · 5 MB'],
    ['¿Eliminar solo este registro ficticio de metadatos? La ficha metadata-only del expediente OCS se conservará.', 'Delete only this synthetic metadata record? The OCS claim metadata-only record will be kept.'],
    ['¿Eliminar solo este registro ficticio de metadatos? No se borrarán archivos porque no hay bytes.', 'Delete only this synthetic metadata record? No files will be deleted because there are no bytes.'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  assert.equal(attachmentClaimChoiceLabel({ claimNumber: 'OCS-DEMO-19', clientName: 'María Demo' }, value => translatePortalPreviewText(value, 'en')), 'OCS-DEMO-19 · María Demo');
  assert.equal(attachmentClaimChoiceLabel({}, value => translatePortalPreviewText(value, 'en')), 'Demo claim · Demo client');
  assert.equal(attachmentClaimChoiceLabel({}, value => translatePortalPreviewText(value, 'es')), 'Claim demo · Cliente demo');
});

test('incoming email attachment policy copy is bilingual and explicitly demo-only', async () => {
  const fullDemo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const pairs = [
    ['Adjuntos de email entrante · política local', 'Incoming email attachments · local policy'],
    ['Solo configuración demo. Gmail está desconectado; no se leen ni envían mensajes o archivos.', 'Demo configuration only. Gmail is disconnected; no messages or files are read or sent.'],
    ['Solo Admin · política local', 'Admin only · local policy'], ['Cargando política…', 'Loading policy…'],
    ['Habilitar procesamiento futuro (solo configuración)', 'Enable future processing (configuration only)'],
    ['Tipos permitidos', 'Allowed types'], ['Extensiones globales permitidas', 'Allowed global extensions'],
    ['Extensiones por categoría de documento', 'Extensions by document category'], ['Límite por archivo (MB)', 'Per-file limit (MB)'],
    ['Guardar política local', 'Save local policy'], ['Selecciona al menos un tipo permitido.', 'Select at least one allowed type.'],
    ['Selecciona al menos una extensión compatible.', 'Select at least one compatible extension.'],
    ['Simular metadatos de adjunto', 'Simulate attachment metadata'], ['Nombre ficticio (no es un archivo)', 'Synthetic name (not a file)'],
    ['Tipo sintético', 'Synthetic type'], ['ZIP (no permitido)', 'ZIP (not allowed)'], ['Evaluar sin archivo', 'Evaluate without a file'],
    ['Usa metadatos ficticios; no se seleccionan ni se leen archivos.', 'Use synthetic metadata; files are not selected or read.'],
    ['Evaluando contra la versión guardada de la política local…', 'Evaluating against the saved local policy…'],
    ['Apto según la política guardada · simulación local.', 'Eligible under the saved policy · local simulation.'],
    ['No aceptado: la política está desactivada.', 'Not accepted: the policy is disabled.'],
    ['No aceptado: tipo MIME fuera de la allowlist.', 'Not accepted: MIME type is outside the allowlist.'],
    ['No aceptado: categoría no configurada.', 'Not accepted: category is not configured.'],
    ['No aceptado: nombre ficticio inválido.', 'Not accepted: synthetic name is invalid.'],
    ['No aceptado: extensión no permitida para MIME/categoría.', 'Not accepted: extension is not allowed for this MIME type and category.'],
    ['No aceptado: supera el tamaño máximo.', 'Not accepted: the maximum size is exceeded.'],
    ['Recarga la política local antes de evaluar.', 'Reload the local policy before evaluating.'],
    ['La versión evaluada no coincide con la política visible; recarga y vuelve a intentar.', 'The evaluated version does not match the visible policy; reload and try again.'],
    ['El rol actual no puede listar claims y crear metadatos de documentos.', 'The current role cannot list claims and create document metadata.'],
    ['No se pudo preparar una clave estable para reintentar.', 'A stable retry key could not be prepared.'],
    ['La categoría no tiene un tipo de documento OCS permitido.', 'The category has no allowed OCS document type.'],
    ['OCS no confirmó un registro interno metadata-only sin bytes.', 'OCS did not confirm an internal metadata-only record without bytes.'],
    ['Cargando el módulo local de cuarentena…', 'Loading the local quarantine module…'],
    ['No se pudo cargar cuarentena de adjuntos. Vuelve a abrir Integraciones para reintentar.', 'Attachment quarantine could not be loaded. Reopen Integrations to try again.'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  for (const [spanish, english] of pairs) assert.ok(fullDemo.includes(spanish) || fullDemo.includes(english), `the settings screen must use ${spanish} or ${english}`);
});

test('translates dynamic calendar labels and preserves zone/task details across locale switches', () => {
  assert.equal(translatePortalPreviewText('Ajustes de calendario', 'en'), 'Calendar settings');
  assert.equal(translatePortalPreviewText('Calendar settings', 'es'), 'Ajustes de calendario');
  assert.equal(translatePortalPreviewText('Evento guardado y auditado en la base local de demo.', 'en'), 'Event saved and audited in the local demo database.');
  assert.equal(translatePortalPreviewText('Event saved and audited in the local demo database.', 'es'), 'Evento guardado y auditado en la base local de demo.');
  assert.equal(translatePortalPreviewText('Zona horaria de la agencia: America/New_York', 'en'), 'Agency time zone: America/New_York');
  assert.equal(translatePortalPreviewText('Agency time zone: America/New_York', 'es'), 'Zona horaria de la agencia: America/New_York');
  assert.equal(translatePortalPreviewText('Fechas de agencia · America/New_York · permisos aplicados por tarea y claim.', 'en'), 'Agency dates · America/New_York · permissions applied per task and claim.');
  assert.equal(translatePortalPreviewText('Agency dates · America/New_York · permissions applied per task and claim.', 'es'), 'Fechas de agencia · America/New_York · permisos aplicados por tarea y claim.');
  assert.equal(translatePortalPreviewText('Vencida · 9:00 AM America/New_York · in_progress · high', 'en'), 'Overdue · 9:00 AM America/New_York · in_progress · high');
  assert.equal(translatePortalPreviewText('Overdue · 9:00 AM America/New_York · in_progress · high', 'es'), 'Vencida · 9:00 AM America/New_York · in_progress · high');
  assert.equal(translatePortalPreviewText('Consultando fechas y tareas autorizadas…', 'en'), 'Loading authorized dates and tasks…');
  assert.equal(translatePortalPreviewText('Loading authorized dates and tasks…', 'es'), 'Consultando fechas y tareas autorizadas…');
  assert.equal(translatePortalPreviewText('No se pudo leer la zona horaria de agencia; el calendario usa UTC temporalmente.', 'en'), 'Could not load the agency time zone; the calendar is temporarily using UTC.');
  assert.equal(translatePortalPreviewText('Could not load calendar events.', 'es'), 'No se pudo consultar la agenda de eventos.');
  assert.equal(translatePortalPreviewText('Zona de agencia guardada: America/New_York.', 'en'), 'Agency time zone saved: America/New_York.');
  assert.equal(translatePortalPreviewText('Agency time zone saved: America/New_York.', 'es'), 'Zona de agencia guardada: America/New_York.');
  assert.equal(translatePortalPreviewText('Inicio · America/New_York', 'en'), 'Start · America/New_York');
  assert.equal(translatePortalPreviewText('End · America/New_York', 'es'), 'Fin · America/New_York');
  assert.equal(translatePortalPreviewText('Responsable actual · member-123', 'en'), 'Current assignee · member-123');
  assert.equal(translatePortalPreviewText('Current assignee · member-123', 'es'), 'Responsable actual · member-123');
});

test('translates event calendar summaries, empty states, and event enums without altering user values', () => {
  assert.equal(translatePortalPreviewText('Eventos persistidos en America/New_York, asociados opcionalmente a un claim.', 'en'), 'Events saved in America/New_York, optionally associated with a claim.');
  assert.equal(translatePortalPreviewText('Events saved in America/New_York, optionally associated with a claim.', 'es'), 'Eventos persistidos en America/New_York, asociados opcionalmente a un claim.');
  assert.equal(translatePortalPreviewText('No hay citas ni recordatorios para esta semana.', 'en'), 'No appointments or reminders for this week.');
  assert.equal(translatePortalPreviewText('No appointments or reminders for this day.', 'es'), 'No hay citas ni recordatorios para este día.');
  assert.equal(translatePortalPreviewText('appointment · 9:00 AM–10:00 AM America/New_York · scheduled · Living room', 'es'), 'Cita · 9:00 AM–10:00 AM America/New_York · Programado · Living room');
  assert.equal(translatePortalPreviewText('Cita · 9:00 AM–10:00 AM America/New_York · Programado · Sala de estar', 'en'), 'Appointment · 9:00 AM–10:00 AM America/New_York · Scheduled · Sala de estar');
  assert.equal(translatePortalPreviewText('inspection · 10:00 AM–11:00 AM America/New_York · completed · Roof', 'es'), 'Inspección · 10:00 AM–11:00 AM America/New_York · Completado · Roof');
  assert.equal(translatePortalPreviewText('Reminder · 11:00 AM–11:30 AM America/New_York · Canceled · Kitchen', 'es'), 'Recordatorio · 11:00 AM–11:30 AM America/New_York · Cancelado · Kitchen');
  assert.equal(translatePortalPreviewText('Recordatorio · 11:00 AM–11:30 AM America/New_York · Cancelado · Kitchen', 'en'), 'Reminder · 11:00 AM–11:30 AM America/New_York · Canceled · Kitchen');
  assert.equal(translatePortalPreviewText('Claim OCS-26-123 · water', 'es'), 'Claim OCS-26-123 · Agua');
  assert.equal(translatePortalPreviewText('1 evento(s) persistidos · API local · rol Admin.', 'en'), '1 saved event(s) · Local API · role Admin.');
  assert.equal(translatePortalPreviewText('La API local devolvió un evento con fecha inválida; se omitió esa fila.', 'en'), 'The local API returned an event with an invalid date; that row was skipped.');
});

test('translates connected dashboard states and dynamic claim, task, and activity labels', async () => {
  const pairs = [
    ['Resumen conectado · API local', 'Connected summary · Local API'],
    ['DEMO · DATOS SINTÉTICOS', 'DEMO · SYNTHETIC DATA'],
    ['El resumen aparecerá al confirmar los permisos de esta perspectiva.', 'The summary will appear after this role’s permissions are confirmed.'],
    ['No hay claims autorizados para este filtro.', 'No authorized claims match this filter.'],
    ['No hay eventos recientes en claims visibles para este rol.', 'No recent events are available for claims visible to this role.'],
    ['Buscar cliente o claim', 'Search clients or claims'],
    ['No se pudo cargar el resumen: API temporal no disponible', 'Could not load the summary: API temporal no disponible'],
    ['No se pudo cargar la bandeja: solicitud rechazada', 'Could not load the claims queue: solicitud rechazada'],
    ['14 claim(s) cargado(s) · hay más resultados.', '14 claim(s) loaded · more results available.'],
    ['Ingreso · Cerrado', 'Intake · Closed'],
    ['Cliente Demo · Urgente', 'Cliente Demo · Urgent'],
    ['OCS-26-00014 · 11/2/2026, 9:00:00 AM · Correcto', 'OCS-26-00014 · 11/2/2026, 9:00:00 AM · Succeeded'],
    ['Fuente: API local con permisos de tenant/rol. Sin datos de pagos; nada se envía a servicios reales.', 'Source: local API with tenant/role permissions. No payment data; nothing is sent to real services.'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, spanish);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish, english);
  }
  assert.equal(translatePortalPreviewText('Actividad de calendar event', 'en'), 'Activity for calendar event');
  assert.equal(translatePortalPreviewText('Activity for calendar event', 'es'), 'Actividad de cita');
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /new Date\(event\.occurredAt\)\.toLocaleString\(state\.uiLanguage==='es'\?'es':'en'\)/, 'dashboard activity timestamps use the selected interface locale');
});

test('translates local document activity events and preserves names, references, and dates', async () => {
  assert.equal(translatePortalPreviewText('document-preview', 'en'), 'Document preview');
  assert.equal(translatePortalPreviewText('Document generated', 'es'), 'Documento generado');
  assert.equal(translatePortalPreviewText('3 evento(s) visible(s) · localStorage demo.', 'en'), '3 visible event(s) · localStorage demo.');
  assert.equal(translatePortalPreviewText('3 visible event(s) · localStorage demo.', 'es'), '3 evento(s) visible(s) · localStorage demo.');
  assert.equal(translatePortalPreviewText('Admin · document-generated · Nov 2, 2026, 9:00 AM', 'en'), 'Admin · Document generated · Nov 2, 2026, 9:00 AM');
  assert.equal(translatePortalPreviewText('Admin · Document generated · Nov 2, 2026, 9:00 AM', 'es'), 'Admin · Documento generado · Nov 2, 2026, 9:00 AM');
  assert.equal(translatePortalPreviewText('Preview local de Intake Letter para OCS-26-00123', 'en'), 'Local preview of Intake Letter for OCS-26-00123');
  assert.equal(translatePortalPreviewText('Document metadata reviewed · remains internal · OCS-26-00123', 'es'), 'Metadatos de documento revisados · permanece interno · OCS-26-00123');
  assert.equal(translatePortalPreviewText('Luis Gonzalez: simulated signature recorded · non-binding', 'es'), 'Luis Gonzalez: firma ficticia registrada · no vinculante');
  assert.equal(translatePortalPreviewText('4 photo(s) listed for local review · metadata only', 'es'), '4 foto(s) listada(s) para revisión local · metadata únicamente');
  const source = await readFile(new URL('./document-library-view.js', import.meta.url), 'utf8');
  assert.match(source, /new Date\(item\.at\|\|Date\.now\(\)\)\.toLocaleString\(state\.uiLanguage==='es'\?'es-US':'en-US'\)/, 'document activity timestamps use the active interface locale');
});

test('switches the customer mobile preview tabs and keeps one tab keyboard active', () => {
  const makeNode = (key) => ({
    dataset: key,
    attrs: {},
    hidden: false,
    focused: false,
    setAttribute(name, value) { this.attrs[name] = value; },
    focus() { this.focused = true; },
  });
  const tabs = ['home', 'files', 'updates', 'support'].map((tab) => makeNode({ portalMobileTab: tab }));
  const panels = ['home', 'home', 'files', 'updates', 'support'].map((panel) => makeNode({ portalMobilePanel: panel }));
  const root = { dataset: {}, querySelectorAll(selector) { return selector.includes('tab]') ? tabs : panels; } };

  assert.equal(setPortalMobileTab(root, 'files'), true);
  assert.deepEqual(tabs.map((tab) => tab.attrs['aria-selected']), ['false', 'true', 'false', 'false']);
  assert.deepEqual(tabs.map((tab) => tab.attrs.tabindex), ['-1', '0', '-1', '-1']);
  assert.deepEqual(panels.map((panel) => panel.hidden), [true, true, false, true, true]);
  assert.equal(tabs[1].attrs['aria-controls'], 'portal-mobile-files');
  assert.equal(root.dataset.portalMobileTab, 'files');
  assert.equal(setPortalMobileTab(root, 'unknown'), false);
  assert.equal(root.dataset.portalMobileTab, 'files');
  assert.equal(movePortalMobileTabFocus(root, 'files', 'ArrowRight'), 'updates');
  assert.equal(tabs[2].focused, true);
  assert.equal(root.dataset.portalMobileTab, 'updates');
  assert.equal(movePortalMobileTabFocus(root, 'home', 'ArrowLeft'), 'support');
  assert.equal(movePortalMobileTabFocus(root, 'support', 'End'), 'support');
  assert.equal(movePortalMobileTabFocus(root, 'files', 'Tab'), false);
});

test('translates email intake status badges and neutral record counts in both directions',()=>{
  const statuses=[
    ['en revisión humana','under human review'],
    ['pendiente de clasificación humana','pending human classification'],
    ['aprobado · pendiente de aplicar','approved · pending application'],
    ['rechazado · editable para corregir','rejected · editable to correct'],
    ['cancelado · editable para reenviar','cancelled · editable to resubmit'],
    ['aplicado · cliente y claim creados','applied · client and claim created'],
  ];
  for(const [spanish,english] of statuses){
    const spanishBadge=`Estado de intake · ${spanish} · DEMO`;
    const englishBadge=`Intake status · ${english} · DEMO`;
    assert.equal(translatePortalPreviewText(spanishBadge,'en'),englishBadge);
    assert.equal(translatePortalPreviewText(englishBadge,'es'),spanishBadge);
  }
  assert.equal(translatePortalPreviewText('3 registro(s) · DEMO local','en'),'3 record(s) · local DEMO');
  assert.equal(translatePortalPreviewText('3 record(s) · local DEMO','es'),'3 registro(s) · DEMO local');
});

test('translates retention settings, class labels, hold summaries, and count previews in both directions',()=>{
  const copy=[
    ['Solo Admin puede consultar y editar borradores de retención en esta demo.','Only Admin can view and edit retention drafts in this demo.'],
    ['Legal holds · cobertura de clase completa','Legal holds · full-class coverage'],
    ['Actualizar borradores y holds','Refresh drafts and holds'],
    ['Retener durante · días','Retain for · days'],
    ['Sin configurar · sin plazo por defecto','Not configured · no default period'],
    ['Las clases administradas a nivel de plataforma no se pueden registrar desde una agencia.','Platform-managed classes cannot be held by an agency.'],
    ['Blob de documento','Document Blob'],
    ['Instantánea de idempotencia','Idempotency Snapshot'],
  ];
  for(const [spanish,english] of copy){
    assert.equal(translatePortalPreviewText(spanish,'en'),english);
    assert.equal(translatePortalPreviewText(english,'es'),spanish);
  }
  for(const [english,spanish] of [['Audit Event','Evento de auditoría'],['Oidc Login Transaction','Transacción de inicio de sesión OIDC'],['Relationship History','Historial de relaciones'],['Configuration History','Historial de configuración'],['Ai Usage Ledger','Registro de uso de IA']]) assert.equal(translatePortalPreviewText(english,'es'),spanish);
  assert.equal(translatePortalPreviewText('Alcance: clase completa · Referencia: DEMO-1 · Estado: active · Versión 2','en'),'Scope: full class · Reference: DEMO-1 · Status: Active · Version 2');
  assert.equal(translatePortalPreviewText('Scope: full class · Reference: DEMO-1 · Status: Released · Version 3','es'),'Alcance: clase completa · Referencia: DEMO-1 · Estado: Liberado · Versión 3');
  assert.equal(translatePortalPreviewText('Vista previa de demo · 12 registros ficticios por antigüedad · legal hold no evaluado · sin borrado.','en'),'Demo preview · 12 synthetic aged records · legal hold not evaluated · no deletion.');
  assert.equal(translatePortalPreviewText('4 aged records · 2 full-class hold(s) · 4 protected · no deletion.','es'),'4 registros por antigüedad · 2 hold(s) de clase completa · 4 protegidos · sin borrado.');
  assert.equal(translatePortalPreviewText('Marcador conservador: cada hold cubre todos los registros de esa clase dentro de esta agencia. Registrar o liberar un marcador no valida autoridad legal. Los datos se guardan solo en este navegador. No se elimina ningún dato.','en'),'Conservative marker: each hold covers every record of that class within this agency. Recording or releasing a marker does not validate legal authority. Data is saved only in this browser. No data is deleted.');
  assert.equal(translatePortalPreviewText('¿Liberar el hold de clase completa para Document Blob (DEMO-1)? Esta acción solo cambia el marcador local; no elimina datos.','en'),'Release the full-class hold for Document Blob (DEMO-1)? This action changes only the local marker; no data will be deleted.');
  assert.equal(translatePortalPreviewText('Approve only version 7 of the document retention draft? This does not activate or run deletions.','es'),'¿Aprobar únicamente la versión 7 del borrador de retención de documentos? Esto no activa ni ejecuta borrados.');
});

test('direct client task labels and options translate without translating the synthetic customer name',()=>{
  assert.equal(translatePortalPreviewText('Tarea de cliente','en'),'Client task');
  assert.equal(translatePortalPreviewText('Nueva tarea de agencia, claim o cliente','en'),'New agency, claim or client task');
  assert.equal(translatePortalPreviewText('Cliente · Synthetic customer','en'),'Client · Synthetic customer');
  assert.equal(translatePortalPreviewText('Client · Synthetic customer','es'),'Cliente · Synthetic customer');
});


test('calendar task scope subtitle includes direct clients in both languages',()=>{
  const es='Fechas de agencia · America/New_York · permisos aplicados por tarea y su claim o cliente.';
  const en='Agency dates · America/New_York · permissions applied per task and its claim or client.';
  assert.equal(translatePortalPreviewText(es,'en'),en);assert.equal(translatePortalPreviewText(en,'es'),es);
});

test('task reopening context labels and scoped row summary translate reversibly without changing task content',async()=>{
  await Promise.all([loadPortalPreviewTranslations('en'),loadPortalPreviewTranslations('es')]);
  for(const [es,en]of [['Actualizadas recientemente','Recently updated tasks'],['Detalle abierto','Task details open'],['Identificador','Identifier'],['Checklist requerido','Required checklist']]){assert.equal(translatePortalPreviewText(es,'en'),en);assert.equal(translatePortalPreviewText(en,'es'),es);}
  for(const role of ['Admin','Adjuster','Assistant','Accounting'])for(const count of [0,1,3]){const es=`${count} tarea(s) · API local · rol ${role}.`,en=`${count} task${count===1?'':'s'} · Local API · role ${role}.`;assert.equal(translatePortalPreviewText(es,'en'),en);assert.equal(translatePortalPreviewText(en,'es'),es);}
  assert.equal(translatePortalPreviewText('QA T1862 · título sintético de cliente','en'),'QA T1862 · título sintético de cliente');assert.deepEqual(findPortalTranslationCollisions(),[]);
});

test('personal Claim view SDK validation and permission messages translate in both directions',()=>{
 const pairs=[['La vista de claims no pasó la validación del cliente.','The claim view did not pass client validation.'],['Tu rol no tiene permiso para leer vistas personales de claims en esta agencia.','Your role cannot read personal claim views in this agency.'],['Tu rol no tiene permiso para editar vistas de claims en esta agencia.','Your role cannot edit personal claim views in this agency.'],['La vista de claims no existe o está fuera del alcance de tu rol.',"The claim view does not exist or is outside your role scope."],['La vista de claims cambió desde que la abriste. Actualiza y vuelve a intentarlo.','The claim view changed since you opened it. Refresh and try again.']];
 for(const[es,en]of pairs){assert.equal(translatePortalPreviewText(es,'en'),en);assert.equal(translatePortalPreviewText(en,'es'),es);}
});

test('personal Client view SDK copy roundtrips complete errors without changing status or literal surrounding data',()=>{
 const pairs=[["La vista de clientes no pasó la validación del cliente.", "The client view did not pass client validation."], ["Tu rol no tiene permiso para leer vistas personales de clientes en esta agencia.", "Your role cannot read personal client views in this agency."], ["Tu rol no tiene permiso para editar vistas de clientes en esta agencia.", "Your role cannot edit personal client views in this agency."], ["La vista de clientes no existe o está fuera del alcance de tu rol.", "The client view does not exist or is outside your role scope."], ["La vista de clientes cambió desde que la abriste. Actualiza y vuelve a intentarlo.", "The client view changed since you opened it. Refresh and try again."]];
 for(const status of ['409','422','500','503']){pairs.push([`No se pudo cargar la vista de clientes (HTTP ${status}).`,`The client view could not be loaded (HTTP ${status}).`],[`No se pudo guardar la vista de clientes (HTTP ${status}).`,`The client view could not be saved (HTTP ${status}).`]);}
 for(const[es,en]of pairs){assert.equal(translatePortalPreviewText(es,'en'),en);assert.equal(translatePortalPreviewText(en,'es'),es);}
 const literal='Synthetic Client literal: No se pudo cargar la vista de clientes (HTTP 503). <b>search</b>';assert.equal(translatePortalPreviewText(literal,'en'),literal);
});

test('Staff Home modal caption translates bidirectionally without relying on a workspace rerender',async()=>{await loadPortalPreviewTranslations('en');await loadPortalPreviewTranslations('es');assert.equal(translatePortalPreviewText('Agency home','es'),'Inicio de agencia');assert.equal(translatePortalPreviewText('Inicio de agencia','en'),'Agency home')});
