import{refreshStaffSourceLanguage}from'./staff-source-language.js';
import{refreshStaffClaimCreateLabels,localizeStaffClaimCreateTextNode,localizeStaffClaimCreateAttributes}from'./staff-claim-create-locale-binding.js';
import {refreshStaffClaimColumnLabels} from './staff-claim-column-i18n.js';
import {refreshClientIntakeLabels} from './staff-client-intake-view.js';
import {refreshRecordCustomValuesLabels} from './staff-record-custom-values-i18n.js';
import {refreshStaffClientTableLabels} from './staff-client-table-i18n.js';
import {translateClientPersonalViewText} from './staff-client-personal-view-i18n.js';
import {translatePersonalViewText,refreshStaffPortfolioFilterLabels} from './staff-personal-view-i18n.js';
import {translateStaffClaimWorkflowText,refreshStaffClaimWorkflowAssigneeLabels} from './staff-claim-workflow-i18n.js';
import {translateStaffCalendarRuntimeText} from './staff-calendar-runtime-i18n.js';
import {translateStaffTaskRuntimeText} from './staff-task-runtime-i18n.js';
import {translateLocalTaskRuntimeText} from './local-task-runtime-i18n.js';
import {translateInboxRuntimeText} from './inbox-runtime-i18n.js';
const ENGLISH_TO_SPANISH = new Map();
const SPANISH_TO_ENGLISH = new Map();
const loadedTranslationLanguages = new Set();
const translationLanguageLoads = new Map();
const OPERATIONAL_UI_TRANSLATIONS = Object.freeze([
  ['Propuesta de importación', 'Import proposal'],
  ['No se pudo abrir la propuesta de importación.', 'Import proposal could not be opened.'],
  ['Previsualización CSV', 'CSV preview'],
  ['No se pudo abrir la previsualización CSV.', 'CSV preview could not be opened.'],
  ['Volver al historial de importación', 'Back to import history'],
  ['No se pudo abrir el centro de importación.', 'Import center could not be opened.'],
  ['Centro de importación · consulta', 'Import center · read only'],
  ['El nombre visible y el color se usan en el Portal público. Los datos de contacto permanecen internos. Los cambios se auditan; no conectan correo, dominio, pagos ni servicios externos.', 'The display name and color are used in the public Portal. Contact details remain internal. Changes are audited; they do not connect email, domains, payments or external services.'],
  ['El permiso para administrar la marca ya no está disponible.', 'Permission to manage branding is no longer available.'],
  ['Se ocultó el perfil. Vuelve a verificar el acceso para continuar.', 'The profile is hidden. Verify access again to continue.'],
  ['La configuración cambió. Actualiza el perfil antes de guardar; se conservará tu borrador.', 'Configuration changed. Refresh the profile before saving; your draft will be preserved.'],
  ['La configuración cambió. Se conservaron tus cambios; revisa la versión actual antes de volver a guardar.', 'Settings changed. Your edits were preserved; review the current version before saving again.'],
  ['El perfil no corresponde a la agencia activa.', 'The profile does not belong to the active agency.'],
  ["Documento vinculado. Consulta su estado actual en Documentos del claim. La aprobación no acredita escaneo ni publicación.", "Document linked. Read its current status in claim Documents. Approval does not prove scanning or publication."],
  ["Genera un PDF interno vinculado al claim, en cuarentena privada y pendiente de escaneo. La plantilla y los permisos se verificarán de nuevo.", "Generate an internal PDF linked to the claim, in private quarantine pending scanning. The template and permissions will be checked again."],
  ["¿Generar este documento aprobado en cuarentena privada?", "Generate this approved document in private quarantine?"],
  ['Recibir nueva versión','Receive new version'],
  ['No se pudo abrir la gestión de equipo.', 'The team workspace could not be opened.'],
  ["Versión leída de la plantilla", "Read template version"],
  ["Descartar cambios Welcome", "Discard Welcome changes"],
  ["Releer plantilla guardada", "Reread saved template"],
  ["Guardar mis cambios sobre la versión leída", "Save my changes over the version read"],
  ["Se conservan tus cambios locales. Guardar los aplicará sobre la versión leída de la plantilla. No se guardó automáticamente.", "Your local changes are kept. Saving will apply them over the version read. Nothing was saved automatically."],
  ["La plantilla cambió en otra sesión. Se conservan tus cambios locales; revisa la versión leída antes de guardar.", "The template changed in another session. Your local changes are kept; review the version read before saving."],
  ["La identidad de la plantilla cambió.", "The template identity changed."],
  ["No se pudo verificar el permiso actual de la plantilla Welcome.", "Current permission for the Welcome template could not be verified."],
  ["No se pudo leer la plantilla Welcome.", "The Welcome template could not be read."],
  ["No se pudo guardar la plantilla Welcome.", "The Welcome template could not be saved."],
  ["La plantilla Welcome no pasó la validación del cliente.", "The Welcome template did not pass client validation."],

  ["La póliza quedó en cuarentena interna con escaneo pendiente. No se envió a IA ni a servicios externos; el archivo pertenece al expediente del cliente y todavía no está asociado al claim que vas a crear.", "The policy is in internal quarantine with scanning pending. It was not sent to AI or external services; the file belongs to the client record and is not yet linked to the claim being prepared."],
  ["El contexto de la carga cambió. Verifica los documentos actuales antes de volver a cargar.", "The upload context changed. Check the current documents before uploading again."],
  ["La identidad de la carga cambió.", "The upload identity changed."],
  ["Upload Policy requiere permiso actual de escritura y visibilidad Mortgage.", "Upload Policy requires current write permission and Mortgage visibility."],
  ["El contexto de la carga cambió. La selección local se borró; verifica los documentos actuales antes de volver a cargar. Una respuesta anterior puede haberse confirmado.", "The upload context changed. The local selection was cleared; check the current documents before uploading again. An earlier response may have committed."],
  ["El contexto de la carga cambió. Verifica los documentos actuales antes de volver a cargar; una respuesta anterior puede haberse confirmado.", "The upload context changed. Check the current documents before uploading again; an earlier response may have committed."],

  ['Revisar titular', 'Review policyholder'],
  ["Revisar propiedad", "Review property"],
  ["Revisar Mortgage", "Review Mortgage"],
  ["Revisar Claim", "Review Claim"],
  ["Cerrar alta de Claim", "Close Claim creation"],
  ["Responsable actual fuera de esta página · ", "Current assignee outside this page · "],
  ["Inicio de agencia", "Agency home"],
  ["No se pudo comprobar la confirmación del alta.", "The creation confirmation could not be checked."],
  ["No se pudo proteger el intento de alta.", "The creation attempt could not be protected."],
  ["La edición de campos sigue pendiente.", "The field edit is still pending."],
  ["El expediente requiere una nueva lectura.", "The claim needs a fresh read."],
  ["La confirmación del alta no pasó la validación del cliente.", "The creation confirmation did not pass client validation."],
  ["Verificando acceso y leyendo clientes…", "Verifying access and reading clients…"],
  ["Reintentar lectura de clientes", "Retry reading clients"],
  ["No se pudieron leer los clientes. Reintenta la lectura.", "Clients could not be read. Retry the read."],
  ["Tu rol no tiene permiso para leer clientes en esta agencia.", "Your role does not have permission to read clients in this agency."],
  ["La vista de clientes no pasó la validación del cliente.", "The client view did not pass client validation."],
  ["Tu rol no tiene permiso para leer vistas personales de clientes en esta agencia.", "Your role cannot read personal client views in this agency."],
  ["Tu rol no tiene permiso para editar vistas de clientes en esta agencia.", "Your role cannot edit personal client views in this agency."],
  ["La vista de clientes no existe o está fuera del alcance de tu rol.", "The client view does not exist or is outside your role scope."],
  ["La vista de clientes cambió desde que la abriste. Actualiza y vuelve a intentarlo.", "The client view changed since you opened it. Refresh and try again."],
  ["La vista de claims no pasó la validación del cliente.", "The claim view did not pass client validation."],
  ["Tu rol no tiene permiso para leer vistas personales de claims en esta agencia.", "Your role cannot read personal claim views in this agency."],
  ["Tu rol no tiene permiso para editar vistas de claims en esta agencia.", "Your role cannot edit personal claim views in this agency."],
  ["La vista de claims no existe o está fuera del alcance de tu rol.", "The claim view does not exist or is outside your role scope."],
  ["La vista de claims cambió desde que la abriste. Actualiza y vuelve a intentarlo.", "The claim view changed since you opened it. Refresh and try again."],
  ["Tu rol no tiene permiso para leer tareas en esta agencia.", "Your role cannot read tasks in this agency."],
  ["Tu rol no tiene permiso para consultar tareas en esta agencia.", "Your role cannot view tasks in this agency."],
  ["Abrir claim", "Open linked claim"],
  ["Bandeja de tareas","Task inbox"],
  ["Bandeja autenticada de tareas","Authenticated task inbox"],
  ["Buscar y filtrar tareas","Search and filter tasks"],
  ["Buscar tareas","Search for tasks"],
  ["Abiertas","Open tasks only"],
  ["Bloqueadas","Blocked tasks"],
  ["Completadas","Completed tasks"],
  ["Canceladas","Cancelled tasks"],
  ["No hay tareas visibles para este rol.","No tasks are visible for this role."],
  ["No hay tareas para estos filtros.","No tasks match these filters."],
  ["Nueva tarea","New task"],
  ["Cerrar alta de tarea","Close task creation"],
  ["Crear tarea autenticada","Create authenticated task"],
  ["Buscar claim","Search claim"],
  ["Responsable de la tarea","Task assignee"],
  ["Selecciona un miembro","Select a member"],
  ["Baja","Low"],
  ["Urgente","Urgent priority"],
  ["Requiere checklist para completarse","Requires a checklist for completion"],
  ["Crear tarea","Create task"],
  ["Ver tarea","View task"],
  ["Checklist requerida","Checklist required"],
  ["Checklist opcional","Optional checklist"],
  ["Prioridad:","Priority:"],
  ["Asociación de tarea:","Task association:"],
  ["Responsable:","Assignee:"],
  ["Editar tarea","Edit task"],
  ["Cambiar responsable","Change assignee"],
  ["Sin cambios","No reassignment"],
  ["Ver pasos archivados","View archived steps"],
  ["Ver pasos activos","View active steps"],
  ["Cancelar tarea","Cancel task"],
  ["Completar tarea","Complete task"],
  ["Agregar paso","Add step"],
  ["Paso requerido","Required step"],
  ["Archivar paso","Archive step"],
  ["Restaurar paso","Restore step"],
  ["Agrega al menos un paso requerido antes de completar.","Add at least one required step before completing."],
  ["Completa todos los pasos requeridos antes de completar.","Complete all required steps before completing."],
  ["Restaura la checklist activa antes de completar.","Return to the active checklist before completing."],
  ["Tarea actualizada.","Task updated."],
  ["Checklist actualizada.","Checklist updated."],
  ["Paso agregado al checklist.","Step added to the checklist."],
  ["No hay responsables elegibles","No eligible assignees"],
  ["Cargando responsables…","Loading assignees…"],
  ["Reintentar perfil","Retry agency profile"],
  ["Volver al espacio de agencia","Return to agency workspace"],
  ["Cargando detalle y checklist…","Loading task details and checklist…"],
  ["Cargando tareas autorizadas…","Loading authorized tasks…"],
  ["Cargando checklist autorizado…","Loading authorized checklist…"],
  ["Actualiza las opciones de la tarea después del guardado pendiente.", "Refresh the task options after the pending save."],
  ["Las opciones de la tarea cambiaron. Reinicia su lectura.", "The task options changed. Restart their read."],
  ["El permiso para las opciones de tarea cambió.", "Task option access changed."],
  ["La asociación seleccionada ya no está disponible. Revisa el ámbito antes de crear la tarea.", "The selected association is no longer available. Review the scope before creating the task."],
  ["Revisa la asociación de la tarea", "Review the task association"],
  ["Reintentar claims", "Retry claims"],
  ["La página de tareas cambió o no es válida. Reinicia la lectura.", "The task page changed or is invalid. Restart the read."],
  ["Releer tareas", "Reload tasks"],
  ["Reintentar tareas", "Retry tasks"],
  ["La selección de tareas cambió. Abre la tarea desde la lista actual.", "The task selection changed. Open the task from the current list."],
  ["La tarea y su checklist tienen versiones diferentes. Relee la tarea.", "The task and its checklist have different versions. Reload the task."],
  ["El acceso a tareas cambió. Verifica los permisos.", "Task access changed. Verify the permissions."],
  ["La confirmación de la tarea no coincide con el intento seleccionado.", "The task confirmation does not match the selected attempt."],
  ["Las lecturas de la tarea todavía no confirman el guardado.", "The task reads do not yet confirm the save."],
  ["La confirmación del paso no coincide con el checklist seleccionado.", "The step confirmation does not match the selected checklist."],
  ["Las lecturas del checklist todavía no confirman la misma versión de la tarea.", "The checklist reads do not yet confirm the same task version."],
  ["Actualiza los responsables elegibles para esta asociación.", "Refresh the eligible assignees for this association."],
  ["Los responsables de tareas cambiaron de contexto. Relee los responsables.", "The task assignees changed context. Reload the assignees."],
  ["La página de responsables de tareas no es válida. Relee los responsables.", "The task assignee page is invalid. Reload the assignees."],
  ["La tarea cambió. Actualiza las tareas antes de abrir el checklist.", "The task changed. Refresh the tasks before opening the checklist."],
  ["La página de checklist repite pasos. Reinicia la lectura.", "The checklist page repeats steps. Restart the read."],
  ["Cargar más pasos", "Load more steps"],
  ["El checklist tiene más páginas. Usa la lectura paginada.", "The checklist has more pages. Use the paginated read."],
  ["El paso no pasó la validación del cliente.", "The step did not pass client validation."],
  ["Paso confirmado", "Step confirmed"],
  ["Guardando paso de checklist…", "Saving checklist step…"],
  ["Paso confirmado y lecturas actualizadas.", "Step confirmed and views updated."],
  ["El paso se confirmó, pero faltan lecturas. Actualiza la vista; no repitas el guardado.", "The step was confirmed, but some views are missing. Refresh the view; do not save again."],
  ["El cambio de checklist fue rechazado. Revisa la versión actual antes de guardar.", "The checklist change was rejected. Review the current version before saving."],
  ["No se pudo reconciliar el checklist. Actualiza las lecturas.", "The checklist could not be reconciled. Refresh the views."],
  ["No se pudo verificar la confirmación del paso.", "The step confirmation could not be verified."],
  ["No se confirmó el paso. Reintenta el mismo intento pendiente sin cambiar los datos.", "The step was not confirmed. Retry the same pending attempt without changing the data."],
  ["No se envió el paso. Revisa el acceso y el contexto.", "The step was not sent. Review access and context."],
  ["Hay un paso pendiente. Reintenta el mismo intento sin cambiar sus datos.", "A step is pending. Retry the same attempt without changing its data."],
  ["Reintentar paso pendiente", "Retry pending step"],
  ["Actualizar lecturas de checklist", "Refresh checklist views"],
  ["No se envió la tarea. Revisa el acceso y el contexto.", "The task was not sent. Review access and context."],
  ["Guardando tarea…", "Saving task…"],
  ["Tarea confirmada", "Task confirmed"],
  ["Tarea confirmada y lecturas actualizadas.", "Task confirmed and views updated."],
  ["La tarea se confirmó, pero faltan lecturas. Actualiza la vista; no repitas el guardado.", "The task was confirmed, but some views are missing. Refresh the view; do not save again."],
  ["El cambio fue rechazado. Revisa la tarea actual antes de volver a guardar.", "The change was rejected. Review the current task before saving again."],
  ["Las tareas cambiaron. Actualiza el calendario.", "The tasks changed. Refresh the calendar."],
  ["No se pudo invalidar una proyección de tareas.", "A task projection could not be invalidated."],
  ["No se pudo reconciliar la lista de tareas. Actualiza las lecturas.", "The task list could not be reconciled. Refresh the views."],
  ["No se pudo verificar la confirmación de la tarea.", "The task confirmation could not be verified."],
  ["El permiso para guardar tareas cambió. Verifica el acceso.", "Permission to save tasks changed. Verify access."],
  ["No se confirmó el guardado. Reintenta el mismo intento pendiente sin cambiar los datos.", "The save was not confirmed. Retry the same pending attempt without changing the data."],
  ["Hay un guardado pendiente. Reintenta el mismo intento sin cambiar sus datos.", "A save is pending. Retry the same attempt without changing its data."],
  ["Reintentar tarea pendiente", "Retry pending task"],
  ["Actualizar lecturas de tareas", "Refresh task views"],
  ["El expediente o filtro de tareas cambió. Relee las tareas.", "The case file or task filter changed. Reload the tasks."],
  ["El acceso a tareas debe verificarse de nuevo.", "Task access must be verified again."],
  ["La página de tareas no avanzó. Relee las tareas.", "The task page did not advance. Reload the tasks."],
  ["Las tareas no pertenecen al expediente o filtro solicitado.", "The tasks do not belong to the requested case file or filter."],
  ["Los pasos no pertenecen a la tarea o filtro solicitado.", "The steps do not belong to the requested task or filter."],
  ["El checklist cambió de contexto. Relee las tareas.", "The checklist context changed. Reload the tasks."],
  ["La cartera o la sesión cambió. Actualiza la cartera.", "The portfolio or session changed. Refresh the portfolio."],
  ["No se pudo autorizar la cartera. Verifica la sesión y vuelve a intentar.", "The portfolio could not be authorized. Verify the session and try again."],
  ["El expediente o la sesión cambió; vuelve a abrir el expediente.", "The case file or session changed; reopen the case file."],
  ["Cargando documentos autorizados…", "Loading authorized documents…"],
  ["No se pudo cargar el módulo documental.", "The document module could not be loaded."],
  ["El expediente cambió mientras se preparaban documentos. Relee el expediente.", "The case file changed while documents were being prepared. Reopen the case file."],
  ["Los documentos cambiaron. Actualiza la lectura.", "The documents changed. Refresh the read."],
  ["El expediente cambió; relee el flujo.", "The case file changed; reload the workflow."],
  ["El resumen no pertenece al expediente solicitado.", "The summary does not belong to the requested case file."],
  ["El permiso del expediente cambió; verifica la sesión.", "The case file permission changed; verify the session."],
  ["La identidad del permiso no pasó la validación del cliente.", "The permission identity did not pass client validation."],
  ["El contexto documental no pasó la validación del cliente.", "The document context did not pass client validation."],
  ["No se pudo completar una lectura del expediente. Reintenta la sección afectada.", "A case file read could not be completed. Retry the affected section."],

  ["Restauración confirmada", "Restore confirmed"],
  ["Reintentar restauración", "Retry restore"],
  ["Actualizar lecturas del vínculo", "Refresh relationship details"],
  ["El expediente o el historial cambió. Cancela y revisa una nueva confirmación.", "The case file or history changed. Cancel and review a new confirmation."],
  ["No se pudo verificar la confirmación de restauración.", "The restore confirmation could not be verified."],
  ["El vínculo se confirmó; actualiza la cartera.", "The relationship was confirmed; refresh the portfolio."],
  ["El expediente cambió; actualiza la cartera.", "The case file changed; refresh the portfolio."],
  ["El vínculo cambió; relee el flujo.", "The relationship changed; reload the workflow."],
  ["No se pudo verificar la lista de responsables.", "The assignee list could not be verified."],
  ["La restauración se confirmó, pero faltan lecturas. Actualiza la vista; no repitas la restauración.", "The restore was confirmed, but some reads are missing. Refresh the view; do not repeat the restore."],
  ["La asociación y la vista están actualizadas.", "The relationship and the view are up to date."],
  ["La restauración fue rechazada. Revisa las lecturas actuales antes de confirmar otra.", "The restore was rejected. Review the current reads before confirming again."],
  ["La asociación se restauró en este claim.", "The association was restored in this claim."],
  ["La asociación ya estaba vinculada a este claim.", "The association was already linked to this claim."],

  ["El historial almacenado no corresponde al expediente actual.", "The cached history does not belong to the current case file."],
  ["Releer vínculos", "Reload relationships"],
  ["La página de vínculos no avanzó. Relee el historial.", "The relationship page did not advance. Reload the history."],
  ["El expediente cambió. Relee sus vínculos.", "The case file changed. Reload its relationships."],
  ["El historial recibido no pertenece al claim solicitado.", "The received history does not belong to the requested claim."],

  ["El acceso al historial no está verificado.", "History access is not verified."],
  ["El acceso al historial debe verificarse de nuevo.", "History access must be verified again."],
  ["El expediente cambió. Relee su actividad.", "The case file changed. Reload its activity."],
  ["La página de actividad no avanzó. Relee el historial.", "The activity page did not advance. Reload the history."],
  ["La actividad almacenada no corresponde al expediente actual.", "The cached activity does not belong to the current case file."],
  ["Releer actividad", "Reload activity"],

  ["El guardado de la nota se confirmó.", "The note save was confirmed."],
  ["La nota editada no está en esta página. Selecciona una nota o inicia una nueva.", "The edited note is not on this page. Select a note or start a new one."],
  ["Reintentar cambio de nota", "Retry note change"],
  ["La nota cambió; relee su versión antes de guardar.", "The note changed; reload its version before saving."],
  ["La nota cambió; revisa la versión actual antes de editar.", "The note changed; review the current version before editing."],
  ["No se pudo verificar la confirmación de la nota.", "The note confirmation could not be verified."],
  ["La lectura de notas no confirmó la versión guardada.", "The notes read did not confirm the saved version."],

  ["Las notas almacenadas están ocultas hasta verificar su clasificación.", "Cached notes are hidden until their classification is verified."],
  ["Releer notas autorizadas", "Reload authorized notes"],
  ["La clasificación de notas debe verificarse de nuevo.", "Note classification must be verified again."],
  ["No se pudo verificar la clasificación de las notas recibidas.", "The classification of the received notes could not be verified."],
  ["La respuesta de notas no coincide con el expediente o los filtros solicitados.", "The notes response does not match the requested case file or filters."],
  ["El acceso a las notas debe verificarse de nuevo.", "Access to notes must be verified again."],
  ["El expediente o los filtros cambiaron. Relee las notas.", "The case file or filters changed. Reload the notes."],

  ["El acceso a Workflow Studio no está verificado. Se ocultaron borradores, editor e historial.", "Workflow Studio access is not verified. Drafts, the editor, and history are hidden."],
  ["Verificar acceso al módulo", "Verify module access"], ["Verificando acceso…", "Verifying access…"],
  ["No se pudo verificar el acceso a Workflow Studio.", "Workflow Studio access could not be verified."],
  ["Actualiza el historial para consultar las versiones publicadas.", "Refresh history to read the published versions."],
  ["El permiso del flujo cambió; vuelve a abrir el expediente.", "Workflow permission changed; reopen the case file."],
  ["El flujo está oculto hasta volver a verificar el acceso al expediente.", "The workflow is hidden until access to the case file is verified again."],
  ["No se pudo verificar la sesión; el flujo permanece oculto.", "The session could not be verified; the workflow remains hidden."],
  ["La etapa se confirmó, pero no se pudo actualizar la vista. Actualiza la lectura; no repitas la transición.", "The stage change was confirmed, but the view could not be refreshed. Refresh the read; do not repeat the transition."],
  ["La cartera cambió; actualiza la lectura.", "The portfolio changed; refresh the read."],
  ["La etapa se confirmó; actualizando las lecturas…", "The stage change was confirmed; refreshing the reads…"],
  ["No se pudo verificar la cartera; actualiza la lectura.", "The portfolio could not be verified; refresh the read."],
  ["La etapa se confirmó, pero no se pudo actualizar la cartera. Reintenta la lectura.", "The stage change was confirmed, but the portfolio could not be refreshed. Retry the read."],
  ["La etapa se confirmó, pero el flujo necesita una nueva lectura.", "The stage change was confirmed, but the workflow needs a new read."],
  ["La etapa se confirmó, pero no se pudo actualizar toda la vista. Actualiza la lectura; no repitas la transición.", "The stage change was confirmed, but parts of the view could not be refreshed. Refresh the read; do not repeat the transition."],
  ["El flujo y el detalle tienen versiones diferentes. Vuelve a abrir el expediente.", "The workflow and detail have different versions. Reopen the case file."],
  ["La asignación se confirmó; actualizando las lecturas…", "The assignment was confirmed; refreshing the reads…"],
  ["La asignación se confirmó, pero no se pudo actualizar toda la vista. Relee el expediente; no repitas la asignación.", "The assignment was confirmed, but parts of the view could not be refreshed. Reopen the case file; do not repeat the assignment."],
  ["La asignación se confirmó, pero no se pudo actualizar la cartera. Reintenta la lectura.", "The assignment was confirmed, but the portfolio could not be refreshed. Retry the read."],
  ["La asignación se confirmó, pero el flujo necesita una nueva lectura.", "The assignment was confirmed, but the workflow needs a new read."],
  ["El responsable leído cambió después de la confirmación. Relee el expediente antes de asignar de nuevo.", "The assignee read after confirmation has changed. Reopen the case file before assigning again."],
  ["Releer expediente", "Reopen case file"],
  ["Resuelve primero la operación pendiente usando su botón de reintento.", "Resolve the pending operation using its retry button first."],
  ["Responsable actualizado en el claim.", "Assignee updated on the claim."],
  ["Guardando responsable…", "Saving assignee…"],
  ["El guardado se confirmó, pero no se pudo actualizar toda la vista. Relee el expediente; no repitas el guardado.", "The save was confirmed, but parts of the view could not be refreshed. Reopen the case file; do not repeat the save."],
  ["El expediente o la sesión cambió. Relee el expediente antes de guardar.", "The case file or session changed. Reopen the case file before saving."],
  ["El expediente cambió; actualiza la lectura de la cartera.", "The case file changed; refresh the portfolio read."],
  ["Revisa el tipo de pérdida y el código de región.", "Check the loss type and region code."],
  ["No se pudo verificar el expediente. Reintenta la lectura para comprobar el acceso.", "The case file could not be verified. Retry the read to check access."],
  ["El flujo necesita una nueva lectura del expediente.", "The workflow needs a new read of the case file."],
  ["El claim tenía cambios nuevos. Se cargó la versión actual; revisa los campos antes de guardar.", "The claim had newer changes. The current version was loaded; review the fields before saving."],
  ["El claim cambió; no se pudo actualizar la lectura. Relee el expediente antes de guardar.", "The claim changed, but the read could not be refreshed. Reopen the case file before saving."],
  ["El guardado está pendiente de confirmación. Consulta o cancela el envío antes de continuar.", "The save is awaiting confirmation. Check or cancel the submission before continuing."],
  ["Guardado confirmado. Revisa el perfil actual y tu borrador antes de guardar otra vez.", "Save confirmed. Review the current profile and your draft before saving again."],
  ["Se bloqueó el envío pendiente. No se deshizo ningún cambio anterior; revisa el perfil actual.", "The pending submission was blocked. No earlier change was undone; review the current profile."],
  ["El recibo anterior no permite confirmar este guardado. No se reenviarán datos automáticamente.", "The earlier receipt cannot confirm this save. Data will not be sent again automatically."],
  ["El resultado sigue sin confirmar. Cancelar sólo impide envíos futuros; no deshace cambios anteriores.", "The outcome remains unconfirmed. Cancel only blocks future submissions; it does not undo earlier changes."],
  ["Hay un guardado pendiente. No se reenviará al recargar. Consultar confirma el intento original; cancelar sólo bloquea envíos futuros y no deshace cambios.", "A save is pending. Reloading will not send it again. Check confirms the original operation; cancel only blocks future submissions and does not undo changes."],
  ["No se pudo verificar la recuperación del perfil. No se enviarán cambios.", "Profile recovery could not be verified. No changes will be sent."],
  ["Consultar guardado pendiente", "Check pending save"],
  ["Cancelar envío pendiente", "Cancel pending submission"],
  ["No se pudo confirmar el guardado. La referencia pendiente se conserva.", "The save could not be confirmed. Its pending reference is retained."],
  ["Nombre visible en el Portal", "Public Portal name"],
  ["Escribe un nombre visible de1 a120 caracteres, sin controles.", "Enter a public name of1 to120 characters without control characters."],
  ["Guardado confirmado. El resumen y la cartera se actualizaron.", "Save confirmed. The summary and portfolio were refreshed."],
  ["No se guardaron los cambios: el ajustador asignado necesita una licencia activa para la nueva región. Mantén la región actual o pide a una persona autorizada que revise la licencia o la asignación. Después, relee el expediente y revisa los campos antes de guardar.", "The changes were not saved: the assigned adjuster needs an active license for the new region. Keep the current region or ask an authorized person to review the license or assignment. Then reopen the case file and review the fields before saving."],
  ["No se guardaron los cambios: el responsable asignado no está activo. Pide a una persona autorizada que revise la asignación. Después, relee el expediente y revisa los campos antes de guardar.", "The changes were not saved: the assigned member is not active. Ask an authorized person to review the assignment. Then reopen the case file and review the fields before saving."],
  ["El guardado se confirmó; actualizando las lecturas…", "Save confirmed; refreshing the reads…"],
  ["La respuesta del guardado pudo perderse. Reintenta la misma operación sin cambiar los campos.", "The save response may have been lost. Retry the same operation without changing the fields."],
  ["El claim cambió; actualizando la lectura…", "The claim changed; refreshing the read…"],
  ["No se pudo verificar el permiso para editar este claim.", "Permission to edit this claim could not be verified."],
  ["Reintentar guardado pendiente", "Retry pending save"],
  ["El perfil se guardó, pero no se pudo actualizar toda la vista. Relee el expediente; no repitas el guardado.", "The profile save was confirmed, but parts of the view could not be refreshed. Reopen the case file; do not repeat the save."],
  ["El perfil o la sesión cambió. Relee el expediente antes de guardar.", "The profile or session changed. Reopen the case file before saving."],
  ["El nombre del cliente cambió; actualiza la lectura de la cartera.", "The client name changed; refresh the portfolio read."],
  ["Actualiza los claims del cliente para consultar el nombre vigente.", "Refresh the client claims to read the current name."],
  ["El nombre del cliente debe tener entre 1 y 200 caracteres.", "The client name must contain between 1 and 200 characters."],
  ["El perfil cambió en otra sesión. Se cargó la versión actual; revisa el nombre antes de guardar.", "The profile changed in another session. The current version was loaded; review the name before saving."],
  ["El perfil cambió; no se pudo verificar la versión actual. Relee el expediente.", "The profile changed; its current version could not be verified. Reopen the case file."],
  ["Perfil confirmado. El Claim y la cartera muestran el nombre vigente.", "Profile save confirmed. The claim and portfolio show the current name."],
  ["El perfil se guardó; actualizando las lecturas…", "Profile save confirmed; refreshing the reads…"],
  ["La respuesta del perfil pudo perderse. Reintenta la misma operación sin cambiar el nombre.", "The profile response may have been lost. Retry the same operation without changing the name."],
  ["El perfil cambió; actualizando la lectura…", "The profile changed; refreshing the read…"],
  ["El perfil leído tiene una versión anterior. Relee el expediente.", "The profile read returned an older version. Reopen the case file."],
  ["Reintentar guardado del perfil", "Retry profile save"],
  ["El contexto del dossier cambió. Actualiza la lectura antes de continuar.", "The dossier context changed. Refresh the read before continuing."],
  ["Hoy", "Today"], ["Mes", "Month"], ["Semana", "Week"],
  ["Fecha de referencia", "Reference date"],
  ["Ir a la fecha", "Go to date"],
  ["Desde (incluido)", "From (inclusive)"],
  ["Hasta (excluido)", "To (exclusive)"],
  ["Consultar rango", "Read date range"],
  ["Rango próximo", "Upcoming range"],
  ["El inicio se incluye y el fin se excluye. Los pendientes sin fecha inicial ignoran este rango.", "The start is included and the end is excluded. Pending reminders without a start date ignore this range."],
  ["Elige una fecha válida.", "Choose a valid date."],
  ["El fin del rango debe ser posterior al inicio.", "The range end must be after its start."],

  ["Corte UTC:", "UTC cutoff:"],
  ["Aviso de recordatorios internos", "Internal reminder notice"],
  ["Revisar pendientes", "Review pending reminders"],
  ["Actualizar aviso", "Refresh notice"],
  ["Según tus permisos actuales. Consulta al abrir o actualizar esta vista; sin envío automático ni acuse de lectura.", "Based on your current permissions. Checked when opening or refreshing this view; no automatic delivery or read receipt."],
  ["Hay un recordatorio pendiente para revisar.", "There is a pending reminder to review."],
  ["Esta página no contiene recordatorios; quedan páginas por consultar.", "This page contains no reminders; there are more pages to check."],
  ["No se pudo consultar el aviso. Actualiza para reintentar.", "The notice could not be loaded. Refresh to retry."],
  ["No se pudo verificar el acceso al aviso.", "Access to the notice could not be verified."],
  ["Consultando recordatorios autorizados…", "Checking authorized reminders…"],
  ["Hay más pendientes. Revisa la lista completa; este aviso muestra solo el primero disponible.", "There are more pending reminders. Review the full list; this notice shows only the first available reminder."],
  ["No quedan páginas de pendientes para este corte.", "There are no more pending pages for this cutoff."],
  ["Actualizadas recientemente", "Recently updated tasks"],
  ["Detalle abierto", "Task details open"],
  ["Identificador", "Identifier"],
  ["Checklist requerido", "Required checklist"],
  ["La respuesta de reabrir la tarea pudo perderse. Reintenta la misma operación; sus campos están bloqueados.", "The response to reopening the task may have been lost. Retry the same operation; its fields are locked."],
  ["Reabrir tarea", "Reopen task"],
  ["Reabrir tarea completada", "Reopen completed task"],
  ["Motivo de reapertura", "Reason for reopening"],
  ["El historial registra la reapertura; el motivo no se conserva.", "The history records the reopening; the reason is not retained."],
  ["Confirmo que la tarea debe volver a estar abierta.", "I confirm that the task should be open again."],
  ["Confirmar reapertura", "Confirm reopening"],
  ["Cancelar reapertura", "Cancel reopening"],
  ["Escribe un motivo de reapertura.", "Enter a reason for reopening."],
  ["Reapertura confirmada.", "Reopening confirmed."],
  ["La respuesta de reapertura de tarea no pasó la validación del cliente.", "The reopened task response failed client validation."],
  ["Reabrir tareas completadas", "Reopen completed tasks"],
  ["La tarea se guardó, pero no se pudo actualizar la vista.", "The task was saved, but the view could not be refreshed."],
  ["La respuesta pudo perderse. Reintenta el mismo guardado antes de cambiar la tarea.", "The response may have been lost. Retry the same save before changing the task."],
  ["La respuesta no corresponde a la asociación de tarea.", "The response does not match the task association."],
  ["Los responsables no corresponden a la asociación de tarea.", "Assignees do not match the task association."],
  ["Nueva tarea de agencia, claim o cliente", "New agency, claim or client task"],
  ["Elige una tarea de agencia o vincúlala a un claim o cliente autorizado. La asociación se conserva después de crearla.", "Choose an agency task or link it to an authorized claim or client. The association is kept after creation."],
  ["Tarea de cliente", "Client task"],
  ["Buscar cliente", "Search client"],
  ["Buscar clientes", "Search clients"],
  ["Buscando clientes…", "Searching clients…"],
  ["Cargando clientes…", "Loading clients…"],
  ["Cargar más clientes", "Load more clients"],
  ["Reintentar clientes", "Retry clients"],
  ["No se pudieron cargar clientes autorizados.", "Could not load authorized clients."],
  ["Tarea creada y asociada al cliente.", "Task created and linked to the client."],
  ["El cliente seleccionado ya no está disponible; revisa la asociación de la tarea antes de crearla.", "The selected client is no longer available; review the task association before creating it."],
  ["Bandeja vinculada a la agencia seleccionada. El servidor filtra por permisos y alcance de tarea y de su claim o cliente asociado; completar sigue sujeto a checklist requerido.", "Inbox linked to the selected agency. The server filters by permissions and task scope and by the linked claim or client; completion still requires the mandatory checklist."],
  ["Nueva tarea de agencia o claim", "New agency or claim task"],
  ["Elige una tarea de agencia o vincúlala a un claim autorizado. La asociación se conserva después de crearla.", "Choose an agency task or link it to an authorized claim. The association is kept after creation."],
  ["Ámbito de la tarea", "Task scope"],
  ["Tarea de agencia (sin claim)", "Agency task (no claim)"],
  ["Tarea de agencia", "Agency task"],
  ["Tarea de agencia creada.", "Agency task created."],
  ["Asociación de tarea", "Task association"],
  ["Bandeja vinculada a la agencia seleccionada. El servidor filtra por permisos y alcance de tarea y, cuando existe, de claim; completar sigue sujeto a checklist requerido.", "Inbox linked to the selected agency. The server filters by permissions and task scope, and claim scope when linked; completion still requires the mandatory checklist."],
  ['Readiness y operaciones', 'Readiness & operations'],
  ['Progreso de lotes de importación', 'Import batch progress'],
  ['Borrador · falta enviar a revisión', 'Draft · not sent for review'],
  ['Pendiente de aprobación humana independiente', 'Awaiting independent human approval'],
  ['Propuesta vinculada · abre para cargar estado de revisión', 'Proposal linked · open it to load review status'],
  ['Conflicto 409 · requiere reconciliación', '409 conflict · reconciliation required'],
  ['Exportación amplia · lotes de revisión separados', 'Large export · separate review batches'],
  ['Solo este lote se previsualiza y prepara. Cada lote requiere revisión humana independiente.', 'Only this batch is previewed and staged. Each batch requires its own independent human review.'],
  ['El CSV sigue en memoria de pestaña; solo se envían las columnas mapeadas.', 'CSV stays in tab memory; only mapped columns are sent.'],
  ['El archivo no se guarda en localStorage ni se envía a Claim Wizard. Límite local: 16 MiB y 10,000 filas, en lotes de hasta 100. Cada lote crea una propuesta independiente y requiere su propia revisión. El hash y cursor del lote se guardan localmente para retomar tras volver a seleccionar el mismo archivo. Solo se envían columnas mapeadas; no incluyas datos financieros ni columnas innecesarias.', 'The file is not stored in localStorage or sent to Claim Wizard. Local limit: 16 MiB and 10,000 rows, split into batches of up to 100. Each batch creates a separate proposal and requires independent review. Its fingerprint and batch position are stored locally to resume after reselecting the same file. Only mapped columns are sent; omit financial data and unused columns.'],
  ['Revísala en el paso de propuestas.', 'Review it in the proposals step.'],
  ['Ese lote CSV ya no está disponible. Vuelve a seleccionar el archivo.', 'That CSV batch is no longer available. Re-select the file.'],
  ['Un intento anterior de este lote pudo haberse completado. El reintento reutiliza su clave idempotente; el servidor devuelve la propuesta original o rechaza un replay cambiado. Un conflicto mantiene seleccionado este lote. El CSV no se guarda.', 'A prior request for this batch may have completed. The retry reuses its saved idempotency key; the server returns the original proposal or rejects a changed replay. A conflict keeps this batch selected. The CSV itself is not saved.'],
  ['Sin intentos', 'Never attempted'], ['Intento sin cierre', 'Attempt unfinished'],
  ['Último intento correcto', 'Last attempt succeeded'], ['Fuente cambió', 'Source changed'],
  ['Último intento fallido', 'Last attempt failed'],
  ['Reconciliación de conflicto 409 · limitada a esta agencia', '409 conflict reconciliation · agency scoped'],
  ['Falló la reconciliación', 'Reconciliation failed'],
  ['No se encontró una propuesta coincidente. El cursor permanece sin cambios.', 'No matching proposal was found. The cursor remains unchanged.'],
  ['El resultado es parcial, múltiple o revertido. No se puede vincular automáticamente; revisa cada propuesta y resuelve manualmente.', 'The result is partial, multiple, or reversed. It cannot be linked automatically; review each proposal and resolve it manually.'],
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
  ['No se canceló el borrador:', 'Could not cancel the draft:'],
  ['No se cargaron los borradores:', 'Could not load invitation drafts:'],
  ['Usa un correo sintético reservado, por ejemplo user@example.invalid.', 'Use a reserved synthetic email, for example user@example.invalid.'],
  ['Origen: simulación local de datos sintéticos · no IA/OCR ni apertura del archivo almacenado', 'Source: local simulation with synthetic data · no AI/OCR or access to the stored file'],
  ['La tarea se guardó, pero no se pudo actualizar la vista.', 'The task was saved, but the view could not be refreshed.'],
  ['La tarea ya no está disponible para este rol; se actualizaron las tareas visibles.', 'The task is no longer available to this role; visible tasks were refreshed.'],
  ['La respuesta de la asignación pudo perderse. Reintenta para resolver la misma operación antes de hacer otro cambio.', 'The assignment response may have been lost. Retry to resolve the same operation before making another change.'],
  ['La respuesta del cambio de etapa pudo perderse. Reintenta para resolver la misma operación antes de hacer otro cambio.', 'The stage-change response may have been lost. Retry to resolve the same operation before making another change.'],
  ['Reintentar asignación', 'Retry assignment'],
  ['La respuesta pudo perderse. Los datos están bloqueados para reintentar la misma creación sin duplicar el cliente.', 'The response may have been lost. The fields are locked so the same client creation can be retried without duplicating the client.'],
  ['Reintentar la misma creación', 'Retry the same creation'],
  ['La respuesta de creación pudo perderse. Reintenta sin cambiar los datos para resolver la misma operación.', 'The client creation response may have been lost. Retry without changing the fields to resolve the same operation.'],
  ['La respuesta pudo perderse. Reintenta para resolver el mismo guardado; la plantilla está bloqueada.', 'The response may have been lost. Retry to resolve the same save; the template is locked.'],
  ['Reintentar guardado', 'Retry save'],
  ['La plantilla cambió en otra sesión. Se cargó la versión actual; revisa tus cambios antes de guardar.', 'The template changed in another session. The current version has been loaded; review your edits before saving.'],
  ['El acceso o el permiso para editar la plantilla cambió. Recarga antes de guardar.', 'Access or permission to edit the template changed. Reload before saving.'],
  ['La respuesta pudo perderse. Reintenta para resolver la misma cita; los datos están bloqueados.', 'The response may have been lost. Retry to resolve the same appointment; the fields are locked.'],
  ['Reintentar cita', 'Retry appointment'],
  ['La respuesta pudo perderse. Reintenta el mismo guardado; el contenido está bloqueado para evitar cambiar la operación.', 'The response may have been lost. Retry the same save; the content is locked to prevent changing the operation.'],
  ['La solicitud de eliminación no coincide con el intento anterior o cambió el acceso. Actualiza el perfil y confirma de nuevo.', 'The deletion request does not match the previous attempt or access changed. Refresh the profile and confirm again.'],
  ['No hay filas inválidas ni conflictos que requieran corrección.', 'There are no invalid rows or conflicts to correct.'],
  ['inválida', 'invalid'],
  ['No se pudo guardar la corrección en memoria. Revisa la fila, columna y longitud del valor.', 'Could not store the in-memory correction. Check the row, column, and value length.'],
  ['El almacén local de Email Intake está dañado. Restablece la demo antes de guardar.', 'The local Email Intake store is damaged. Reset the demo before saving.'],
  ['El almacén local de Email Intake no tiene un formato válido. Restablece la demo antes de guardar.', 'The local Email Intake store has an invalid format. Reset the demo before saving.'],
  ['El almacén local de Email Intake contiene registros inválidos. Restablece la demo antes de guardar.', 'The local Email Intake store contains invalid records. Reset the demo before saving.'],
  ['El máximo de borradores locales de Email Intake es 500. Elimina borradores o restablece la demo.', 'Email Intake is limited to 500 local drafts. Delete drafts or reset the demo.'],
  ['Cargando el batch vinculado de Import Center…', 'Loading the linked Import Center batch…'],
  ['No se pudo cargar el batch vinculado', 'Could not load the linked batch'],
  ['Reintentar batch vinculado', 'Retry linked batch'],
  ['Borrador · pendiente de envío', 'Draft · awaiting submit'],
  ['Pendiente de revisión independiente', 'Pending independent review'],
  ['Aplicado tras aprobación independiente', 'Applied after independent approval'],
  ['El batch aprobado aplicó los claims.', 'Claims were applied by the reviewed batch.'],
  ['La reversión está registrada en Import Center.', 'The Import Center reversal is recorded.'],
  ['Elegir acción de cliente para', 'Choose client action for'],
  ['Elige una acción de cliente…', 'Choose a client action…'],
  ['Decisión de cliente obligatoria · no se infiere identidad por nombre ni dirección', 'Required client decision · no identity is inferred from name or address'],
  ['Crear cliente nuevo desde este registro revisado', 'Create a new client from this reviewed record'],
  ['Asociar a cliente existente', 'Match existing client'],
  ['Elige exactamente una acción para cada candidata. OCS no infiere identidad por nombre ni dirección. El cliente asociado debe seguir activo y sin cambios hasta la aprobación independiente.', 'Choose exactly one action for every candidate. OCS does not infer identity from name or address. Existing clients must remain active and unchanged until independent approval.'],
  ['Acción de cliente', 'Client action'],
  ['Acción de cliente: crear un cliente nuevo', 'Client action: create a new client'],
  ['La acción de cliente requiere revisión nueva', 'Client action needs renewed review'],
  ['Crear un cliente nuevo desde esta fila revisada', 'Create a new client from this reviewed row'],
  ['La decisión de cliente quedó guardada en este borrador.', 'The client decision is saved in this draft.'],
  ['Este borrador histórico no guarda la elección de cliente. No se puede enviar ni aprobar. Cancélalo y crea una propuesta nueva con una elección explícita por fila. Vuelve a cargar el CSV original si sus filas ya no están en esta sesión.', 'This historical draft has no recorded client choice. It cannot be submitted or approved. Cancel it and create a fresh proposal with an explicit choice for every row. Re-upload the original CSV if its rows are no longer in this session.'],
  ['Cancelar y rehacer propuesta', 'Cancel and rebuild proposal'],
  ['Se cancelará el borrador y se eliminarán sus filas preparadas. Conserva y vuelve a cargar el CSV original para revisar la identidad de cada cliente. ¿Continuar?', 'This legacy proposal will be cancelled and its staged rows cleared. Re-upload the original CSV to review each client choice. Continue?'],
  ['Se cancelará el borrador y se eliminarán sus filas preparadas. Volverás a la selección de cliente para crear una propuesta nueva. ¿Continuar?', 'This legacy proposal will be cancelled and its staged rows cleared. You will return to the client choice step and create a new proposal. Continue?'],
  ['Borrador cancelado. Vuelve a cargar el CSV original y elige la acción de cliente en cada fila.', 'Draft cancelled. Re-upload the original CSV and choose the client action for every row.'],
  ['Borrador cancelado. Revisa una nueva propuesta y elige la acción de cliente para cada fila.', 'Draft cancelled. Review a new proposal and choose the client action for every row.'],
  ['Esta propuesta de origen ya tiene un batch terminal. Un registro solo puede revisarse de nuevo cuando todas sus importaciones aplicadas estén revertidas y el proveedor informe una versión diferente. Las propuestas canceladas o rechazadas no aplicaron claims.', 'This source proposal has a terminal batch. A source record can be reviewed again only after every prior applied import is reversed and the provider reports a different source version. Cancelled or rejected proposals applied no claims.'],
  ['La vista previa quedó desactualizada. Actualiza esquema/mapeo y vuelve a validarla.', 'This preview is stale. Refresh the schema/mapping and run validation again.'],
  ['Registrar intención de Luis · demo', 'Record Luis demo intent'],
  ['Registrar intención ficticia con consentimiento; no es firma legal', 'Record simulated intent with consent; not a legal signature'],
  ['Esperando intención · demo', 'Waiting for demo intent'],
  ['Intenciones completas · demo no vinculante', 'Intents complete · non-binding demo'],
  ['Luis Gonzalez confirmó una intención demo local · no es firma legal', 'Luis Gonzalez confirmed a local demo intent · no legal signature'],
  ['Alex Parker confirmó una intención demo local · no es firma legal', 'Alex Parker confirmed a local demo intent · no legal signature'],
  ['Administración del entorno · demo', 'Demo environment administration'],
  ['Quién administra la infraestructura (propuesta)', 'Who would administer the infrastructure (proposal)'],
  ['Gestionado por OCS · entorno dedicado por agencia', 'OCS-managed · dedicated agency environment'],
  ['Infraestructura propia · entorno dedicado por agencia', 'Agency-owned infrastructure · dedicated agency environment'],
  ['Ambas opciones conservan el entorno dedicado por agencia. La demo no aprovisiona infraestructura ni crea cuentas reales.', 'Both options preserve a dedicated environment per agency. The demo provisions no infrastructure or real accounts.'],
  ['Administración del entorno dedicado · demo', 'Dedicated environment administration · demo'],
  ['Cambios ficticios guardados solo en este navegador. Cualquiera de las dos modalidades mantiene el entorno dedicado por agencia; la demo no aprovisiona infraestructura.', 'Synthetic changes saved only in this browser. Both modes preserve a dedicated environment per agency; the demo does not provision infrastructure.'],
  ['Todas', 'All approval statuses'],
  ['Pendiente', 'Pending'],
  ['Aprobada', 'Approved request'],
  ['Rechazada', 'Rejected request'],
  ['Cancelada', 'Cancelled'],
  ['Desconocido', 'Not confirmed'],
  ['En escrow', 'Escrow included'],
  ['Sin escrow', 'No escrow'],
  ['Filtrar claims', 'Filter claims'],
  ['La tarea se guardará en la agencia seleccionada y quedará vinculada al claim elegido.', 'The task will be saved to the selected agency and linked to the chosen claim.'],
  ['Cargar más claims', 'Load more claims'],
  ['Fecha límite (opcional)', 'Due date (optional)'],
  ['Cargar más responsables', 'Load more assignees'],
  ['Contenido', 'Content'],
  ['Detalles', 'Details'],
  ['Nombre del cliente', 'Client name'],
  ['Prestamista hipotecario', 'Mortgage lender'],
  ['Mortgage · solo Admin o roles con Mortgage visible pueden previsualizar, registrar o aplicar estos campos. La opción documents.write no concede acceso hipotecario.', 'Mortgage · only Admin or roles with Mortgage visibility may preview, record, or apply these fields. documents.write does not grant mortgage access.'],
  ['Estado de escrow', 'Mortgage escrow status'],
  ['Hipoteca verificada el', 'Mortgage verified on'],
  ['Contenido del SMS', 'SMS content'],
  ['Nombre del documento', 'Document name'],
  ['Etiqueta del portal', 'Portal label'],
  ['Etiqueta del modelo', 'Model label'],
  ['Nombre del paquete', 'Packet name'],
  ['Buscar propuestas', 'Search proposals'],
  ['Aún no se consultó el estado del worker.', 'Worker status has not been checked yet.'],
  ['No hay estado de sincronización registrado para esta agencia.', 'No provider worker status is recorded for this agency.'],
  ['FUENTE CAMBIÓ', 'SOURCE CHANGED'],
  ['La fuente cambió durante la paginación. No se guardó la página ni avanzó el cursor cifrado. Revisa el origen antes de reiniciar desde una instantánea nueva.', 'The source changed during pagination. No page was committed and the encrypted cursor was not advanced. Review the source before restarting from a fresh snapshot.'],
  ['Generación de instantánea', 'Snapshot generation'],
  ['La fuente cambió durante la paginación. No se guardó la página ni avanzó el cursor cifrado.', 'The source changed during pagination. No page was committed and the encrypted cursor was not advanced.'],
  ['La solicitud de nueva instantánea está en cola y espera un worker autorizado. Esta demo no tiene proveedores conectados.', 'Fresh snapshot request is queued and waits for an authorized worker. No provider is connected in this demo.'],
  ['La solicitud anterior quedó obsoleta porque cambió el checkpoint.', 'The earlier restart request was superseded because its checkpoint changed.'],
  ['Reinicio aplicado al cursor; propuestas previas conservadas como historial obsoleto.', 'Restart applied to the cursor; earlier proposals remain stale history.'],
  ['Solicitar nueva instantánea', 'Request fresh snapshot'],
  ['instantánea obsoleta · solo historial', 'stale snapshot · history only'],
  ['instantánea', 'snapshot'],
  ['La propuesta se conserva en el historial, pero no puede previsualizarse ni convertirse porque se solicitó una instantánea de origen más reciente.', 'The proposal remains in history but cannot be previewed or converted because a newer source snapshot was requested.'],
  ['Última actualización del worker', 'Latest worker update'],
  ['Sin resumen', 'No summary'],
  ['Ver propuesta', 'View proposal'],
  ['Selecciona una propuesta para revisar su contenido y estado.', 'Select a proposal to review its content and status.'],
  ['Cancelar borrador', 'Cancel draft'],
  ['Pólizas y documentos de cobertura', 'Policies and coverage documents'],
  ['Póliza del claim', 'Claim policy'],
  ['sin póliza', 'no policy'],
  ['aprobado · pendiente de aplicar', 'approved · pending application'],
  ['rechazado · editable para corregir', 'rejected · editable to correct'],
  ['cancelado · editable para reenviar', 'cancelled · editable to resubmit'],
  ['aplicado · cliente y claim creados', 'applied · client and claim created'],
  ['El borrador ya está vinculado a una revisión activa.', 'The draft is already linked to an active review.'],
  ['en revisión humana', 'under human review'],
  ['pendiente de clasificación humana', 'pending human classification'],
  ['pendiente de clasificación', 'pending classification'],
  ['Estado de intake', 'Intake status'],
  ['registro(s) · DEMO local', 'record(s) · local DEMO'],
  ['El borrador está en revisión o ya fue aplicado y no se puede editar.', 'The draft is under review or already applied and cannot be edited.'],
  ['El borrador está en revisión o ya fue aplicado y no se puede eliminar.', 'The draft is under review or already applied and cannot be deleted.'],
  ['Abrir expediente', 'Open case file'],
  ['El expediente aplicado no está disponible en este navegador.', 'The applied claim is unavailable in this browser.'],
  ['Reenviar a revisión', 'Resubmit for review'],
  ['por clasificar o corregir', 'to classify or correct'],
  ['aprobados por aplicar', 'approved to apply'],
  ['Entradas pendientes', 'Pending intakes'],
  ['Estimados', 'Repair estimates'],
  ['Fotografías', 'Photographs'],
  ['Facturas', 'Invoices'],
  ['Adjuntos de email entrante · política local', 'Incoming email attachments · local policy'],
  ['Solo configuración demo. Gmail está desconectado; no se leen ni envían mensajes o archivos.', 'Demo configuration only. Gmail is disconnected; no messages or files are read or sent.'],
  ['Solo Admin · política local', 'Admin only · local policy'],
  ['Cargando política…', 'Loading policy…'],
  ['Habilitar procesamiento futuro (solo configuración)', 'Enable future processing (configuration only)'],
  ['Tipos permitidos', 'Allowed types'],
  ['Extensiones globales permitidas', 'Allowed global extensions'],
  ['Extensiones por categoría de documento', 'Extensions by document category'],
  ['Límite por archivo (MB)', 'Per-file limit (MB)'],
  ['Guardar política local', 'Save local policy'],
  ['Selecciona al menos un tipo permitido.', 'Select at least one allowed type.'],
  ['Selecciona al menos una extensión compatible.', 'Select at least one compatible extension.'],
  ['Simular metadatos de adjunto', 'Simulate attachment metadata'],
  ['Nombre ficticio (no es un archivo)', 'Synthetic name (not a file)'],
  ['Tipo sintético', 'Synthetic type'],
  ['ZIP (no permitido)', 'ZIP (not allowed)'],
  ['Evaluar sin archivo', 'Evaluate without a file'],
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
  ['Rechazado por la allowlist local; no se creó cuarentena.', 'Rejected by the local allowlist; no quarantine record was created.'],
  ['Metadatos aceptados por política; análisis pendiente. No se guardó un archivo.', 'Metadata accepted by policy; scanning is pending. No file was stored.'],
  ['Resultado limpio simulado; ningún antivirus se ejecutó.', 'Simulated clean result; no antivirus ran.'],
  ['Rechazo simulado; ningún antivirus se ejecutó.', 'Simulated rejection; no antivirus ran.'],
  ['Borrador de clasificación local pendiente de revisión humana.', 'Local classification draft pending human review.'],
  ['Clasificación aprobada localmente; pendiente de una elección manual de claim para registrar solo metadatos.', 'Classification approved locally; choose a claim manually to register metadata only.'],
  ['Vinculado a un borrador ficticio del inbox; no crea una relación real.', 'Linked to a fictional inbox draft; this does not create a real relationship.'],
  ['Ficha metadata-only registrada en un claim OCS; el archivo no fue recibido ni está disponible.', 'Metadata-only record registered on an OCS claim; no file was received or is available.'],
  ['Clasificación rechazada localmente; no se creó asociación.', 'Classification rejected locally; no association was created.'],
  ['Cuarentena de adjuntos · simulación local', 'Attachment quarantine · local simulation'],
  ['Solo metadatos ficticios. No selecciones ni subas archivos: no se guardan bytes y no se ejecuta ClamAV ni otro antivirus. Los resultados de análisis son simulados. Tras revisión humana puedes elegir manualmente un claim autorizado para registrar una ficha OCS metadata-only, interna y sin archivo disponible.', 'Synthetic metadata only. Do not select or upload files: no bytes are stored and neither ClamAV nor another antivirus runs. Scan results are simulated. After human review, you may manually choose an authorized claim to register an internal OCS metadata-only record with no file available.'],
  ['Categoría ficticia', 'Synthetic category'],
  ['MIME sintético', 'Synthetic MIME type'],
  ['Tamaño sintético', 'Synthetic size'],
  ['Esta interacción no recibe emails ni archivos.', 'This interaction does not receive emails or files.'],
  ['Cambió la agencia o el rol; actualiza para cargar el contexto vigente.', 'The agency or role changed; refresh to load the current context.'],
  ['Cambió el rol, permiso o agencia; se descartó la respuesta anterior.', 'The role, permission, or agency changed; the previous response was discarded.'],
  ['La API devolvió una página de cuarentena inválida.', 'The API returned an invalid quarantine page.'],
  ['Cambió el rol, permiso o agencia; se descartaron los datos que ya no están autorizados.', 'The role, permission, or agency changed; data that is no longer authorized was discarded.'],
  ['La lista se actualizó, pero no se pudieron reconciliar todas las anotaciones de Inbox. Actualiza de nuevo antes de usar esos vínculos.', 'The list refreshed, but not all Inbox annotations could be reconciled. Refresh again before using those links.'],
  ['El acceso a cuarentena cambió; se borró la lista que ya no está autorizada.', 'Quarantine access changed; the list that is no longer authorized was cleared.'],
  ['El registro ya no está en la página visible; actualiza la lista.', 'The record is no longer on the visible page; refresh the list.'],
  ['El rol, permiso o agencia cambió; actualiza la vista.', 'The role, permission, or agency changed; refresh the view.'],
  ['OCS no confirmó la transición metadata-only esperada.', 'OCS did not confirm the expected metadata-only transition.'],
  ['El rol, permiso o agencia cambió; se limpiaron los claims.', 'The role, permission, or agency changed; claim options were cleared.'],
  ['Cambió el rol, permiso o agencia; se descartaron los claims.', 'The role, permission, or agency changed; claim options were discarded.'],
  ['La API devolvió una página de claims inválida.', 'The API returned an invalid claims page.'],
  ['Sin archivo recibido · solo metadatos', 'No file received · metadata only'],
  ['Vista de metadatos · sin descarga aquí', 'Metadata view · no download here'],
  ['Indicador: sin archivo recibido; solo metadatos; no hay descarga disponible', 'Indicator: no file received; metadata only; no download is available'],
  ['Indicador: vista de metadatos; esta biblioteca no ofrece descarga', 'Indicator: metadata view; this library does not offer downloads'],
  ['Cambió la agencia, el rol o la sesión; se descartaron los documentos anteriores.', 'The agency, role, or session changed; the previous documents were discarded.'],
  ['Cambió la agencia, el rol o la sesión; se descartaron los clientes anteriores.', 'The agency, role, or session changed; the previous clients were discarded.'],
  ['Cambió la agencia, el rol o la sesión; se descartaron las tareas anteriores.', 'The agency, role, or session changed; the previous tasks were discarded.'],
  ['El rol, permiso o agencia cambió; actualiza la vista antes de registrar.', 'The role, permission, or agency changed; refresh the view before registering.'],
  ['La entrada ya no está disponible en la agencia actual.', 'The entry is no longer available in the current agency.'],
  ['Cambió el rol, permiso o agencia; la respuesta tardía se descartó. El reintento queda fijado al contexto que inició la operación.', 'The role, permission, or agency changed; the late response was discarded. Retry remains bound to the context that started the operation.'],
  ['Cambió el contexto durante el registro; la respuesta tardía no se aplicó. Vuelve a la agencia que inició el intento para comprobarlo o reintentar.', 'The context changed during registration; the late response was not applied. Return to the agency that started the attempt to check or retry it.'],
  ['El borrador del inbox no pertenece a la agencia activa.', 'The Inbox draft does not belong to the active agency.'],
  ['La asociación pertenece a otra agencia; actualiza el contexto antes de retirarla.', 'The association belongs to another agency; refresh the context before removing it.'],
  ['El acceso a cuarentena cambió; se limpiaron los claims no autorizados.', 'Quarantine access changed; unauthorized claim options were cleared.'],
  ['La cuarentena está oculta porque el rol o permiso actual no permite consultarla.', 'Quarantine is hidden because the current role or permission does not allow access.'],
  ['Cambió la agencia o el rol; actualiza los registros para continuar.', 'The agency or role changed; refresh the records to continue.'],
  ['No hay registros de cuarentena sintéticos.', 'There are no synthetic quarantine records.'],
  ['Categoría desconocida', 'Unknown category'],
  ['Crear borrador de clasificación', 'Create classification draft'],
  ['Aprobar clasificación demo', 'Approve demo classification'],
  ['Rechazar clasificación demo', 'Reject demo classification'],
  ['Desvincular anotación local', 'Remove local annotation link'],
  ['Reintento seguro: el claim y la clave idempotente quedan fijados hasta recibir confirmación.', 'Safe retry: the claim and idempotency key stay fixed until confirmation is received.'],
  ['La elección es manual. El registro OCS será metadata-only e interno, sin bytes; nunca se publica al Portal.', 'Selection is manual. The OCS record is internal metadata only, contains no bytes, and is never published to the Portal.'],
  ['El inbox no contiene borradores sintéticos disponibles.', 'The Inbox has no synthetic drafts available.'],
  ['intake en revisión humana', 'intake under human review'],
  ['intake pendiente de clasificación', 'intake pending classification'],
  ['Cargar más registros', 'Load more records'],
  ['Evaluando con la política guardada por el servidor…', 'Evaluating with the policy saved by the server…'],
  ['El rol, permiso o agencia cambió; actualiza la vista antes de simular una entrada.', 'The role, permission, or agency changed; refresh the view before simulating an entry.'],
  ['El contexto actual no está autorizado; no se evaluaron ni crearon metadatos.', 'The current context is not authorized; metadata was neither evaluated nor created.'],
  ['Cambió el rol, permiso o agencia durante la evaluación; se descartó el resultado y no se creó la entrada.', 'The role, permission, or agency changed during evaluation; the result was discarded and no entry was created.'],
  ['Cambió el contexto durante la evaluación; no se creó ninguna entrada.', 'The context changed during evaluation; no entry was created.'],
  ['La entrada se completó en la agencia que inició la operación; el contexto actual cambió y su respuesta se descartó.', 'The entry completed in the agency that started the operation; the current context changed and its response was discarded.'],
  ['La operación terminó bajo el contexto que la inició. Su respuesta se ocultó porque cambió la agencia, rol o permiso; vuelve al contexto original y actualiza para confirmar.', 'The operation completed under the context that started it. Its response was hidden because the agency, role, or permission changed; return to the original context and refresh to confirm.'],
  ['No está disponible la evaluación server-authoritative de metadatos.', 'Server-authoritative metadata evaluation is unavailable.'],
  ['OCS no confirmó una entrada ficticia metadata-only.', 'OCS did not confirm a synthetic metadata-only entry.'],
  ['Entrada creada en el API local; no se recibió ni guardó archivo y no se inició un análisis.', 'Entry created in the local API; no file was received or stored and no scan was started.'],
  ['Metadatos en cuarentena simulada; no se guardó un archivo ni se inició un análisis.', 'Metadata is in simulated quarantine; no file was stored and no scan was started.'],
  ['No se cargó la página siguiente de claims.', 'The next claims page did not load.'],
  ['El registro de documentos no está disponible.', 'The document record is unavailable.'],
  ['El expediente de documentos no está disponible.', 'The claim document workspace is unavailable.'],
  ['Eventos de documentos, templates y firmas creados en esta sesión local del demo.', 'Document, template, and signature events created in this local demo session.'],
  ['Buscar documentos locales', 'Search local documents'],
  ['Buscar actividad documental', 'Search document activity'],
  ['Plantilla:', 'Template:'],
  ['Templates', 'Plantillas'],
  ['Evento documental demo', 'Demo document event'],
  ['No hay actividad documental que coincida con estos filtros.', 'No document activity matches these filters.'],
  ['Todavía no hay eventos documentales en esta sesión de demo.', 'There are no document events in this demo session yet.'],
  ['La sesión dejó de autorizar este expediente; los datos documentales se ocultaron mientras se verifica el acceso.', 'The session no longer authorizes this case file; document data was hidden while access is verified.'],
  ['El acceso documental no está disponible. Verifica los permisos para volver a cargar este panel.', 'Document access is unavailable. Verify permissions to reload this panel.'],
  ['Volver a verificar permisos', 'Verify permissions again'],
  ['Verificando permisos…', 'Verifying permissions…'],
  ['La agencia activa cambió mientras se cargaba el espacio staff.', 'The active agency changed while the staff workspace was loading.'],
  ['Borradores locales cargados desde los fixtures de inbox. Ningún email se consultó.', 'Local drafts were loaded from Inbox fixtures. No email was read.'],
  [' La ficha metadata-only del expediente OCS se conservará.', ' The OCS claim metadata-only record will be kept.'],
  [' No se borrarán archivos porque no hay bytes.', ' No files will be deleted because there are no bytes.'],
  ['Estado guardado por el API local. Ningún archivo o servicio externo fue usado.', 'State saved by the local API. No file or external service was used.'],
  ['Estado local de demostración actualizado. Ningún archivo o servicio externo fue usado.', 'Local demo state updated. No file or external service was used.'],
  ['Portal de cliente · demo', 'Customer portal · demo'],
  ['Aviso de bienvenida', 'Welcome notice'],
  ['Actualizar portal', 'Refresh portal'],
  ['Actualizando portal…', 'Refreshing portal…'],
  ['Comprobando avisos aprobados…', 'Checking approved notices…'],
  ['Reintentar avisos', 'Retry notices'],
  ['No hay avisos de bienvenida publicados para este claim.', 'No welcome notices are published for this claim.'],
  ['La agencia no muestra avisos de progreso para este claim.', 'The agency is not showing progress notices for this claim.'],
  ['La agencia no habilitó categorías de solicitud para este portal.', 'The agency has not enabled any request categories in this portal.'],
  ['DISPONIBLE EN PORTAL · DEMO', 'AVAILABLE IN PORTAL · DEMO'],
  ['VER CLAIMS', 'VIEW CLAIMS'],
  ['Visible aquí después de aprobación humana. No se envió email o SMS y ningún servicio externo fue contactado.', 'Shown here after human approval. No email or SMS was sent and no external service was contacted.'],
  ['Esta agencia aún no ha configurado el texto español; se muestra la versión inglesa.', 'This agency has not configured Spanish text yet; the English version is shown.'],
  ['PORTAL DE CLIENTE · DEMO', 'CUSTOMER PORTAL · DEMO'],
  ['Consulta tu claim', 'Find your claim'],
  ['Usa una de las combinaciones sintéticas para validar el acceso al portal de demostración.', 'Use one of the synthetic combinations to validate access to the demo portal.'],
  ['Método de acceso demo', 'Demo sign-in method'],
  ['Número de claim + código postal', 'Claim number + ZIP code'],
  ['Email o teléfono + código postal + apellido', 'Email or phone + ZIP code + last name'],
  ['← Cambiar método', '← Change method'],
  ['Cancelar verificación y empezar de nuevo · demo local', 'Cancel verification and start over · local demo'],
  ['Número de claim', 'Claim number'],
  ['Código postal', 'ZIP code'],
  ['Apellido', 'Last name'],
  ['Validar datos · demo local', 'Validate details · local demo'],
  ['Solicitar código · demo local', 'Request code · local demo'],
  ['Verificar código · demo local', 'Verify code · local demo'],
  ['Credenciales sintéticas · demo', 'Synthetic credentials · demo'],
  ['Código de un solo uso · demo local', 'One-time code · local demo'],
  ['Código sintético ·', 'Synthetic code ·'],
  ['Acceso local de demostración con credenciales sintéticas. Valida primero los datos; después podrás elegir un canal verificado. No se envían datos a servicios externos.', 'Local demo access with synthetic credentials. Validate your details first; then choose a verified channel. No data is sent to external services.'],
  ['Paso 2 de 2. Canal elegido: ', 'Step 2 of 2. Chosen channel: '],
  [' · simulación local. El código vence en cinco minutos y no se envía.', ' · local simulation. The code expires in five minutes and is not sent.'],
  ['Elige el canal de entrega · demo', 'Choose delivery channel · demo'],
  ['Elige un canal verificado · demo', 'Choose a verified channel · demo'],
  ['No hay un canal verificado disponible · demo', 'No verified channel is available · demo'],
  ['Elige solo un contacto demo verificado. No se envía nada ni se contacta a un proveedor.', 'Choose only a verified demo contact. Nothing is sent and no provider is contacted.'],
  ['Canales devueltos tras validar el primer factor. La selección se comprueba de nuevo; no se envía nada.', 'Channels returned after validating the first factor. Your choice is checked again; nothing is sent.'],
  ['Primer factor validado. Elige un canal verificado para el segundo paso.', 'First factor verified. Choose a verified channel for the second step.'],
  ['Solo se actualizarán el tipo y la fecha de pérdida seleccionados. La fuente debe seguir limpia y el claim abierto; se comprobará su versión actual antes de guardar.', 'Only the selected loss type and date will be updated. The source must remain clean and the claim open; its current version will be checked before saving.'],
  [' Confirmo que revisé estos valores y quiero actualizarlos en este claim.', ' I confirm I reviewed these values and want to update this claim.'],
  ['Confirmar aplicación', 'Confirm application'],
  ['Registrar los campos seleccionados como aprobados? La aprobación no actualiza el claim.', 'Record the selected fields as approved? Approval does not update the claim.'],
  ['Campos aprobados; requieren una acción separada para actualizar el claim.', 'Approved fields require a separate action to update the claim.'],
  ['Aplicar los campos seleccionados al claim abierto? Esta acción actualizará el expediente y quedará auditada.', 'Apply the selected fields to the open claim? This updates the record and is audited.'],
  ['El claim está cerrado y no puede recibir estos campos.', 'The claim is closed and cannot receive these fields.'],
  ['Los campos aprobados se aplicaron al claim y quedaron registrados en auditoría.', 'The approved fields were applied to the claim and recorded in the audit log.'],
  ['La aplicación de extracción no pasó la validación del cliente.', 'The extraction application did not pass client validation.'],
  ['Inventario agregado de auditoría', 'Aggregate audit inventory'],
  ['Auditoría · volumen agregado', 'Audit · aggregate volume'],
  ['Vista de observabilidad por agencia. Solo presenta cantidades por antigüedad y resultado; no incluye eventos, personas, objetos, identificadores ni contenido. No configura retención ni habilita borrado.', 'Agency-level observability view. It shows counts by age and outcome only; it contains no events, people, objects, identifiers, or content. It does not configure retention or enable deletion.'],
  ['Consultando resumen de auditoría…', 'Loading audit summary…'],
  ['Actualizar resumen de auditoría', 'Refresh audit summary'],
  ['No se pudo actualizar el resumen de auditoría.', 'Could not refresh the audit summary.'],
  ['La API devolvió un resumen de auditoría no válido.', 'The API returned an invalid audit summary.'],
  ['Consultando el resumen agregado de auditoría…', 'Checking the aggregate audit summary…'],
  ['Antigüedad', 'Age'],
  ['Resultado', 'Outcome'],
  ['Últimas 24 horas', 'Last 24 hours'],
  ['1–30 días', '1–30 days'],
  ['31–90 días', '31–90 days'],
  ['Más de 90 días', 'Over 90 days'],
  ['Correctos', 'Successful'],
  ['Denegados', 'Denied'],
  ['Fallidos', 'Failed'],
  ['API local con alcance de agencia', 'Agency-scoped local API'],
  ['datos sintéticos de demo', 'synthetic demo data'],
  ['Solo Admin puede consultar y editar borradores de retención en esta demo.', 'Only Admin can view and edit retention drafts in this demo.'],
  ['Cargando configuración de retención…', 'Loading retention settings…'],
  ['Reintentar carga', 'Retry loading'],
  ['Borradores del calendario de retención', 'Retention schedule drafts'],
  ['Legal holds de clase completa', 'Full-class legal holds'],
  ['Legal holds · cobertura de clase completa', 'Legal holds · full-class coverage'],
  ['Marcador conservador: cada hold cubre todos los registros de esa clase dentro de esta agencia. Registrar o liberar un marcador no valida autoridad legal.', 'Conservative marker: each hold covers every record of that class within this agency. Recording or releasing a marker does not validate legal authority.'],
  ['Los cambios quedan en la base local de demo.', 'Changes are stored in the local demo database.'],
  ['Los datos se guardan solo en este navegador.', 'Data is saved only in this browser.'],
  ['No se elimina ningún dato.', 'No data is deleted.'],
  ['Datos ficticios actualizados desde este navegador.', 'Synthetic data refreshed from this browser.'],
  ['Hold de clase completa registrado en la base local de demo.', 'Full-class hold recorded in the local demo database.'],
  ['Hold sintético guardado solo en este navegador.', 'Synthetic hold saved only in this browser.'],
  ['Ya existe un hold activo con esa clase y referencia.', 'An active hold already exists for that class and reference.'],
  ['No se pudo guardar el hold demo local en este navegador.', 'Could not save the local demo hold in this browser.'],
  ['Hold liberado con control de versión; no se borró ningún dato.', 'Hold released with version control; no data was deleted.'],
  ['Hold sintético liberado en este navegador; no se borró ningún dato.', 'Synthetic hold released in this browser; no data was deleted.'],
  ['El hold cambió; actualiza e inténtalo de nuevo.', 'The hold changed; refresh and try again.'],
  ['La aprobación requiere un segundo Admin y un borrador completo.', 'Approval requires a second Admin and a complete draft.'],
  ['Aprobación independiente registrada para esta versión; borrado sigue deshabilitado.', 'Independent approval recorded for this version; deletion remains disabled.'],
  ['Aprobación ficticia inmutable guardada en este navegador; borrado sigue deshabilitado.', 'Immutable synthetic approval saved in this browser; deletion remains disabled.'],
  ['El borrador cambió; actualiza e inténtalo de nuevo.', 'The draft changed; refresh and try again.'],
  ['Clase de datos', 'Data class'],
  ['Las clases administradas a nivel de plataforma no se pueden registrar desde una agencia.', 'Platform-managed classes cannot be held by an agency.'],
  ['Referencia ficticia o identificador del asunto', 'Synthetic reference or matter identifier'],
  ['Ej. DEMO-HOLD-001', 'e.g. DEMO-HOLD-001'],
  ['Registrar hold', 'Record hold'],
  ['No hay holds registrados para esta agencia.', 'No holds are recorded for this agency.'],
  ['Alcance: clase completa', 'Scope: full class'],
  ['Referencia:', 'Reference:'],
  ['Estado:', 'Status:'],
  ['Versión', 'Version'],
  ['Ver historial', 'View history'],
  ['Liberar hold', 'Release hold'],
  ['fecha demo', 'demo date'],
  ['Sin eventos', 'No events'],
  ['Propuesta de retención · modo demo. La vista previa de API consulta holds activos de clase completa y muestra el conteo cubierto; no activa políticas ni ejecuta borrados. En el modo de navegador los holds son sintéticos y no evalúan registros. Nada se envía a servicios externos.', 'Retention proposal · demo mode. The API preview checks active full-class holds and shows the covered count; it does not activate policies or run deletions. In browser mode, holds are synthetic and do not evaluate records. Nothing is sent to external services.'],
  ['La aprobación independiente queda ligada a la versión exacta del borrador; no activa una política ni autoriza o ejecuta borrados.', 'Independent approval is tied to the exact draft version; it does not activate a policy or authorize or run deletions.'],
  ['Volver a Admin solicitante', 'Switch back to requesting Admin'],
  ['Cambiar a Admin revisor demo', 'Switch to demo reviewing Admin'],
  ['Cargando borradores…', 'Loading drafts…'],
  ['Configuración tenant-scoped · API local.', 'Tenant-scoped settings · local API.'],
  ['Configuración ficticia guardada en este navegador.', 'Synthetic settings saved in this browser.'],
  ['Borradores, holds y aprobación cargados desde la base local de la agencia.', 'Drafts, holds, and approval loaded from the local agency database.'],
  ['Actualizar borradores y holds', 'Refresh drafts and holds'],
  ['Sin configurar · sin plazo por defecto', 'Not configured · no default period'],
  ['Control global de plataforma · no editable por agencia', 'Platform-wide control · not editable by agency'],
  ['Retener durante · días', 'Retain for · days'],
  ['Sin definir', 'Not set'],
  ['Base legal / referencia aprobada', 'Legal basis / approved reference'],
  ['Pendiente de revisión', 'Pending review'],
  ['Aprobación anterior · la versión actual requiere nueva revisión.', 'Previous approval · the current version requires a new review.'],
  ['Aprobada por segundo Admin', 'Approved by second Admin'],
  ['registro inmutable', 'immutable record'],
  ['instantánea demo local', 'local demo snapshot'],
  ['Pendiente de aprobación independiente · requiere un Admin distinto del creador y editor.', 'Pending independent approval · requires an Admin different from the creator and editor.'],
  ['Aprobar versión como segundo Admin', 'Approve version as second Admin'],
  ['Completa plazo y base legal y cambia a un Admin revisor distinto del último editor.', 'Complete the period and legal basis, then switch to a reviewing Admin different from the last editor.'],
  ['Guardando…', 'Saving…'],
  ['Guardar borrador', 'Save draft'],
  ['Vista previa agregada', 'Aggregate preview'],
  ['Crear borrador', 'Create draft'],
  ['La vista previa no está disponible; no se aplicará borrado.', 'Preview is unavailable; no deletion will be applied.'],
  ['Conteo no disponible; no se aplicará borrado.', 'Count unavailable; no deletion will be applied.'],
  ['Se administra a nivel plataforma porque la fuente no pertenece a una sola agencia.', 'Managed at platform level because the source does not belong to a single agency.'],
  ['No hay un estado final seguro para estimar candidatos; no se ofrece preview ni borrado.', 'There is no safe terminal state for estimating candidates; preview and deletion are unavailable.'],
  ['La expiración sigue un TTL operativo separado; esta política de agencia no controla ni cambia ese plazo.', 'Expiration follows a separate operational TTL; this agency policy does not control or change that period.'],
  ['Vista previa no disponible · configura plazo y base legal.', 'Preview unavailable · configure a period and legal basis.'],
  ['Vista previa no disponible.', 'Preview unavailable.'],
  ['Vista previa de demo ·', 'Demo preview ·'],
  ['registros ficticios por antigüedad · legal hold no evaluado · sin borrado.', 'synthetic aged records · legal hold not evaluated · no deletion.'],
  ['registros por antigüedad · legal hold no evaluado · sin borrado.', 'aged records · legal hold not evaluated · no deletion.'],
  ['registros por antigüedad · holds evaluados, ninguno activo · sin borrado.', 'aged records · holds evaluated, none active · no deletion.'],
  ['hold(s) de clase completa', 'full-class hold(s)'],
  ['protegidos · sin borrado.', 'protected · no deletion.'],
  ['Alcance: clase completa · Referencia:', 'Scope: full class · Reference:'],
  [' · Estado:', ' · Status:'],
  ['Instantánea de idempotencia', 'Idempotency Snapshot'],
  ['Exportación de Claim', 'Claim Export'],
  ['Trabajo de exportación de claim', 'Claim Export Job'],
  ['Trabajo de extracción de póliza', 'Policy Extraction Job'],
  ['Borrador de extracción de póliza', 'Policy Extraction Draft'],
  ['Borrador de extracción de documento de claim', 'Claim Document Extraction Draft'],
  ['Metadatos de documento', 'Document Metadata'],
  ['Blob de documento', 'Document Blob'],
  ['Procedencia de plantilla de documento', 'Document Template Provenance'],
  ['Preparación de importación', 'Import Staging'],
  ['Mapa de origen de importación', 'Import Source Map'],
  ['Las sugerencias son locales y requieren revisión antes de guardar.', 'Suggestions are local and require review before saving.'],
  ['No se encontraron sugerencias unívocas. Revisa las columnas manualmente.', 'No unambiguous suggestions were found. Review the columns manually.'],
  ['sugerencias aplicadas. Revisa cada campo y luego guarda el mapeo.', 'suggestions applied. Review every field, then save the mapping.'],
  ['Registro de aprobación', 'Approval Record'],
  ['Solicitud del portal', 'Portal Request'],
  ['Nota del claim', 'Claim Note'],
  ['Anotación financiera', 'Finance Annotation'],
  ['Ejecución de vista previa de automatización', 'Automation Preview Run'],
  ['Reprocesamiento de campos personalizados', 'Custom Field Backfill'],
  ['Evento de calendario', 'Calendar Event'],
  ['Ticket de soporte', 'Support Ticket'],
  ['Solicitud de mitigación', 'Mitigation Request'],
  ['Registro de cliente', 'Client Record'],
  ['Registro de titular de póliza', 'Policyholder Record'],
  ['Registro de propiedad', 'Property Record'],
  ['Registro de póliza', 'Policy Record'],
  ['Registro de claim', 'Claim Record'],
  ['Registro de tarea', 'Task Record'],
  ['Registro de lista de tareas', 'Task Checklist Record'],
  ['Registro hipotecario', 'Mortgage Record'],
  ['Vínculo de identidad del portal', 'Portal Identity Binding'],
  ['Vínculo de identidad de mitigación', 'Mitigation Identity Binding'],
  ['Registro de uso compartido de mitigación', 'Mitigation Share Record'],
  ['Principal de autenticación', 'Auth Principal'],
  ['Vínculo de identidad de autenticación', 'Auth Identity Binding'],
  ['Registro de agencia', 'Agency Record'],
  ['Sesión de autenticación', 'Auth Session'],
  ['Identidad de worker', 'Worker Identity'],
  ['Operador de plataforma', 'Platform Operator'],
  ['Evento de operador de plataforma', 'Platform Operator Event'],
  ['Concesión de acceso de soporte', 'Support Access Grant'],
  ['Evento de concesión de acceso de soporte', 'Support Access Grant Event'],
  ['Idempotencia de concesión de acceso de soporte', 'Support Access Grant Idempotency'],
  ['Sesión de personal', 'Staff Session'],
  ['Sesión del portal', 'Portal Session'],
  ['Desafío de verificación adicional', 'Stepup Challenge'],
  ['Bandeja de entrega del portal', 'Portal Delivery Outbox'],
  ['Trabajo de verificación de credenciales del proveedor del portal', 'Portal Provider Credential Verification Job'],
  ['Desafío de verificación de contacto del cliente', 'Client Contact Verification Challenge'],
  ['Registro de claves criptográficas', 'Cryptographic Key Registry'],
  ['Transacción de inicio de sesión OIDC', 'OIDC Login Transaction'],
  ['Ventana de límite de solicitudes', 'Rate Limit Window'],
  ['Registro de licencia de ajustador', 'Adjuster License Record'],
  ['Configuración de agencia', 'Agency Configuration'],
  ['Registro de uso de IA', 'AI Usage Ledger'],
  ['Membresía de agencia', 'Agency Membership'],
  ['Registro de relación de claim', 'Claim Relationship Record'],
  ['Flujo de trabajo del claim', 'Claim Workflow'],
  ['Coincidencia de comunicación', 'Communication Match'],
  ['Evento de bandeja de integración', 'Integration Inbox Event'],
  ['Borrador de bandeja de integración', 'Integration Inbox Draft'],
  ['Espejo de origen financiero', 'Finance Source Mirror'],
  ['Registro de socio de mitigación', 'Mitigation Partner Record'],
  ['Borrador de política de retención', 'Retention Policy Draft'],
  ['Cuarentena de adjunto de email', 'Email Attachment Quarantine'],
  ['Actualiza registros existentes o crea nuevos solo con campos aprobados suficientes. La operación es local, transaccional y con control de versión.', 'Update existing records or create new ones only when enough approved fields are available. This operation is local, transactional, and version controlled.'],
  ['una póliza', 'a policy'],
  ['Póliza destino', 'Target policy'],
  ['Selecciona si crearás póliza, hipoteca o claim', 'Select if you are creating a policy, mortgage, or claim'],
  ['Póliza activa requerida', 'Active policy required'],
  ['Selecciona una póliza activa', 'Select an active policy'],
  ['Cerrar selección', 'Close selection'],
  ['No se pudo confirmar la política de clasificación. Las notas permanecen ocultas.', 'The classification policy could not be confirmed. Notes remain hidden.'],
  ['Título o contenido', 'Title or content'],
  ['Inbox de integraciones', 'Integration Inbox'],
  ['Solo metadatos sintéticos. Conexiones desconectadas; nada se envía a servicios reales. Google Sheets permanece en solo lectura.', 'Synthetic metadata only. Connections stay disconnected; nothing is sent to real services. Google Sheets remains read-only.'],
  ['Actualizar', 'Refresh'], ['Volver a verificar permisos', 'Verify permissions again'],
  ['El servidor negó el acceso. Los eventos, claims y borradores almacenados en esta vista se borraron; verifica permisos y vuelve a intentar.', 'The server denied access. Events, claims, and drafts stored in this view were cleared; verify permissions and try again.'],
  ['Este inbox y la propuesta de conexiones están disponibles solo para Admin. No se consultaron eventos.', 'This inbox and connection proposal are available to Admin only. No events were queried.'],
  ['Cargando conexiones y eventos sintéticos…', 'Loading synthetic connections and events…'],
  ['Reintentar', 'Retry'], ['conexiones', 'connections'], ['eventos', 'events'], ['borradores', 'drafts'],
  ['Conexiones de demostración', 'Demo connections'], ['Proveedor', 'Provider'],
  ['Guardando propuesta…', 'Saving proposal…'], ['Proponer conexión desconectada', 'Propose disconnected connection'],
  ['Crear solo registra metadata local en estado desconectado. No habilita acceso ni guarda credenciales.', 'Creating a connection records local metadata only and leaves it disconnected. It does not enable access or store credentials.'],
  ['Aún no hay propuestas de conexión para esta agencia.', 'There are no connection proposals for this agency yet.'],
  ['solo lectura', 'read only'], ['entrada para revisión', 'review intake'], ['Demo sintética', 'Synthetic demo'],
  ['Creando fixture…', 'Creating fixture…'], ['Añadir evento sintético', 'Add synthetic event'],
  ['Clasificando…', 'Classifying…'], ['Simular email sin coincidencia', 'Simulate unmatched email'],
  ['Simular email sintético sin cliente coincidente y crear borrador de clasificación', 'Simulate a synthetic email with no matching client and create a classification draft'],
  ['Estado', 'Status'], ['Todos', 'All'], ['Buscar por tipo o referencia técnica', 'Search by type or technical reference'],
  ['Todos los estados', 'All statuses'], ['Recibido', 'Received'], ['Revisión pendiente', 'Inbox review pending'], ['Borrador creado', 'Draft created'], ['Ignorado', 'Ignored'],
  ['Email recibido', 'Email received'], ['Instantánea de Sheets disponible', 'Sheets snapshot available'], ['Registro de llamada', 'Call record'], ['Mensaje de Vonage recibido', 'Vonage message received'], ['Mensaje de WhatsApp recibido', 'WhatsApp message received'],
  ['Estado desconocido', 'Unknown status'], ['Proveedor desconocido', 'Unknown provider'], ['Evento sintético', 'Synthetic event'],
  ['Ej. gmail.message.received', 'e.g. gmail.message.received'],
  ['Sin coincidencias', 'No matches'], ['Inbox vacío', 'Inbox is empty'],
  ['Prueba otro término o cambia los filtros.', 'Try another term or change the filters.'],
  ['No hay eventos para este filtro. Puedes crear un fixture sintético desde una conexión desconectada.', 'There are no events for this filter. You can create a synthetic fixture from a disconnected connection.'],
  ['Cargando…', 'Loading…'], ['Cargar más eventos', 'Load more events'],
  ['No hay borradores de clasificación pendientes.', 'There are no pending classification drafts.'],
  ['No se pudo cargar este panel. Los demás paneles disponibles siguen utilizables; vuelve a intentar la carga.', 'Could not load this panel. Other available panels remain usable; try loading again.'],
  ['El servidor negó el acceso; se borraron los datos de esta vista.', 'The server denied access; data in this view was cleared.'],
  ['El servidor negó el acceso a los claims; se borró el inbox almacenado en esta vista.', 'The server denied access to claims; the inbox data stored in this view was cleared.'],
  ['No se pudieron cargar conexiones, eventos ni borradores.', 'Could not load connections, events, or drafts.'],
  ['Pendiente de clasificación', 'Pending classification'], ['Enviado a revisión', 'Sent for review'], ['Aplicado', 'Applied'], ['Rechazado', 'Rejected'],
  ['Borrador sin datos de cliente', 'Draft without client data'], ['Abrir email sintético', 'Open synthetic email'],
  ['Rechazar borrador vacío', 'Reject empty draft'], ['Cerrando…', 'Closing…'], ['Cargar más borradores', 'Load more drafts'],
  ['Sintético · sin contenido ni adjuntos', 'Synthetic · no content or attachments'],
  ['Simular intake de adjunto', 'Simulate attachment intake'], ['Evaluar metadatos del adjunto ficticio', 'Evaluate metadata for the synthetic attachment'],
  ['Evaluando policy…', 'Evaluating policy…'], ['Buscar claims por cliente, número o referencia', 'Search claims by client, number, or reference'],
  ['Buscando…', 'Searching…'], ['Buscar claims', 'Search claims'],
  ['Claims candidatos para revisión (opcional)', 'Candidate claims for review (optional)'],
  ['Guardando…', 'Saving…'], ['Enviar a revisión humana', 'Submit for human review'],
  ['No se cargó la lista inicial de claims. Puedes buscarlos por término o actualizar el inbox.', 'The initial claim list did not load. You can search for claims or refresh the inbox.'],
  ['La búsqueda no encontró coincidencias. Cambia el término o elige entre los claims iniciales.', 'The search found no matches. Change the term or choose from the initial claims.'],
  ['Más resultados', 'More results'], ['Claim para asociación', 'Claim to associate'], ['Elige un claim candidato', 'Choose a candidate claim'],
  ['Procesando…', 'Processing…'], ['Asociar claim', 'Associate claim'], ['Crear borrador pendiente', 'Create pending draft'], ['Ignorar evento', 'Ignore event'],
  ['Candidato previamente seleccionado', 'Previously selected candidate'], ['Candidato seleccionado', 'Selected candidate'], ['Cliente demo', 'Demo client'],
  ['Asociación local guardada', 'Local association saved'], ['Borrador de clasificación pendiente', 'Classification draft pending'],
  ['Evento cerrado por revisión humana', 'Event closed by human review'],
  ['Este email ya tiene un borrador local de cliente + claim; no se prepara otra ruta de clasificación en paralelo.', 'This email already has a local client + claim draft; another parallel classification path will not be prepared.'],
  ['Propuesta local preparada; requiere claim y envío a revisión en Aprobaciones.', 'Local proposal prepared; it requires a claim and submission for review in Approvals.'],
  ['Preparar propuesta de clasificación', 'Prepare classification proposal'],
  ['Propuesta enviada a revisión humana.', 'Proposal submitted for human review.'], ['La asociación local fue aplicada.', 'The local association was applied.'],
  ['La clasificación fue rechazada; el registro se conserva.', 'The classification was rejected; the record is retained.'],
  ['Evento sintético agregado al inbox. No contiene mensaje ni adjunto.', 'Synthetic event added to the inbox. It contains no message or attachment.'],
  ['No queda un email sintético sin asociación disponible. Restablece la demo para repetir el flujo.', 'No unmatched synthetic email remains. Reset the demo to repeat this flow.'],
  ['La fixture no está en un estado de clasificación reanudable.', 'The fixture is not in a resumable classification state.'],
  ['Email sintético sin coincidencia: se creó un borrador vacío pendiente de clasificación. No se guardó contenido ni se contactó un servicio externo.', 'Unmatched synthetic email: an empty draft was created for classification. No content was stored and no external service was contacted.'],
  ['Selecciona como máximo 20 claims candidatos.', 'Select no more than 20 candidate claims.'],
  ['Evento enviado a revisión humana; no se asoció automáticamente.', 'Event submitted for human review; it was not associated automatically.'],
  ['Asociación guardada para este tenant.', 'Association saved for this tenant.'],
  ['Borrador vacío creado como pendiente de clasificación.', 'Empty draft created and marked for classification.'],
  ['Evento marcado como ignorado.', 'Event marked as ignored.'],
  ['Borrador vacío rechazado y registrado localmente. El evento y su historial se conservan.', 'Empty draft rejected and recorded locally. The event and its history are retained.'],
  ['No se pudo preparar la propuesta. Revisa permisos y la cola de Aprobaciones.', 'Could not prepare the proposal. Check permissions and the Approvals queue.'],
  ['Propuesta preparada en la cola local. Selecciona el claim y envíala a revisión humana desde Aprobaciones; no se asoció ni envió automáticamente.', 'Proposal prepared in the local queue. Select the claim and submit it for human review from Approvals; it was not associated or sent automatically.'],
  ['Guarda una política de adjuntos antes de simular el intake.', 'Save an attachment policy before simulating intake.'],
  ['La evaluación de policy devolvió un resultado no verificable.', 'The policy evaluation returned an unverifiable result.'],
  ['OCS no confirmó la cuarentena sintética metadata-only.', 'OCS did not confirm the synthetic metadata-only quarantine.'],
  ['Abrir esta propuesta', 'Open this proposal'], ['Abrir esta revisión', 'Open this review'],
]);
const CALENDAR_TEXT_TRANSLATIONS = Object.freeze({
  en: new Map([
    ['Evento guardado y auditado en la base local de demo.', 'Event saved and audited in the local demo database.'],
    ['Ajustes de calendario', 'Calendar settings'],
    ['Vencida ·', 'Overdue ·'],
    ['Consultando fechas y tareas autorizadas…', 'Loading authorized dates and tasks…'],
    ['No se pudo consultar la agenda local.', 'Could not load the local calendar.'],
    ['Configuración de agencia cargada.', 'Agency settings loaded.'],
    ['No se pudo leer la zona horaria de agencia; el calendario usa UTC temporalmente.', 'Could not load the agency time zone; the calendar is temporarily using UTC.'],
    ['No se guardó la zona horaria.', 'The time zone was not saved.'],
    ['No se pudo consultar la agenda de eventos.', 'Could not load calendar events.'],
    ['La API local devolvió un evento con fecha inválida; se omitió esa fila.', 'The local API returned an event with an invalid date; that row was skipped.'],
  ]),
  es: new Map([
    ['Event saved and audited in the local demo database.', 'Evento guardado y auditado en la base local de demo.'],
    ['Calendar settings', 'Ajustes de calendario'],
    ['Overdue ·', 'Vencida ·'],
    ['Loading authorized dates and tasks…', 'Consultando fechas y tareas autorizadas…'],
    ['Could not load the local calendar.', 'No se pudo consultar la agenda local.'],
    ['Agency settings loaded.', 'Configuración de agencia cargada.'],
    ['Could not load the agency time zone; the calendar is temporarily using UTC.', 'No se pudo leer la zona horaria de agencia; el calendario usa UTC temporalmente.'],
    ['The time zone was not saved.', 'No se guardó la zona horaria.'],
    ['Could not load calendar events.', 'No se pudo consultar la agenda de eventos.'],
    ['The local API returned an event with an invalid date; that row was skipped.', 'La API local devolvió un evento con fecha inválida; se omitió esa fila.'],
  ]),
});
const CALENDAR_EVENT_TYPE_LABELS = Object.freeze({
  appointment: ['Appointment', 'Cita'], inspection: ['Inspection', 'Inspección'], call: ['Call', 'Llamada'],
  meeting: ['Meeting', 'Reunión'], reminder: ['Reminder', 'Recordatorio'],
});
const CALENDAR_EVENT_STATUS_LABELS = Object.freeze({
  scheduled: ['Scheduled', 'Programado'], completed: ['Completed', 'Completado'], cancelled: ['Canceled', 'Cancelado'],
});
const DASHBOARD_TEXT_TRANSLATIONS = Object.freeze({
  en: new Map([
    ['Claim command center · claims autorizados', 'Claim command center · authorized claims'],
    ['Centro de control de claims · claims autorizados', 'Claim command center · authorized claims'],
    ['Datos de la API local · permisos de agencia y rol aplicados', 'Local API data · agency and role permissions enforced'],
    ['Resumen conectado · API local', 'Connected summary · Local API'],
    ['DEMO · DATOS SINTÉTICOS', 'DEMO · SYNTHETIC DATA'],
    ['El resumen aparecerá al confirmar los permisos de esta perspectiva.', 'The summary will appear after this role’s permissions are confirmed.'],
    ['Fuente: API local con permisos de tenant/rol. Sin datos de pagos; nada se envía a servicios reales.', 'Source: local API with tenant/role permissions. No payment data; nothing is sent to real services.'],
    ['La bandeja mostrará únicamente claims autorizados.', 'The queue shows authorized claims only.'],
    ['Los indicadores y módulos de abajo son una vista ilustrativa con datos ficticios; consulta el resumen conectado de arriba para cifras de la API local.', 'The metrics and modules below are an illustrative view with fictional data; use the connected summary above for local API figures.'],
    ['Fecha de pérdida · recientes', 'Loss date · newest'],
    ['Fecha de pérdida · antiguos', 'Loss date · oldest'],
    ['Acción', 'Action'], ['Pérdida', 'Loss'], ['Claims visibles', 'Visible claims'], ['Tareas visibles', 'Visible tasks'],
    ['Actividad reciente · claims autorizados', 'Recent activity · authorized claims'],
    ['Claim creado', 'Claim created'], ['Claim actualizado', 'Claim updated'], ['Responsable actualizado', 'Assignee updated'],
    ['Etapa del claim actualizada', 'Claim stage updated'], ['Tarea creada', 'Task created'], ['Tarea actualizada', 'Task updated'],
    ['Estado de tarea actualizado', 'Task status updated'], ['Paso de tarea agregado', 'Task checklist step added'],
    ['Checklist de tarea actualizado', 'Task checklist updated'], ['Documento registrado', 'Document recorded'],
    ['Documento actualizado', 'Document updated'], ['Documento archivado', 'Document archived'],
    ['Nota interna agregada', 'Internal note added'], ['Nota interna actualizada', 'Internal note updated'],
    ['Nota interna archivada', 'Internal note archived'], ['Nota interna restaurada', 'Internal note restored'],
    ['Cita registrada', 'Appointment recorded'], ['Cita actualizada', 'Appointment updated'], ['Cita cancelada', 'Appointment canceled'],
    ['Correcto', 'Succeeded'], ['Denegado', 'Denied'], ['Falló', 'Failed'],
    ['Abrir cartera autorizada', 'Open authorized claims'], ['Abrir tarea autorizada', 'Open authorized task'], ['Abrir tareas autorizadas', 'Open authorized tasks'],
    ['Actualizando…', 'Refreshing…'], ['Bandeja de prioridades · tareas autorizadas', 'Priority queue · authorized tasks'],
    ['Buscar cliente o claim', 'Search clients or claims'], ['Cargando claims autorizados…', 'Loading authorized claims…'],
    ['Cargando resumen autorizado desde la API local…', 'Loading authorized summary from the local API…'],
    ['Esta perspectiva no tiene permiso para consultar claims.', 'This role cannot view claims.'],
    ['No hay claims autorizados para este filtro.', 'No authorized claims match this filter.'],
    ['No hay claims visibles para este rol.', 'No claims are visible to this role.'],
    ['Claims no disponibles: tu sesión no tiene permiso para leerlos.', 'Claims are unavailable because this session does not have permission to read them.'],
    ['＋ Nuevo claim para este cliente', '＋ New claim for this client'],
    ['No hay eventos recientes en claims visibles para este rol.', 'No recent events are available for claims visible to this role.'],
    ['No hay tareas abiertas visibles.', 'No open tasks are visible.'],
    ['No hay tareas vencidas ni con vencimiento hoy entre tus registros autorizados.', 'No overdue or due-today tasks are in your authorized records.'],
    ['Tu perspectiva no tiene permiso para consultar actividad reciente.', 'This role cannot view recent activity.'],
    ['Tu perspectiva no tiene permiso para consultar prioridades de tareas.', 'This role cannot view task priorities.'],
    ['Tu perspectiva no tiene permiso para consultar tareas.', 'This role cannot view tasks.'],
  ]),
  es: new Map([
    ['Claim command center · authorized claims', 'Centro de control de claims · claims autorizados'],
    ['Local API data · agency and role permissions enforced', 'Datos de la API local · permisos de agencia y rol aplicados'],
    ['Connected summary · Local API', 'Resumen conectado · API local'],
    ['DEMO · SYNTHETIC DATA', 'DEMO · DATOS SINTÉTICOS'],
    ['The summary will appear after this role’s permissions are confirmed.', 'El resumen aparecerá al confirmar los permisos de esta perspectiva.'],
    ['Source: local API with tenant/role permissions. No payment data; nothing is sent to real services.', 'Fuente: API local con permisos de tenant/rol. Sin datos de pagos; nada se envía a servicios reales.'],
    ['The queue shows authorized claims only.', 'La bandeja mostrará únicamente claims autorizados.'],
    ['The metrics and modules below are an illustrative view with fictional data; use the connected summary above for local API figures.', 'Los indicadores y módulos de abajo son una vista ilustrativa con datos ficticios; consulta el resumen conectado de arriba para cifras de la API local.'],
    ['Loss date · newest', 'Fecha de pérdida · recientes'], ['Loss date · oldest', 'Fecha de pérdida · antiguos'],
    ['Action', 'Acción'], ['Loss', 'Pérdida'], ['Visible claims', 'Claims visibles'], ['Visible tasks', 'Tareas visibles'],
    ['Recent activity · authorized claims', 'Actividad reciente · claims autorizados'],
    ['Claim created', 'Claim creado'], ['Claim updated', 'Claim actualizado'], ['Assignee updated', 'Responsable actualizado'],
    ['Claim stage updated', 'Etapa del claim actualizada'], ['Task created', 'Tarea creada'], ['Task updated', 'Tarea actualizada'],
    ['Task status updated', 'Estado de tarea actualizado'], ['Task checklist step added', 'Paso de tarea agregado'],
    ['Task checklist updated', 'Checklist de tarea actualizado'], ['Document recorded', 'Documento registrado'],
    ['Document updated', 'Documento actualizado'], ['Document archived', 'Documento archivado'],
    ['Internal note added', 'Nota interna agregada'], ['Internal note updated', 'Nota interna actualizada'],
    ['Internal note archived', 'Nota interna archivada'], ['Internal note restored', 'Nota interna restaurada'],
    ['Appointment recorded', 'Cita registrada'], ['Appointment updated', 'Cita actualizada'], ['Appointment canceled', 'Cita cancelada'],
    ['Succeeded', 'Correcto'], ['Denied', 'Denegado'], ['Failed', 'Falló'],
    ['Open authorized claims', 'Abrir cartera autorizada'], ['Open authorized task', 'Abrir tarea autorizada'], ['Open authorized tasks', 'Abrir tareas autorizadas'],
    ['Refreshing…', 'Actualizando…'], ['Priority queue · authorized tasks', 'Bandeja de prioridades · tareas autorizadas'],
    ['Search clients or claims', 'Buscar cliente o claim'], ['Loading authorized claims…', 'Cargando claims autorizados…'],
    ['Loading authorized summary from the local API…', 'Cargando resumen autorizado desde la API local…'],
    ['This role cannot view claims.', 'Esta perspectiva no tiene permiso para consultar claims.'],
    ['No authorized claims match this filter.', 'No hay claims autorizados para este filtro.'],
    ['No claims are visible to this role.', 'No hay claims visibles para este rol.'],
    ['Claims are unavailable because this session does not have permission to read them.', 'Claims no disponibles: tu sesión no tiene permiso para leerlos.'],
    ['＋ New claim for this client', '＋ Nuevo claim para este cliente'],
    ['No recent events are available for claims visible to this role.', 'No hay eventos recientes en claims visibles para este rol.'],
    ['No open tasks are visible.', 'No hay tareas abiertas visibles.'],
    ['No overdue or due-today tasks are in your authorized records.', 'No hay tareas vencidas ni con vencimiento hoy entre tus registros autorizados.'],
    ['This role cannot view recent activity.', 'Tu perspectiva no tiene permiso para consultar actividad reciente.'],
    ['This role cannot view task priorities.', 'Tu perspectiva no tiene permiso para consultar prioridades de tareas.'],
    ['This role cannot view tasks.', 'Tu perspectiva no tiene permiso para consultar tareas.'],
  ]),
});
const EMAIL_WORKSPACE_TRANSLATIONS = Object.freeze({
  en: new Map([
    ['Cargando más asociaciones ficticias…', 'Loading more demo matches…'],
    ['Cargando asociaciones de mensajes ficticios desde la base local…', 'Loading demo message matches from the local database…'],
    ['Asociaciones de mensajes demo · persistidas solo localmente · Gmail desconectado.', 'Demo message matches · stored locally only · Gmail disconnected.'],
    ['Cargando más propuestas locales…', 'Loading more local proposals…'], ['Cargando propuestas locales…', 'Loading local proposals…'],
    ['Cargar más asociaciones', 'Load more matches'], ['Cargar más propuestas', 'Load more proposals'],
    ['Reintentar carga', 'Retry loading'], ['Reintentar página', 'Retry page'], ['Quitar filtro', 'Clear filter'],
    ['No se envió ningún correo real desde esta demo.', 'No real email was sent from this demo.'],
    ['No hay emails sintéticos pendientes de clasificación.', 'No synthetic emails are waiting for classification.'],
    ['Inbox', 'Bandeja de entrada'], ['Starred', 'Destacados'], ['Sent', 'Enviados'], ['Drafts', 'Borradores'],
    ['Needs matching', 'Pendiente de asociar'], ['Unrelated emails', 'Emails no relacionados'], ['Archived', 'Archivados'],
  ]),
  es: new Map([
    ['Loading more demo matches…', 'Cargando más asociaciones ficticias…'],
    ['Loading demo message matches from the local database…', 'Cargando asociaciones de mensajes ficticios desde la base local…'],
    ['Demo message matches · stored locally only · Gmail disconnected.', 'Asociaciones de mensajes demo · persistidas solo localmente · Gmail desconectado.'],
    ['Loading more local proposals…', 'Cargando más propuestas locales…'], ['Loading local proposals…', 'Cargando propuestas locales…'],
    ['Load more matches', 'Cargar más asociaciones'], ['Load more proposals', 'Cargar más propuestas'],
    ['Retry loading', 'Reintentar carga'], ['Retry page', 'Reintentar página'], ['Clear filter', 'Quitar filtro'],
    ['No real email was sent from this demo.', 'No se envió ningún correo real desde esta demo.'],
    ['No synthetic emails are waiting for classification.', 'No hay emails sintéticos pendientes de clasificación.'],
    ['Bandeja de entrada', 'Inbox'], ['Destacados', 'Starred'], ['Enviados', 'Sent'], ['Borradores', 'Drafts'],
    ['Pendiente de asociar', 'Needs matching'], ['Emails no relacionados', 'Unrelated emails'], ['Archivados', 'Archived'],
  ]),
});
const DASHBOARD_PRIORITY_LABELS = Object.freeze({
  low: ['Low', 'Baja'], normal: ['Normal', 'Normal'], high: ['High', 'Alta'], urgent: ['Urgent', 'Urgente'],
});
const DOCUMENT_ACTIVITY_TYPE_LABELS = Object.freeze({
  'document-preview': ['Document preview', 'Vista previa de documento'],
  'document-generated': ['Document generated', 'Documento generado'],
  'portal-document-metadata-reviewed': ['Document metadata reviewed', 'Metadatos de documento revisados'],
  'signature-reminder-simulated': ['Signature reminder simulated', 'Recordatorio de firma simulado'],
  'signature-step-simulated': ['Signature step simulated', 'Paso de firma simulado'],
  'portal-photo-upload-created': ['Portal photo upload recorded', 'Carga de fotos del portal registrada'],
  'document-demo-version-added': ['Demo document version added', 'Versión demo de documento agregada'],
});

function translateDocumentActivityType(value, language) {
  const normalized = String(value ?? '').toLowerCase();
  const pair = DOCUMENT_ACTIVITY_TYPE_LABELS[normalized] || Object.values(DOCUMENT_ACTIVITY_TYPE_LABELS).find((entry) => entry.some((label) => label.toLowerCase() === normalized));
  return pair?.[normalizePortalLanguage(language) === 'es' ? 1 : 0] || value;
}

function translateCalendarEnumLabel(value, labels, language) {
  const normalized = String(value ?? '').toLowerCase();
  const pair = labels[normalized] || Object.values(labels).find((entry) => entry.some((label) => label.toLowerCase() === normalized));
  return pair?.[normalizePortalLanguage(language) === 'es' ? 1 : 0] || value;
}

export function loadPortalPreviewTranslations(language) {
  const normalized = normalizePortalLanguage(language);
  if (loadedTranslationLanguages.has(normalized)) return Promise.resolve(normalized);
  const pending = translationLanguageLoads.get(normalized);
  if (pending) return pending;
  const importCatalog = normalized === 'es'
    ? import('./portal-preview-translations-es.js')
    : import('./portal-preview-translations-en.js');
  const loading = importCatalog.then(({ default: entries }) => {
    const target = normalized === 'es' ? ENGLISH_TO_SPANISH : SPANISH_TO_ENGLISH;
    for (const [source, translated] of entries) target.set(source, translated);
    for (const [spanish, english] of OPERATIONAL_UI_TRANSLATIONS) {
      target.set(normalized === 'es' ? english : spanish, normalized === 'es' ? spanish : english);
    }
    loadedTranslationLanguages.add(normalized);
    return normalized;
  }).catch((error) => {
    translationLanguageLoads.delete(normalized);
    throw error;
  });
  translationLanguageLoads.set(normalized, loading);
  return loading;
}

export function isPortalPreviewTranslationReady(language) {
  return loadedTranslationLanguages.has(normalizePortalLanguage(language));
}

export function findPortalTranslationCollisions() {
  const collisions = [];
  for (const [language, map] of [['es', ENGLISH_TO_SPANISH], ['en', SPANISH_TO_ENGLISH]]) {
    const targets = new Map();
    for (const [source, target] of map) {
      const sources = targets.get(target) || [];
      sources.push(source);
      targets.set(target, sources);
    }
    for (const [target, sources] of targets) {
      if (sources.length > 1) collisions.push({ language, target, sources });
    }
  }
  return collisions;
}

export function normalizePortalLanguage(language) {
  return String(language || '').toLowerCase().startsWith('es') ? 'es' : 'en';
}

const PORTAL_REQUEST_CATEGORIES = Object.freeze({
  general: Object.freeze({ es: 'Pregunta general', en: 'General question' }),
  appointment: Object.freeze({ es: 'Cita', en: 'Appointment' }),
  documents: Object.freeze({ es: 'Documentos', en: 'Documents' }),
  other: Object.freeze({ es: 'Otra solicitud', en: 'Other request' }),
});
const PORTAL_REQUEST_STATUSES = Object.freeze({
  new: Object.freeze({ es: 'Nueva', en: 'New' }),
  in_review: Object.freeze({ es: 'En revisión', en: 'In review' }),
  answered: Object.freeze({ es: 'Respondida', en: 'Answered' }),
  closed: Object.freeze({ es: 'Cerrada', en: 'Closed' }),
});

export function portalRequestCategoryLabel(category, language) {
  const labels = PORTAL_REQUEST_CATEGORIES[category];
  return labels?.[normalizePortalLanguage(language)] || String(category || '');
}

export function portalRequestStatusDisplayLabel(status, language) {
  const labels = PORTAL_REQUEST_STATUSES[status];
  return labels?.[normalizePortalLanguage(language)] || String(status || '');
}

const PORTAL_MOBILE_TABS = new Set(['home', 'files', 'updates', 'support']);

const CLAIM_DYNAMIC_LABELS = Object.freeze({
  lossType: Object.freeze({ water: ['Water', 'Agua'], mold: ['Mold', 'Moho'], wind: ['Wind', 'Viento'], hurricane: ['Hurricane', 'Huracán'], fire: ['Fire', 'Incendio'], other: ['Other', 'Otro'] }),
  stage: Object.freeze({ intake: ['Intake', 'Ingreso'], review: ['Review', 'Revisión'], closed: ['Closed', 'Cerrado'] }),
  status: Object.freeze({ open: ['Open', 'Abierto'], closed: ['Closed', 'Cerrado'] }),
});

const DOCUMENT_DYNAMIC_LABELS = Object.freeze({
  generated_template: ['Generated template', 'Plantilla generada'], estimate: ['Estimate', 'Estimación'],
  mortgage_statement: ['Mortgage statement', 'Estado hipotecario'], policy_source: ['Policy source', 'Póliza de origen'],
  photo: ['Photo', 'Foto'], correspondence: ['Correspondence', 'Correspondencia'], other: ['Other', 'Otro'],
  internal: ['Internal', 'Interno'], customer_shareable: ['Customer-shareable', 'Compartible con cliente'], restricted: ['Restricted', 'Restringido'],
  metadata_only: ['Metadata only', 'Solo metadata'], quarantined: ['Quarantined', 'En cuarentena'],
  available_internal: ['Available internally', 'Disponible internamente'], archived: ['Archived', 'Archivado'],
  not_uploaded: ['Not uploaded', 'Sin cargar'], pending: ['Pending', 'Pendiente'], clean: ['Scan cleared', 'Escaneado limpio'], rejected: ['Rejected', 'Rechazado'],
  draft: ['Draft', 'Borrador'],
});

function translateClaimDynamicLabel(value, kind, language) {
  const normalized = String(value ?? '').toLowerCase();
  const labels = CLAIM_DYNAMIC_LABELS[kind] || {};
  const entry = labels[normalized] || Object.values(labels).find((pair) => pair.some((label) => label.toLowerCase() === normalized));
  if (!entry) return value;
  const target = normalizePortalLanguage(language) === 'es' ? 1 : 0;
  return entry[target];
}

function translateDocumentDynamicLabel(value, language) {
  const normalized = String(value ?? '').toLowerCase();
  const labels = DOCUMENT_DYNAMIC_LABELS[normalized] || Object.values(DOCUMENT_DYNAMIC_LABELS).find((pair) => pair.some((label) => label.toLowerCase() === normalized));
  if (!labels) return value;
  return labels[normalizePortalLanguage(language) === 'es' ? 1 : 0];
}

export function setPortalMobileTab(root, tabId) {
  if (!root || !PORTAL_MOBILE_TABS.has(tabId)) return false;
  const tabs = [...(root.querySelectorAll?.('[data-portal-mobile-tab]') || [])];
  const panels = [...(root.querySelectorAll?.('[data-portal-mobile-panel]') || [])];
  if (!tabs.some((tab) => tab.dataset.portalMobileTab === tabId) || !panels.some((panel) => panel.dataset.portalMobilePanel === tabId)) return false;
  tabs.forEach((tab) => {
    const selected = tab.dataset.portalMobileTab === tabId;
    tab.setAttribute('aria-selected', String(selected));
    tab.setAttribute('tabindex', selected ? '0' : '-1');
    const target = panels.find((panel) => panel.dataset.portalMobilePanel === tab.dataset.portalMobileTab);
    if (target) {
      target.id ||= `portal-mobile-${tab.dataset.portalMobileTab}`;
      tab.setAttribute('aria-controls', target.id);
    }
  });
  panels.forEach((panel) => {
    const visible = panel.dataset.portalMobilePanel === tabId;
    panel.hidden = !visible;
    if (visible && panel.id === `portal-mobile-${tabId}`) panel.setAttribute('role', 'tabpanel');
  });
  root.dataset.portalMobileTab = tabId;
  return true;
}

export function movePortalMobileTabFocus(root, currentTabId, key) {
  const tabs = [...(root?.querySelectorAll?.('[data-portal-mobile-tab]') || [])];
  const tabIds = tabs.map((tab) => tab.dataset.portalMobileTab).filter((tabId) => PORTAL_MOBILE_TABS.has(tabId));
  const currentIndex = tabIds.indexOf(currentTabId);
  if (currentIndex < 0 || !tabIds.length) return false;
  const nextIndex = key === 'Home' ? 0
    : key === 'End' ? tabIds.length - 1
      : key === 'ArrowRight' ? (currentIndex + 1) % tabIds.length
        : key === 'ArrowLeft' ? (currentIndex - 1 + tabIds.length) % tabIds.length
          : -1;
  if (nextIndex < 0) return false;
  const nextTabId = tabIds[nextIndex];
  if (!setPortalMobileTab(root, nextTabId)) return false;
  tabs.find((tab) => tab.dataset.portalMobileTab === nextTabId)?.focus?.();
  return nextTabId;
}

const portalPreviewTranslationCache = new Map();
const PORTAL_PREVIEW_TRANSLATION_CACHE_LIMIT = 4096;
const RETENTION_CLASS_LABELS_ES = new Map([
  ['Audit Event', { es: 'Evento de auditoría', en: 'Audit event' }],
  ['Oidc Login Transaction', { es: 'Transacción de inicio de sesión OIDC', en: 'OIDC login transaction' }],
  ['Relationship History', { es: 'Historial de relaciones', en: 'Relationship history' }],
  ['Configuration History', { es: 'Historial de configuración', en: 'Configuration history' }],
  ['Ai Usage Ledger', { es: 'Registro de uso de IA', en: 'AI usage ledger' }],
]);

export function translatePortalPreviewText(value, language) {
  const text = String(value ?? '');
  const normalized = normalizePortalLanguage(language);
  const key = `${normalized}\u0000${text}`;
  if (portalPreviewTranslationCache.has(key)) return portalPreviewTranslationCache.get(key);
  const translated = translatePortalPreviewTextUncached(text, normalized);
  if (portalPreviewTranslationCache.size >= PORTAL_PREVIEW_TRANSLATION_CACHE_LIMIT) {
    const oldest = portalPreviewTranslationCache.keys().next().value;
    if (oldest !== undefined) portalPreviewTranslationCache.delete(oldest);
  }
  portalPreviewTranslationCache.set(key, translated);
  return translated;
}

function translatePortalPreviewTextUncached(value, language) {
  const text = String(value ?? '');
  const normalized = normalizePortalLanguage(language);
  const clientPersonalViewText=translateClientPersonalViewText(text,normalized);if(clientPersonalViewText!==null)return clientPersonalViewText;
  const personalViewText=translatePersonalViewText(text,normalized);if(personalViewText!==null)return personalViewText;
  const taskInboxText=translateInboxRuntimeText(text,normalized);if(taskInboxText!==null)return taskInboxText;
  const inboxPatterns = [
    [/^No se pudo cargar la vista de clientes \(HTTP (\d{3})\)\.$/, ([, status]) => `The client view could not be loaded (HTTP ${status}).`, 'en'],
    [/^The client view could not be loaded \(HTTP (\d{3})\)\.$/, ([, status]) => `No se pudo cargar la vista de clientes (HTTP ${status}).`, 'es'],
    [/^No se pudo guardar la vista de clientes \(HTTP (\d{3})\)\.$/, ([, status]) => `The client view could not be saved (HTTP ${status}).`, 'en'],
    [/^The client view could not be saved \(HTTP (\d{3})\)\.$/, ([, status]) => `No se pudo guardar la vista de clientes (HTTP ${status}).`, 'es'],
    [/^(\d+) tarea\(s\) · API local · rol (Admin|Adjuster|Assistant|Accounting)\.$/, ([, count, role]) => `${count} task${Number(count) === 1 ? '' : 's'} · Local API · role ${role}.`, 'en'],
    [/^(\d+) tasks? · Local API · role (Admin|Adjuster|Assistant|Accounting)\.$/, ([, count, role]) => `${count} tarea(s) · API local · rol ${role}.`, 'es'],
    [/^(\d+) evento(s)? en esta página · (\d+) cargados$/, ([, visible, plural, total]) => `${visible} event${Number(visible) === 1 ? '' : 's'} on this page · ${total} loaded`, 'en'],
    [/^(\d+) event(s)? on this page · (\d+) loaded$/, ([, visible, , total]) => `${visible} evento${Number(visible) === 1 ? '' : 's'} en esta página · ${total} cargados`, 'es'],
    [/^Desconectada · (solo lectura|entrada para revisión) · versión (\d+)$/, ([, mode, version]) => `Disconnected · ${mode === 'solo lectura' ? 'read only' : 'review intake'} · version ${version}`, 'en'],
    [/^Disconnected · (read only|review intake) · version (\d+)$/, ([, mode, version]) => `Desconectada · ${mode === 'read only' ? 'solo lectura' : 'entrada para revisión'} · versión ${version}`, 'es'],
    [/^Fixture de email: (.+)$/, ([, id]) => `Email fixture: ${id}`, 'en'], [/^Email fixture: (.+)$/, ([, id]) => `Fixture de email: ${id}`, 'es'],
    [/^Referencia (.+) · versión (\d+)$/, ([, id, version]) => `Reference ${id} · version ${version}`, 'en'], [/^Reference (.+) · version (\d+)$/, ([, id, version]) => `Referencia ${id} · versión ${version}`, 'es'],
    [/^(.+) · recibido (.+)$/, ([, provider, date]) => `${translatePortalPreviewText(provider, 'en')} · received ${date}`, 'en'],
    [/^(.+) · received (.+)$/, ([, provider, date]) => `${translatePortalPreviewText(provider, 'es')} · recibido ${date}`, 'es'],
    [/^Borradores de clasificación · (\d+)$/, ([, count]) => `Classification drafts · ${count}`, 'en'], [/^Classification drafts · (\d+)$/, ([, count]) => `Borradores de clasificación · ${count}`, 'es'],
    [/^(Pendiente de clasificación|Enviado a revisión|Aplicado|Rechazado|Estado desconocido) · creado (.+) · evento (.+) · versión (\d+)$/, ([, status, date, event, version]) => `${translatePortalPreviewText(status, 'en')} · created ${date} · event ${event} · version ${version}`, 'en'],
    [/^(Pending classification|Sent for review|Applied|Rejected|Unknown status) · created (.+) · event (.+) · version (\d+)$/, ([, status, date, event, version]) => `${translatePortalPreviewText(status, 'es')} · creado ${date} · evento ${event} · versión ${version}`, 'es'],
    [/^Candidatos revisados: (.+)$/, ([, candidates]) => `Reviewed candidates: ${candidates === 'ninguno' ? 'none' : translatePortalPreviewText(candidates, 'en')}`, 'en'], [/^Reviewed candidates: (.+)$/, ([, candidates]) => `Candidatos revisados: ${candidates === 'none' ? 'ninguno' : translatePortalPreviewText(candidates, 'es')}`, 'es'],
    [/^(\d+) resultado(s)? de búsqueda cargado(s)?; puedes combinarlo(s)? con los claims iniciales\.$/, ([, count]) => `${count} search result${Number(count) === 1 ? '' : 's'} loaded; you can combine ${Number(count) === 1 ? 'it' : 'them'} with the initial claims.`, 'en'],
    [/^(\d+) search result(s)? loaded; you can combine (it|them) with the initial claims\.$/, ([, count]) => `${count} resultado${Number(count) === 1 ? '' : 's'} de búsqueda cargado${Number(count) === 1 ? '' : 's'}; puedes combinarlo${Number(count) === 1 ? '' : 's'} con los claims iniciales.`, 'es'],
    [/^No se pudo actualizar el inbox: ([\s\S]+)$/, ([, detail]) => `Could not refresh the inbox: ${detail}`, 'en'], [/^Could not refresh the inbox: ([\s\S]+)$/, ([, detail]) => `No se pudo actualizar el inbox: ${detail}`, 'es'],
    [/^Hay paneles sin actualizar: ([\s\S]+)\.$/, ([, panels]) => `Some panels could not be refreshed: ${panels.replace(/conexiones/g, 'connections').replace(/eventos/g, 'events').replace(/borradores/g, 'drafts').replace(/datos/g, 'data')}.`, 'en'],
    [/^Some panels could not be refreshed: ([\s\S]+)\.$/, ([, panels]) => `Hay paneles sin actualizar: ${panels.replace(/connections/g, 'conexiones').replace(/events/g, 'eventos').replace(/drafts/g, 'borradores').replace(/data/g, 'datos')}.`, 'es'],
    [/^No se completó el flujo demo del email: ([\s\S]+)\. Actualiza el inbox para revisar el último paso guardado\.$/, ([, detail]) => `The email demo flow did not complete: ${detail}. Refresh the inbox to review the last saved step.`, 'en'],
    [/^The email demo flow did not complete: ([\s\S]+)\. Refresh the inbox to review the last saved step\.$/, ([, detail]) => `No se completó el flujo demo del email: ${detail}. Actualiza el inbox para revisar el último paso guardado.`, 'es'],
    [/^Adjunto demo retenido: la política actual lo rechazó \((.+)\)\. No se guardaron archivos\.$/, ([, reason]) => `Demo attachment held: the current policy rejected it (${reason}). No files were stored.`, 'en'],
    [/^Demo attachment held: the current policy rejected it \((.+)\)\. No files were stored\.$/, ([, reason]) => `Adjunto demo retenido: la política actual lo rechazó (${reason}). No se guardaron archivos.`, 'es'],
    [/^Adjunto ficticio aceptado por policy y registrado en cuarentena \((.+)\)\. Solo se guardaron metadatos; sin archivo ni servicio externo\.$/, ([, status]) => `Synthetic attachment accepted by policy and recorded in quarantine (${status}). Metadata only; no file or external service.`, 'en'],
    [/^Synthetic attachment accepted by policy and recorded in quarantine \((.+)\)\. Metadata only; no file or external service\.$/, ([, status]) => `Adjunto ficticio aceptado por policy y registrado en cuarentena (${status}). Solo se guardaron metadatos; sin archivo ni servicio externo.`, 'es'],
    [/^Abrir email sintético del borrador (.+)$/, ([, id]) => `Open the draft's synthetic email ${id}`, 'en'], [/^Open the draft's synthetic email (.+)$/, ([, id]) => `Abrir email sintético del borrador ${id}`, 'es'],
    [/^Abrir el email sintético (.+)$/, ([, id]) => `Open synthetic email ${id}`, 'en'], [/^Open synthetic email (.+)$/, ([, id]) => `Abrir el email sintético ${id}`, 'es'],
    [/^Preparar propuesta para (.+); no la envía$/, ([, id]) => `Prepare a proposal for ${id}; this does not submit it`, 'en'], [/^Prepare a proposal for (.+); this does not submit it$/, ([, id]) => `Preparar propuesta para ${id}; no la envía`, 'es'],
    [/^¿Marcar este evento sintético como ignorado\?$/, () => 'Mark this synthetic event as ignored?', 'en'],
    [/^Mark this synthetic event as ignored\?$/, () => '¿Marcar este evento sintético como ignorado?', 'es'],
    [/^¿Crear un borrador vacío pendiente de clasificación humana\? No contendrá email, adjunto ni datos de contacto\.$/, () => 'Create an empty draft for human classification? It will contain no email, attachment, or contact data.', 'en'],
    [/^Create an empty draft for human classification\? It will contain no email, attachment, or contact data\.$/, () => '¿Crear un borrador vacío pendiente de clasificación humana? No contendrá email, adjunto ni datos de contacto.', 'es'],
    [/^¿Rechazar este borrador vacío\? Se conservará el registro de auditoría; no se eliminará ningún evento ni se enviarán datos\.$/, () => 'Reject this empty draft? The audit record will be retained; no event will be deleted and no data will be sent.', 'en'],
    [/^Reject this empty draft\? The audit record will be retained; no event will be deleted and no data will be sent\.$/, () => '¿Rechazar este borrador vacío? Se conservará el registro de auditoría; no se eliminará ningún evento ni se enviarán datos.', 'es'],
  ];
  for (const [pattern, translate, targetLanguage] of inboxPatterns) {
    if (normalized === targetLanguage) {
      const match = text.match(pattern);
      if (match) return translate(match);
    }
  }
  const integrationStatusLabels = {
    'Todos los estados': 'All statuses', Recibido: 'Received', Asociado: 'Associated', 'Borrador creado': 'Draft created', Ignorado: 'Ignored',
    'Email recibido': 'Email received', 'Instantánea de Sheets disponible': 'Sheets snapshot available', 'Registro de llamada': 'Call record', 'Mensaje de Vonage recibido': 'Vonage message received', 'Mensaje de WhatsApp recibido': 'WhatsApp message received',
    'Proveedor desconocido': 'Unknown provider', 'Evento sintético': 'Synthetic event',
  };
  if (normalized === 'en' && integrationStatusLabels[text]) return integrationStatusLabels[text];
  if (normalized === 'es') {
    const spanish = Object.entries(integrationStatusLabels).find(([, english]) => english === text)?.[0];
    if (spanish) return spanish;
  }
  const retentionReleaseConfirmEs = text.match(/^¿Liberar el hold de clase completa para (.+) \((.+)\)\? Esta acción solo cambia el marcador local; no elimina datos\.$/);
  const retentionReleaseConfirmEn = text.match(/^Release the full-class hold for (.+) \((.+)\)\? This action changes only the local marker; no data will be deleted\.$/);
  if (normalized === 'en' && retentionReleaseConfirmEs) return `Release the full-class hold for ${translatePortalPreviewText(retentionReleaseConfirmEs[1], 'en')} (${retentionReleaseConfirmEs[2]})? This action changes only the local marker; no data will be deleted.`;
  if (normalized === 'es' && retentionReleaseConfirmEn) return `¿Liberar el hold de clase completa para ${translatePortalPreviewText(retentionReleaseConfirmEn[1], 'es')} (${retentionReleaseConfirmEn[2]})? Esta acción solo cambia el marcador local; no elimina datos.`;
  const retentionApproveConfirmEs = text.match(/^¿Aprobar únicamente la versión (\d+) del borrador de retención de documentos\? Esto no activa ni ejecuta borrados\.$/);
  const retentionApproveConfirmEn = text.match(/^Approve only version (\d+) of the document retention draft\? This does not activate or run deletions\.$/);
  if (normalized === 'en' && retentionApproveConfirmEs) return `Approve only version ${retentionApproveConfirmEs[1]} of the document retention draft? This does not activate or run deletions.`;
  if (normalized === 'es' && retentionApproveConfirmEn) return `¿Aprobar únicamente la versión ${retentionApproveConfirmEn[1]} del borrador de retención de documentos? Esto no activa ni ejecuta borrados.`;
  if (normalized === 'es' && RETENTION_CLASS_LABELS_ES.has(text)) return RETENTION_CLASS_LABELS_ES.get(text).es;
  if (normalized === 'en') {
    for (const [, labels] of RETENTION_CLASS_LABELS_ES) if (text === labels.es) return labels.en;
  }
  if (normalized === 'en' && text === 'El historial conserva relaciones necesarias para recuperación; requiere revisión manual antes de cualquier preview o limpieza.') return 'History retains relationships needed for recovery; manual review is required before any preview or cleanup.';
  if (normalized === 'en' && text === 'Evaluación de holds incompleta; no se aplicará borrado.') return 'The hold assessment is incomplete; no deletion will be applied.';
  const retentionHoldNoticeEs = text.match(/^Marcador conservador: cada hold cubre todos los registros de esa clase dentro de esta agencia\. Registrar o liberar un marcador no valida autoridad legal\. (Los cambios quedan en la base local de demo\.|Los datos se guardan solo en este navegador\.) No se elimina ningún dato\.$/);
  const retentionHoldNoticeEn = text.match(/^Conservative marker: each hold covers every record of that class within this agency\. Recording or releasing a marker does not validate legal authority\. (Changes are stored in the local demo database\.|Data is saved only in this browser\.) No data is deleted\.$/);
  if (normalized === 'en' && retentionHoldNoticeEs) return `Conservative marker: each hold covers every record of that class within this agency. Recording or releasing a marker does not validate legal authority. ${retentionHoldNoticeEs[1].startsWith('Los cambios') ? 'Changes are stored in the local demo database.' : 'Data is saved only in this browser.'} No data is deleted.`;
  if (normalized === 'es' && retentionHoldNoticeEn) return `Marcador conservador: cada hold cubre todos los registros de esa clase dentro de esta agencia. Registrar o liberar un marcador no valida autoridad legal. ${retentionHoldNoticeEn[1].startsWith('Changes') ? 'Los cambios quedan en la base local de demo.' : 'Los datos se guardan solo en este navegador.'} No se elimina ningún dato.`;
  const retentionHoldSummaryEs = text.match(/^Alcance: clase completa · Referencia: (.+) · Estado: (.+) · Versión (\d+)$/);
  const retentionHoldSummaryEn = text.match(/^Scope: full class · Reference: (.+) · Status: (.+) · Version (\d+)$/);
  const retentionHoldStatus = (status, target) => ({ active: target === 'es' ? 'Activo' : 'Active', released: target === 'es' ? 'Liberado' : 'Released', Activo: target === 'en' ? 'Active' : 'Activo', Active: target === 'es' ? 'Activo' : 'Active', Liberado: target === 'en' ? 'Released' : 'Liberado', Released: target === 'es' ? 'Liberado' : 'Released' }[status] || status);
  if (normalized === 'en' && retentionHoldSummaryEs) return `Scope: full class · Reference: ${retentionHoldSummaryEs[1]} · Status: ${retentionHoldStatus(retentionHoldSummaryEs[2], 'en')} · Version ${retentionHoldSummaryEs[3]}`;
  if (normalized === 'es' && retentionHoldSummaryEn) return `Alcance: clase completa · Referencia: ${retentionHoldSummaryEn[1]} · Estado: ${retentionHoldStatus(retentionHoldSummaryEn[2], 'es')} · Versión ${retentionHoldSummaryEn[3]}`;
  const retentionDraftVersionEs = text.match(/^Borrador · versión (\d+)$/);
  const retentionDraftVersionEn = text.match(/^Draft · version (\d+)$/);
  if (normalized === 'en' && retentionDraftVersionEs) return `Draft · version ${retentionDraftVersionEs[1]}`;
  if (normalized === 'es' && retentionDraftVersionEn) return `Borrador · versión ${retentionDraftVersionEn[1]}`;
  const retentionApprovedEs = text.match(/^Aprobada por segundo Admin · versión (\d+)( · registro inmutable| · instantánea demo local)\.$/);
  const retentionApprovedEn = text.match(/^Approved by second Admin · version (\d+)( · immutable record| · local demo snapshot)\.$/);
  if (normalized === 'en' && retentionApprovedEs) return `Approved by second Admin · version ${retentionApprovedEs[1]}${retentionApprovedEs[2].includes('inmutable') ? ' · immutable record' : ' · local demo snapshot'}.`;
  if (normalized === 'es' && retentionApprovedEn) return `Aprobada por segundo Admin · versión ${retentionApprovedEn[1]}${retentionApprovedEn[2].includes('immutable') ? ' · registro inmutable' : ' · instantánea demo local'}.`;
  const retentionHoldCountEs = text.match(/^(\d+) registros por antigüedad · (\d+) hold\(s\) de clase completa · (\d+) protegidos · sin borrado\.$/);
  const retentionHoldCountEn = text.match(/^(\d+) aged records · (\d+) full-class hold\(s\) · (\d+) protected · no deletion\.$/);
  if (normalized === 'en' && retentionHoldCountEs) return `${retentionHoldCountEs[1]} aged records · ${retentionHoldCountEs[2]} full-class hold(s) · ${retentionHoldCountEs[3]} protected · no deletion.`;
  if (normalized === 'es' && retentionHoldCountEn) return `${retentionHoldCountEn[1]} registros por antigüedad · ${retentionHoldCountEn[2]} hold(s) de clase completa · ${retentionHoldCountEn[3]} protegidos · sin borrado.`;
  const retentionAgedCountEs = text.match(/^Vista previa de demo · (\d+) registros ficticios por antigüedad · legal hold no evaluado · sin borrado\.$/);
  const retentionAgedCountEn = text.match(/^Demo preview · (\d+) synthetic aged records · legal hold not evaluated · no deletion\.$/);
  if (normalized === 'en' && retentionAgedCountEs) return `Demo preview · ${retentionAgedCountEs[1]} synthetic aged records · legal hold not evaluated · no deletion.`;
  if (normalized === 'es' && retentionAgedCountEn) return `Vista previa de demo · ${retentionAgedCountEn[1]} registros ficticios por antigüedad · legal hold no evaluado · sin borrado.`;
  const retentionCountEs = text.match(/^(\d+) registros por antigüedad · legal hold no evaluado · sin borrado\.$/);
  const retentionCountEn = text.match(/^(\d+) aged records · legal hold not evaluated · no deletion\.$/);
  if (normalized === 'en' && retentionCountEs) return `${retentionCountEs[1]} aged records · legal hold not evaluated · no deletion.`;
  if (normalized === 'es' && retentionCountEn) return `${retentionCountEn[1]} registros por antigüedad · legal hold no evaluado · sin borrado.`;
  const retentionNoHoldsEs = text.match(/^(\d+) registros por antigüedad · holds evaluados, ninguno activo · sin borrado\.$/);
  const retentionNoHoldsEn = text.match(/^(\d+) aged records · holds evaluated, none active · no deletion\.$/);
  if (normalized === 'en' && retentionNoHoldsEs) return `${retentionNoHoldsEs[1]} aged records · holds evaluated, none active · no deletion.`;
  if (normalized === 'es' && retentionNoHoldsEn) return `${retentionNoHoldsEn[1]} registros por antigüedad · holds evaluados, ninguno activo · sin borrado.`;
  if (normalized === 'en' && text === 'La agencia cambió mientras el formulario estaba abierto. Cierra y vuelve a abrirlo en la agencia actual.') return 'The agency changed while the form was open. Close it and reopen it for the current agency.';
  const verifiedPortalChannelEn = text.match(/^Verified (email|SMS) · (.+) · demo$/);
  const verifiedPortalChannelEs = text.match(/^(Email|SMS) verificado · (.+) · demo$/);
  if (verifiedPortalChannelEn && normalized === 'es') return `${verifiedPortalChannelEn[1] === 'email' ? 'Email' : 'SMS'} verificado · ${verifiedPortalChannelEn[2]} · demo`;
  if (verifiedPortalChannelEs && normalized === 'en') return `Verified ${verifiedPortalChannelEs[1] === 'Email' ? 'email' : 'SMS'} · ${verifiedPortalChannelEs[2]} · demo`;
  const portalOtpChannelEs = text.match(/^Código sintético · (SMS|email) simulado$/);
  const portalOtpChannelEn = text.match(/^Synthetic code · (SMS|simulated email)$/);
  if (portalOtpChannelEs && normalized === 'en') return `Synthetic code · ${portalOtpChannelEs[1] === 'SMS' ? 'SMS' : 'simulated email'}`;
  if (portalOtpChannelEn && normalized === 'es') return `Código sintético · ${portalOtpChannelEn[1] === 'SMS' ? 'SMS' : 'email'} simulado`;
  const attachmentQuarantineText = translateAttachmentQuarantineText(text, normalized);
  if (attachmentQuarantineText !== null) return attachmentQuarantineText;
  const documentActivityTypes = Object.entries(DOCUMENT_ACTIVITY_TYPE_LABELS);
  for (const [type, labels] of documentActivityTypes) {
    if (text === type) return labels[normalized === 'es' ? 1 : 0];
    const label = labels[normalized === 'es' ? 0 : 1];
    if (text === label) return labels[normalized === 'es' ? 1 : 0];
  }
  const documentActivityCountEs = text.match(/^(\d+) evento\(s\) visible\(s\) · localStorage demo\.$/);
  const documentActivityCountEn = text.match(/^(\d+) visible event\(s\) · localStorage demo\.$/);
  if (normalized === 'en' && documentActivityCountEs) return `${documentActivityCountEs[1]} visible event(s) · localStorage demo.`;
  if (normalized === 'es' && documentActivityCountEn) return `${documentActivityCountEn[1]} evento(s) visible(s) · localStorage demo.`;
  const documentActivityMetaEs = text.match(/^(.+) · ([a-z][a-z0-9-]+) · (.+)$/i);
  const documentActivityMetaEn = text.match(/^(.+) · (Document preview|Document generated|Document metadata reviewed|Signature reminder simulated|Signature step simulated|Portal photo upload recorded|Demo document version added) · (.+)$/i);
  if (normalized === 'en' && documentActivityMetaEs && DOCUMENT_ACTIVITY_TYPE_LABELS[documentActivityMetaEs[2]]) return `${documentActivityMetaEs[1]} · ${translateDocumentActivityType(documentActivityMetaEs[2], normalized)} · ${documentActivityMetaEs[3]}`;
  if (normalized === 'es' && documentActivityMetaEn) return `${documentActivityMetaEn[1]} · ${translateDocumentActivityType(documentActivityMetaEn[2], normalized)} · ${documentActivityMetaEn[3]}`;
  const documentPreviewEs = text.match(/^Preview local de (.+) para (.+)$/);
  const documentPreviewEn = text.match(/^Local preview of (.+) for (.+)$/);
  if (normalized === 'en' && documentPreviewEs) return `Local preview of ${documentPreviewEs[1]} for ${documentPreviewEs[2]}`;
  if (normalized === 'es' && documentPreviewEn) return `Vista previa local de ${documentPreviewEn[1]} para ${documentPreviewEn[2]}`;
  const documentGeneratedEs = text.match(/^PDF demo descargado para (.+)$/);
  const documentGeneratedEn = text.match(/^Demo PDF downloaded for (.+)$/);
  if (normalized === 'en' && documentGeneratedEs) return `Demo PDF downloaded for ${documentGeneratedEs[1]}`;
  if (normalized === 'es' && documentGeneratedEn) return `PDF demo descargado para ${documentGeneratedEn[1]}`;
  const reviewedMetadataEs = text.match(/^Metadatos de documento revisados · permanece interno · (.+)$/);
  const reviewedMetadataEn = text.match(/^Document metadata reviewed · remains internal · (.+)$/);
  if (normalized === 'en' && reviewedMetadataEs) return `Document metadata reviewed · remains internal · ${reviewedMetadataEs[1]}`;
  if (normalized === 'es' && reviewedMetadataEn) return `Metadatos de documento revisados · permanece interno · ${reviewedMetadataEn[1]}`;
  if (text === 'Recordatorio ficticio registrado · no enviado' && normalized === 'en') return 'Synthetic reminder recorded · not sent';
  if (text === 'Synthetic reminder recorded · not sent' && normalized === 'es') return 'Recordatorio ficticio registrado · no enviado';
  const signatureStepEs = text.match(/^(.+): firma ficticia registrada · no vinculante$/);
  const signatureStepEn = text.match(/^(.+): simulated signature recorded · non-binding$/);
  if (normalized === 'en' && signatureStepEs) return `${signatureStepEs[1]}: simulated signature recorded · non-binding`;
  if (normalized === 'es' && signatureStepEn) return `${signatureStepEn[1]}: firma ficticia registrada · no vinculante`;
  const photoActivityEs = text.match(/^(\d+) foto\(s\) listada\(s\) para revisión local · metadata únicamente$/);
  const photoActivityEn = text.match(/^(\d+) photo\(s\) listed for local review · metadata only$/);
  if (normalized === 'en' && photoActivityEs) return `${photoActivityEs[1]} photo(s) listed for local review · metadata only`;
  if (normalized === 'es' && photoActivityEn) return `${photoActivityEn[1]} foto(s) listada(s) para revisión local · metadata únicamente`;
  if (text === 'Registro sintético de versión añadido; archivo no almacenado' && normalized === 'en') return 'Synthetic version record added; file not stored';
  if (text === 'Synthetic version record added; file not stored' && normalized === 'es') return 'Registro sintético de versión añadido; archivo no almacenado';
  const calendarLabels = CALENDAR_TEXT_TRANSLATIONS[normalized];
  if (calendarLabels.has(text)) return calendarLabels.get(text);
  const dashboardLabels = DASHBOARD_TEXT_TRANSLATIONS[normalized];
  if (dashboardLabels.has(text)) return dashboardLabels.get(text);
  const emailWorkspaceLabels = EMAIL_WORKSPACE_TRANSLATIONS[normalized];
  if (emailWorkspaceLabels.has(text)) return emailWorkspaceLabels.get(text);
  const dashboardSummaryErrorEs = text.match(/^No se pudo cargar el resumen: ([\s\S]+)$/);
  const dashboardSummaryErrorEn = text.match(/^Could not load the summary: ([\s\S]+)$/);
  if (normalized === 'en' && dashboardSummaryErrorEs) return `Could not load the summary: ${dashboardSummaryErrorEs[1]}`;
  if (normalized === 'es' && dashboardSummaryErrorEn) return `No se pudo cargar el resumen: ${dashboardSummaryErrorEn[1]}`;
  const dashboardQueueErrorEs = text.match(/^No se pudo cargar la bandeja: ([\s\S]+)$/);
  const dashboardQueueErrorEn = text.match(/^Could not load the claims queue: ([\s\S]+)$/);
  if (normalized === 'en' && dashboardQueueErrorEs) return `Could not load the claims queue: ${dashboardQueueErrorEs[1]}`;
  if (normalized === 'es' && dashboardQueueErrorEn) return `No se pudo cargar la bandeja: ${dashboardQueueErrorEn[1]}`;
  const dashboardClaimsLoadedEs = text.match(/^(\d+) claim\(s\) cargado\(s\)( · hay más resultados)?\.$/);
  const dashboardClaimsLoadedEn = text.match(/^(\d+) claim\(s\) loaded( · more results available)?\.$/);
  if (normalized === 'en' && dashboardClaimsLoadedEs) return `${dashboardClaimsLoadedEs[1]} claim(s) loaded${dashboardClaimsLoadedEs[2] ? ' · more results available' : ''}.`;
  if (normalized === 'es' && dashboardClaimsLoadedEn) return `${dashboardClaimsLoadedEn[1]} claim(s) cargado(s)${dashboardClaimsLoadedEn[2] ? ' · hay más resultados' : ''}.`;
  const dashboardPriorityEs = text.match(/^([^·]+) · (low|normal|high|urgent|baja|alta|urgente)$/i);
  const dashboardPriorityEn = text.match(/^([^·]+) · (Low|Normal|High|Urgent)$/i);
  if (normalized === 'en' && dashboardPriorityEs) return `${dashboardPriorityEs[1]} · ${translateCalendarEnumLabel(dashboardPriorityEs[2], DASHBOARD_PRIORITY_LABELS, normalized)}`;
  if (normalized === 'es' && dashboardPriorityEn) return `${dashboardPriorityEn[1]} · ${translateCalendarEnumLabel(dashboardPriorityEn[2], DASHBOARD_PRIORITY_LABELS, normalized)}`;
  const dashboardStageEs = text.match(/^(?:([a-z_]+)|(Ingreso|Revisión|Cerrado)) · (Cerrado|Abierto)$/i);
  const dashboardStageEn = text.match(/^([a-z_]+) · (Closed|Open)$/i);
  if (normalized === 'en' && dashboardStageEs) return `${translateClaimDynamicLabel(dashboardStageEs[1] || dashboardStageEs[2], 'stage', normalized)} · ${translateClaimDynamicLabel(dashboardStageEs[3], 'status', normalized)}`;
  if (normalized === 'es' && dashboardStageEn) return `${translateClaimDynamicLabel(dashboardStageEn[1], 'stage', normalized)} · ${translateClaimDynamicLabel(dashboardStageEn[2], 'status', normalized)}`;
  const dashboardActivityResultEs = text.match(/^([\s\S]+) · (Correcto|Denegado|Falló)$/);
  const dashboardActivityResultEn = text.match(/^([\s\S]+) · (Succeeded|Denied|Failed)$/);
  if (normalized === 'en' && dashboardActivityResultEs) return `${dashboardActivityResultEs[1]} · ${translatePortalPreviewText(dashboardActivityResultEs[2], normalized)}`;
  if (normalized === 'es' && dashboardActivityResultEn) return `${dashboardActivityResultEn[1]} · ${translatePortalPreviewText(dashboardActivityResultEn[2], normalized)}`;
  const dashboardActivityObjectEs = text.match(/^Actividad de (claim|task|document|claim note|calendar event)$/);
  const dashboardActivityObjectEn = text.match(/^Activity for (claim|task|document|claim note|calendar event)$/);
  if (normalized === 'en' && dashboardActivityObjectEs) return `Activity for ${dashboardActivityObjectEs[1]}`;
  if (normalized === 'es' && dashboardActivityObjectEn) return `Actividad de ${{ claim: 'claim', task: 'tarea', document: 'documento', 'claim note': 'nota de claim', 'calendar event': 'cita' }[dashboardActivityObjectEn[1]]}`;
  const timezoneTitleEs = text.match(/^Zona horaria de la agencia: (.+)$/);
  const timezoneTitleEn = text.match(/^Agency time zone: (.+)$/);
  if (normalized === 'en' && timezoneTitleEs) return `Agency time zone: ${timezoneTitleEs[1]}`;
  if (normalized === 'es' && timezoneTitleEn) return `Zona horaria de la agencia: ${timezoneTitleEn[1]}`;
  const persistedEventsEs = text.match(/^Eventos persistidos en (.+), asociados opcionalmente a un claim\.$/);
  const persistedEventsEn = text.match(/^Events saved in (.+), optionally associated with a claim\.$/);
  if (normalized === 'en' && persistedEventsEs) return `Events saved in ${persistedEventsEs[1]}, optionally associated with a claim.`;
  if (normalized === 'es' && persistedEventsEn) return `Eventos persistidos en ${persistedEventsEn[1]}, asociados opcionalmente a un claim.`;
  const emptyEventsEs = text.match(/^No hay citas ni recordatorios para (este día|esta semana|este mes)\.$/);
  const emptyEventsEn = text.match(/^No appointments or reminders for (this day|this week|this month)\.$/);
  if (normalized === 'en' && emptyEventsEs) return `No appointments or reminders for ${{ 'este día': 'this day', 'esta semana': 'this week', 'este mes': 'this month' }[emptyEventsEs[1]]}.`;
  if (normalized === 'es' && emptyEventsEn) return `No hay citas ni recordatorios para ${{ 'this day': 'este día', 'this week': 'esta semana', 'this month': 'este mes' }[emptyEventsEn[1]]}.`;
  const calendarEventCountEs = text.match(/^(\d+) evento\(s\) persistidos · API local · rol (.+)\.$/);
  const calendarEventCountEn = text.match(/^(\d+) saved event\(s\) · Local API · role (.+)\.$/);
  if (normalized === 'en' && calendarEventCountEs) return `${calendarEventCountEs[1]} saved event(s) · Local API · role ${calendarEventCountEs[2]}.`;
  if (normalized === 'es' && calendarEventCountEn) return `${calendarEventCountEn[1]} evento(s) persistidos · API local · rol ${calendarEventCountEn[2]}.`;
  const eventRow = text.match(/^(appointment|inspection|call|meeting|reminder|cita|inspección|llamada|reunión|recordatorio) · (.+) · (scheduled|completed|cancelled|canceled|programado|completado|cancelado) · ([\s\S]*)$/i);
  if (eventRow) {
    const type = translateCalendarEnumLabel(eventRow[1], CALENDAR_EVENT_TYPE_LABELS, normalized);
    const status = translateCalendarEnumLabel(eventRow[3], CALENDAR_EVENT_STATUS_LABELS, normalized);
    if (type !== eventRow[1] || status !== eventRow[3]) return `${type} · ${eventRow[2]} · ${status} · ${eventRow[4]}`;
  }
  const claimEventEs = text.match(/^Claim (.+) · (water|mold|wind|hurricane|fire|other|intake|review|closed|open|activo|active)$/i);
  const claimEventEn = text.match(/^Claim (.+) · (Water|Mold|Wind|Hurricane|Fire|Other|Intake|Review|Closed|Open|Active)$/i);
  if (claimEventEs || claimEventEn) {
    const match = claimEventEs || claimEventEn;
    const lossType = translateClaimDynamicLabel(match[2], 'lossType', normalized);
    const stage = translateClaimDynamicLabel(match[2], 'stage', normalized);
    const status = translateClaimDynamicLabel(match[2], 'status', normalized);
    const type = lossType !== match[2] ? lossType : stage !== match[2] ? stage : status !== match[2] ? status
      : ({ es: { active: 'Activo', activo: 'Activo' }, en: { active: 'Active', activo: 'Active' } })[normalized][match[2].toLowerCase()] || match[2];
    return `Claim ${match[1]} · ${type}`;
  }
  const calendarParentsEs = text.match(/^Fechas de agencia · (.+) · permisos aplicados por tarea y su claim o cliente\.$/);
  const calendarParentsEn = text.match(/^Agency dates · (.+) · permissions applied per task and its claim or client\.$/);
  if (normalized === 'en' && calendarParentsEs) return `Agency dates · ${calendarParentsEs[1]} · permissions applied per task and its claim or client.`;
  if (normalized === 'es' && calendarParentsEn) return `Fechas de agencia · ${calendarParentsEn[1]} · permisos aplicados por tarea y su claim o cliente.`;
  const calendarRangeEs = text.match(/^Fechas de agencia · (.+) · permisos aplicados por tarea y claim\.$/);
  const calendarRangeEn = text.match(/^Agency dates · (.+) · permissions applied per task and claim\.$/);
  if (normalized === 'en' && calendarRangeEs) return `Agency dates · ${calendarRangeEs[1]} · permissions applied per task and claim.`;
  if (normalized === 'es' && calendarRangeEn) return `Fechas de agencia · ${calendarRangeEn[1]} · permisos aplicados por tarea y claim.`;
  const timezoneSavedEs = text.match(/^Zona de agencia guardada: (.+)\.$/);
  const timezoneSavedEn = text.match(/^Agency time zone saved: (.+)\.$/);
  if (normalized === 'en' && timezoneSavedEs) return `Agency time zone saved: ${timezoneSavedEs[1]}.`;
  if (normalized === 'es' && timezoneSavedEn) return `Zona de agencia guardada: ${timezoneSavedEn[1]}.`;
  const calendarFieldEs = text.match(/^(Inicio|Fin) · (.+)$/);
  const calendarFieldEn = text.match(/^(Start|End) · (.+)$/);
  if (normalized === 'en' && calendarFieldEs) return `${calendarFieldEs[1] === 'Inicio' ? 'Start' : 'End'} · ${calendarFieldEs[2]}`;
  if (normalized === 'es' && calendarFieldEn) return `${calendarFieldEn[1] === 'Start' ? 'Inicio' : 'Fin'} · ${calendarFieldEn[2]}`;
  const currentAssigneeEs = text.match(/^Responsable actual · (.+)$/);
  const currentAssigneeEn = text.match(/^Current assignee · (.+)$/);
  if (normalized === 'en' && currentAssigneeEs) return `Current assignee · ${currentAssigneeEs[1]}`;
  if (normalized === 'es' && currentAssigneeEn) return `Responsable actual · ${currentAssigneeEn[1]}`;
  const overdueTaskEs = text.match(/^Vencida · (.+)$/);
  const overdueTaskEn = text.match(/^Overdue · (.+)$/);
  if (normalized === 'en' && overdueTaskEs) return `Overdue · ${overdueTaskEs[1]}`;
  if (normalized === 'es' && overdueTaskEn) return `Vencida · ${overdueTaskEn[1]}`;
  const appointmentResponses = [
    {
      source: /^La cita quedó programada para: (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) \(([^()]+)\)\.(?: Ubicación: ([\s\S]*?)\.)? Calendario interno de la agencia; no se envió ninguna notificación externa\.$/,
      target: (date, zone, location) => `The agency scheduled the appointment for: ${date} (${zone}).${location ? ` Location: ${location}.` : ''} Agency calendar only; no external notification was sent.`,
    },
    {
      source: /^La agencia actualizó la cita\. Nuevo horario local: (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) \(([^()]+)\)\.(?: Ubicación: ([\s\S]*?)\.)? Calendario interno de la agencia; no se envió ninguna notificación externa\.$/,
      target: (date, zone, location) => `The agency updated the appointment. New local time: ${date} (${zone}).${location ? ` Location: ${location}.` : ''} Agency calendar only; no external notification was sent.`,
    },
    {
      source: /^The agency scheduled the appointment for: (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) \(([^()]+)\)\.(?: Location: ([\s\S]*?)\.)? Agency calendar only; no external notification was sent\.$/,
      target: (date, zone, location) => `La cita quedó programada para: ${date} (${zone}).${location ? ` Ubicación: ${location}.` : ''} Calendario interno de la agencia; no se envió ninguna notificación externa.`,
    },
    {
      source: /^The agency updated the appointment\. New local time: (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) \(([^()]+)\)\.(?: Location: ([\s\S]*?)\.)? Agency calendar only; no external notification was sent\.$/,
      target: (date, zone, location) => `La agencia actualizó la cita. Nuevo horario local: ${date} (${zone}).${location ? ` Ubicación: ${location}.` : ''} Calendario interno de la agencia; no se envió ninguna notificación externa.`,
    },
  ];
  for (const { source, target } of appointmentResponses) {
    const match = text.match(source);
    if (match) return target(match[1], match[2], match[3] || '');
  }
  if (normalized === 'en' && text === 'La cita fue cancelada por la agencia. Si necesitas otro horario, envía una nueva solicitud desde el portal. No se envió ninguna notificación externa.') {
    return 'The agency canceled the appointment. If you need a different time, submit a new request through the portal. No external notification was sent.';
  }
  if (normalized === 'es' && text === 'The agency canceled the appointment. If you need a different time, submit a new request through the portal. No external notification was sent.') {
    return 'La cita fue cancelada por la agencia. Si necesitas otro horario, envía una nueva solicitud desde el portal. No se envió ninguna notificación externa.';
  }
  const reportSummaryEs = text.match(/^(?:Snapshot ficticio|Resumen sintético) · (\d+) claims · (Last 30 days|Last 90 days|Year to date|Últimos 30 días|Últimos 90 días|Año hasta la fecha) · (All adjusters|Todos los ajustadores|[^·]+) · (All claim types|Todos los tipos de claim|Water|Wind|Fire|Agua|Viento|Incendio) · (Florida \+ Georgia|Florida y Georgia|Florida|Georgia)$/);
  const reportSummaryEn = text.match(/^Synthetic snapshot · (\d+) claims · (Last 30 days|Last 90 days|Year to date) · (All adjusters|[^·]+) · (All claim types|Water|Wind|Fire) · (Florida \+ Georgia|Florida|Georgia)$/);
  if (reportSummaryEs && normalized === 'en') {
    const [, count, period, adjuster, type, region] = reportSummaryEs;
    const periodEn = ({ 'Últimos 30 días': 'Last 30 days', 'Últimos 90 días': 'Last 90 days', 'Año hasta la fecha': 'Year to date' })[period] || period;
    const adjusterEn = adjuster === 'Todos los ajustadores' ? 'All adjusters' : adjuster;
    const typeEn = ({ 'Todos los tipos de claim': 'All claim types', Agua: 'Water', Viento: 'Wind', Incendio: 'Fire' })[type] || type;
    const regionEn = region === 'Florida y Georgia' ? 'Florida + Georgia' : region;
    return `Synthetic snapshot · ${count} claims · ${periodEn} · ${adjusterEn} · ${typeEn} · ${regionEn}`;
  }
  if (reportSummaryEs && normalized === 'es') {
    const [, count, period, adjuster, type, region] = reportSummaryEs;
    const periodEs = ({ 'Last 30 days': 'Últimos 30 días', 'Last 90 days': 'Últimos 90 días', 'Year to date': 'Año hasta la fecha' })[period] || period;
    const adjusterEs = adjuster === 'All adjusters' ? 'Todos los ajustadores' : adjuster;
    const typeEs = ({ 'All claim types': 'Todos los tipos de claim', Water: 'Agua', Wind: 'Viento', Fire: 'Incendio' })[type] || type;
    const regionEs = region === 'Florida + Georgia' ? 'Florida y Georgia' : region;
    return `Resumen sintético · ${count} claims · ${periodEs} · ${adjusterEs} · ${typeEs} · ${regionEs}`;
  }
  if (reportSummaryEn && normalized === 'es') {
    const [, count, period, adjuster, type, region] = reportSummaryEn;
    const periodEs = ({ 'Last 30 days': 'Últimos 30 días', 'Last 90 days': 'Últimos 90 días', 'Year to date': 'Año hasta la fecha' })[period];
    const adjusterEs = adjuster === 'All adjusters' ? 'Todos los ajustadores' : adjuster;
    const typeEs = ({ 'All claim types': 'Todos los tipos de claim', Water: 'Agua', Wind: 'Viento', Fire: 'Incendio' })[type] || type;
    const regionEs = region === 'Florida + Georgia' ? 'Florida y Georgia' : region;
    return `Resumen sintético · ${count} claims · ${periodEs} · ${adjusterEs} · ${typeEs} · ${regionEs}`;
  }
  const exportRows = normalized === 'en'
    ? [
        [/^Claims CSV · (\d+) filas · (.+)$/, (_m, count, date) => `Claims CSV · ${count} rows · ${date}`],
        [/^((?:Disponible hasta|Revocada|Vencida)) (.+) · ([\d.]+) KB · ID ([A-Za-z0-9-]+)$/, (_m, status, date, size, id) => `${({ 'Disponible hasta': 'Available until', Revocada: 'Revoked', Vencida: 'Expired' })[status]} ${date} · ${size} KB · ID ${id}`],
        [/^Exportación (en cola|procesándose|completada · archivo no disponible|lista|requiere reintento|cancelada) · ([A-Za-z0-9-]+)$/, (_m, status, id) => `Export ${({ 'en cola': 'queued', procesándose: 'processing', 'completada · archivo no disponible': 'completed · file unavailable', lista: 'ready', 'requiere reintento': 'retry required', cancelada: 'canceled' })[status]} · ${id}`],
        [/^Actualizada (.+) · intentos (\d+)(?: · ([A-Za-z0-9_-]+))?(?: · El historial del job se conserva; el archivo no está disponible\.)? · servicios externos: no$/, (_m, date, attempts, code) => `Updated ${date} · attempts ${attempts}${code ? ` · ${code}` : ''}${text.includes('El historial del job se conserva; el archivo no está disponible.') ? ' · job history is retained; the file is unavailable.' : ''} · external services: no`],
        [/^(\d+) exportación\(es\) reciente\(s\) · almacenamiento privado del demo local\.$/, (_m, count) => `${count} recent export(s) · private local demo storage.`],
        [/^(\d+) solicitud\(es\) de esta cuenta demo\.$/, (_m, count) => `${count} request(s) from this demo account.`],
        [/^No se pudo cargar la lista de responsables: (.*)$/, (_m, error) => `Could not load the assignee list: ${error}`],
        [/^No se pudo cargar la lista: (.*)$/, (_m, error) => `Could not load the list: ${error}`],
        [/^No se pudo cargar la cola: (.*)$/, (_m, error) => `Could not load the queue: ${error}`],
        [/^No se pudo crear el job local: (.*)$/, (_m, error) => `Could not create the local job: ${error}`],
        [/^No se pudo cancelar: (.*)$/, (_m, error) => `Could not cancel: ${error}`],
        [/^No se pudo descargar: (.*)$/, (_m, error) => `Could not download: ${error}`],
        [/^No se pudo revocar: (.*)$/, (_m, error) => `Could not revoke: ${error}`],
        [/^¿Revocar la exportación ([A-Za-z0-9-]+)\? Dejará de poder descargarse; los bytes se eliminarán tras el periodo de retención\.$/, (_m, id) => `Revoke export ${id}? It will no longer be downloadable; the bytes will be deleted after the retention period.`],
      ]
    : [
        [/^Claims CSV · (\d+) rows · (.+)$/, (_m, count, date) => `Claims CSV · ${count} filas · ${date}`],
        [/^(Available until|Revoked|Expired) (.+) · ([\d.]+) KB · ID ([A-Za-z0-9-]+)$/, (_m, status, date, size, id) => `${({ 'Available until': 'Disponible hasta', Revoked: 'Revocada', Expired: 'Vencida' })[status]} ${date} · ${size} KB · ID ${id}`],
        [/^Export (queued|processing|completed · file unavailable|ready|retry required|canceled) · ([A-Za-z0-9-]+)$/, (_m, status, id) => `Exportación ${{ queued: 'en cola', processing: 'procesándose', 'completed · file unavailable': 'completada · archivo no disponible', ready: 'lista', 'retry required': 'requiere reintento', canceled: 'cancelada' }[status]} · ${id}`],
        [/^Updated (.+) · attempts (\d+)(?: · ([A-Za-z0-9_-]+))?(?: · job history is retained; the file is unavailable\.)? · external services: no$/, (_m, date, attempts, code) => `Actualizada ${date} · intentos ${attempts}${code ? ` · ${code}` : ''}${text.includes('job history is retained; the file is unavailable.') ? ' · El historial del job se conserva; el archivo no está disponible.' : ''} · servicios externos: no`],
        [/^(\d+) recent export\(s\) · private local demo storage\.$/, (_m, count) => `${count} exportación(es) reciente(s) · almacenamiento privado del demo local.`],
        [/^(\d+) request\(s\) from this demo account\.$/, (_m, count) => `${count} solicitud(es) de esta cuenta demo.`],
        [/^Could not load the assignee list: (.*)$/, (_m, error) => `No se pudo cargar la lista de responsables: ${error}`],
        [/^Could not load the list: (.*)$/, (_m, error) => `No se pudo cargar la lista: ${error}`],
        [/^Could not load the queue: (.*)$/, (_m, error) => `No se pudo cargar la cola: ${error}`],
        [/^Could not create the local job: (.*)$/, (_m, error) => `No se pudo crear el job local: ${error}`],
        [/^Could not cancel: (.*)$/, (_m, error) => `No se pudo cancelar: ${error}`],
        [/^Could not download: (.*)$/, (_m, error) => `No se pudo descargar: ${error}`],
        [/^Could not revoke: (.*)$/, (_m, error) => `No se pudo revocar: ${error}`],
        [/^Revoke export ([A-Za-z0-9-]+)\? It will no longer be downloadable; the bytes will be deleted after the retention period\.$/, (_m, id) => `¿Revocar la exportación ${id}? Dejará de poder descargarse; los bytes se eliminarán tras el periodo de retención.`],
      ];
  for (const [pattern, render] of exportRows) {
    const match = text.match(pattern);
    if (match) return render(...match);
  }
  if (normalized === 'en') {
    const inboxCount = text.match(/^· (\d+) mensajes demo(?: · (\d+) sin leer)?$/);
    if (inboxCount) return `· ${inboxCount[1]} demo message${inboxCount[1] === '1' ? '' : 's'}${inboxCount[2] ? ` · ${inboxCount[2]} unread` : ''}`;
    const unreadCount = text.match(/^· (\d+) sin leer$/);
    if (unreadCount) return `· ${unreadCount[1]} unread`;
    const loadedDrafts = text.match(/^Borradores de email cargados: (\d+) · datos sintéticos$/);
    if (loadedDrafts) return `Email drafts loaded: ${loadedDrafts[1]} · synthetic data`;
    const emailLoadError = text.match(/^No se completó la carga:\s*(.*)$/);
    if (emailLoadError) return `Loading did not complete: ${emailLoadError[1]}`;
    const exportError = text.match(/^No se pudo exportar el reporte:\s*(.*)$/);
    if (exportError) return `Could not export the report: ${exportError[1]}`;
  } else {
    const exportError = text.match(/^Could not export the report:\s*(.*)$/);
    if (exportError) return `No se pudo exportar el reporte: ${exportError[1]}`;
  }
  const localApiStatusEs = text.match(/^La API local respondió con estado (desconocido|\d+)\.$/);
  const localApiStatusEn = text.match(/^Local API responded with status (unknown|\d+)\.$/);
  if (localApiStatusEs && normalized === 'en') return `Local API responded with status ${localApiStatusEs[1] === 'desconocido' ? 'unknown' : localApiStatusEs[1]}.`;
  if (localApiStatusEn && normalized === 'es') return `La API local respondió con estado ${localApiStatusEn[1] === 'unknown' ? 'desconocido' : localApiStatusEn[1]}.`;
  const demoPhotoLimitEs = text.match(/^El máximo para esta vista demo es (\d+) imágenes\.$/);
  const demoPhotoLimitEn = text.match(/^The maximum for this demo view is (\d+) images\.$/);
  if (demoPhotoLimitEs && normalized === 'en') return `The maximum for this demo view is ${demoPhotoLimitEs[1]} images.`;
  if (demoPhotoLimitEn && normalized === 'es') return `El máximo para esta vista demo es ${demoPhotoLimitEn[1]} imágenes.`;
  const demoAppointmentReasonEs = text.match(/^Explica el cambio con entre 1 y (\d+) caracteres\.$/);
  const demoAppointmentReasonEn = text.match(/^Explain the change in 1 to (\d+) characters\.$/);
  if (demoAppointmentReasonEs && normalized === 'en') return `Explain the change in 1 to ${demoAppointmentReasonEs[1]} characters.`;
  if (demoAppointmentReasonEn && normalized === 'es') return `Explica el cambio con entre 1 y ${demoAppointmentReasonEn[1]} caracteres.`;
  const demoPhotoTitleEs = text.match(/^Foto (\d+) · (revisión pendiente|revisada · metadatos)$/);
  const demoPhotoTitleEn = text.match(/^Photo (\d+) · (review pending|reviewed · metadata only)$/);
  if (demoPhotoTitleEs && normalized === 'en') return `Photo ${demoPhotoTitleEs[1]} · ${demoPhotoTitleEs[2] === 'revisión pendiente' ? 'review pending' : 'reviewed · metadata only'}`;
  if (demoPhotoTitleEn && normalized === 'es') return `Foto ${demoPhotoTitleEn[1]} · ${demoPhotoTitleEn[2] === 'review pending' ? 'revisión pendiente' : 'revisada · metadatos'}`;
  const demoPhotoEventEs = text.match(/^(\d+) foto\(s\) recibida\(s\) · demo$/);
  const demoPhotoEventEn = text.match(/^(\d+) photo\(s\) received · demo$/);
  if (demoPhotoEventEs && normalized === 'en') return `${demoPhotoEventEs[1]} photo(s) received · demo`;
  if (demoPhotoEventEn && normalized === 'es') return `${demoPhotoEventEn[1]} foto(s) recibida(s) · demo`;
  const templateHttpEs = text.match(/^No se pudo completar la operación del template \(HTTP (\d{3})\)\.$/);
  const templateHttpEn = text.match(/^The template operation could not be completed \(HTTP (\d{3})\)\.$/);
  if (templateHttpEs && normalized === 'en') return `The template operation could not be completed (HTTP ${templateHttpEs[1]}).`;
  if (templateHttpEn && normalized === 'es') return `No se pudo completar la operación del template (HTTP ${templateHttpEn[1]}).`;
  const artifactHttpEs = text.match(/^No se pudo generar el artefacto \(HTTP (\d{3})\)\.$/);
  const artifactHttpEn = text.match(/^The artifact could not be generated \(HTTP (\d{3})\)\.$/);
  if (artifactHttpEs && normalized === 'en') return `The artifact could not be generated (HTTP ${artifactHttpEs[1]}).`;
  if (artifactHttpEn && normalized === 'es') return `No se pudo generar el artefacto (HTTP ${artifactHttpEn[1]}).`;
  const workflowSummaryEs = text.match(/^(\d+) fases · (\d+) transiciones · inicio: (.+?)( · versión inmutable)?$/);
  const workflowSummaryEn = text.match(/^(\d+) stages · (\d+) transitions · initial: (.+?)( · immutable version)?$/);
  if (workflowSummaryEs && normalized === 'en') return `${workflowSummaryEs[1]} stages · ${workflowSummaryEs[2]} transitions · initial: ${workflowSummaryEs[3]}${workflowSummaryEs[4] ? ' · immutable version' : ''}`;
  if (workflowSummaryEn && normalized === 'es') return `${workflowSummaryEn[1]} fases · ${workflowSummaryEn[2]} transiciones · inicio: ${workflowSummaryEn[3]}${workflowSummaryEn[4] ? ' · versión inmutable' : ''}`;
  const automationFieldEs = text.match(/^El campo “(.*)” no corresponde al evento\.$/);
  const automationFieldEn = text.match(/^The field “(.*)” does not belong to this event\.$/);
  if (automationFieldEs && normalized === 'en') return `The field “${automationFieldEs[1] === '(vacío)' ? '(empty)' : automationFieldEs[1]}” does not belong to this event.`;
  if (automationFieldEn && normalized === 'es') return `El campo “${automationFieldEn[1] === '(empty)' ? '(vacío)' : automationFieldEn[1]}” no corresponde al evento.`;
  const workflowKeyEs = text.match(/^La clave “([^”]*)” debe comenzar con minúscula y usar solo letras, números, guion o guion bajo \(máx\. 40\)\.$/);
  const workflowKeyEn = text.match(/^The key “([^”]*)” must start with a lowercase letter and use only letters, numbers, hyphens, or underscores \(max 40\)\.$/);
  if (workflowKeyEs && normalized === 'en') return `The key “${workflowKeyEs[1] === '(vacía)' ? '(empty)' : workflowKeyEs[1]}” must start with a lowercase letter and use only letters, numbers, hyphens, or underscores (max 40).`;
  if (workflowKeyEn && normalized === 'es') return `La clave “${workflowKeyEn[1] === '(empty)' ? '(vacía)' : workflowKeyEn[1]}” debe comenzar con minúscula y usar solo letras, números, guion o guion bajo (máx. 40).`;
  const repeatedStageKeyEs = text.match(/^La clave “([^”]+)” está repetida; cada fase necesita una clave única\.$/);
  const repeatedStageKeyEn = text.match(/^The key “([^”]+)” is repeated; each stage needs a unique key\.$/);
  if (repeatedStageKeyEs && normalized === 'en') return `The key “${repeatedStageKeyEs[1]}” is repeated; each stage needs a unique key.`;
  if (repeatedStageKeyEn && normalized === 'es') return `La clave “${repeatedStageKeyEn[1]}” está repetida; cada fase necesita una clave única.`;
  const missingInitialEs = text.match(/^La fase inicial “([^”]+)” no aparece en la lista de fases\.$/);
  const missingInitialEn = text.match(/^Initial stage “([^”]+)” is not in the stage list\.$/);
  if (missingInitialEs && normalized === 'en') return `Initial stage “${missingInitialEs[1]}” is not in the stage list.`;
  if (missingInitialEn && normalized === 'es') return `La fase inicial “${missingInitialEn[1]}” no aparece en la lista de fases.`;
  const missingStageEs = text.match(/^La fase de (origen|destino) “([^”]*)” no existe; revisa la columna “(desde|hacia)”\.$/);
  const missingStageEn = text.match(/^The (source|destination) stage “([^”]*)” does not exist; check the “(from|to)” column\.$/);
  if (missingStageEs && normalized === 'en') return `The ${missingStageEs[1] === 'origen' ? 'source' : 'destination'} stage “${missingStageEs[2] === '(vacía)' ? '(empty)' : missingStageEs[2]}” does not exist; check the “${missingStageEs[3] === 'desde' ? 'from' : 'to'}” column.`;
  if (missingStageEn && normalized === 'es') return `La fase de ${missingStageEn[1] === 'source' ? 'origen' : 'destino'} “${missingStageEn[2] === '(empty)' ? '(vacía)' : missingStageEn[2]}” no existe; revisa la columna “${missingStageEn[3] === 'from' ? 'desde' : 'hacia'}”.`;
  const invalidDocTypeEs = text.match(/^El tipo de documento “([^”]+)” no es una clave válida\.$/);
  const invalidDocTypeEn = text.match(/^Document type “([^”]+)” is not a valid key\.$/);
  if (invalidDocTypeEs && normalized === 'en') return `Document type “${invalidDocTypeEs[1]}” is not a valid key.`;
  if (invalidDocTypeEn && normalized === 'es') return `El tipo de documento “${invalidDocTypeEn[1]}” no es una clave válida.`;
  const staffEntityNames = [
    ['vista de clientes', 'client view', 'La'],
    ['nota', 'note', 'La'], ['tarea', 'task', 'La'], ['cita', 'appointment', 'La'],
    ['propiedad', 'property', 'La'], ['titular de póliza', 'policyholder', 'El'],
    ['cliente', 'client', 'El'], ['hipoteca', 'mortgage', 'La'], ['documento', 'document', 'El'],
    ['campo configurable', 'custom field', 'El'], ['permisos de rol', 'role permissions', 'Los'],
    ['política de acceso', 'access policy', 'La'], ['perfil de agencia', 'agency profile', 'El'],
    ['vista de claims', 'claim view', 'La'],
    ['claim', 'claim', 'El'],
  ];
  const translateStaffEntity = (label, direction) => {
    if (direction === 'en') {
      const entry = staffEntityNames.find(([spanish]) => label === spanish || label.startsWith(`${spanish} `));
      return entry ? `${entry[1]}${label.slice(entry[0].length)}` : translatePortalPreviewText(label, 'en');
    }
    const entry = staffEntityNames.find(([, english]) => label === english || label.startsWith(`${english} `));
    return entry ? `${entry[0]}${label.slice(entry[1].length)}` : translatePortalPreviewText(label, 'es');
  };
  const spanishDocumentCount = text.match(/^(\d+) documento\(s\) visible\(s\) · (.+) · datos sintéticos\.$/);
  if (spanishDocumentCount && normalized === 'en') return `${spanishDocumentCount[1]} visible document(s) · ${spanishDocumentCount[2]} · synthetic data.`;
  const englishDocumentCount = text.match(/^(\d+) visible document\(s\) · (.+) · synthetic data\.$/);
  if (englishDocumentCount && normalized === 'es') return `${englishDocumentCount[1]} documento(s) visible(s) · ${englishDocumentCount[2]} · datos sintéticos.`;
  const spanishActivityCount = text.match(/^(\d+) evento\(s\) visible\(s\) · localStorage demo\.$/);
  if (spanishActivityCount && normalized === 'en') return `${spanishActivityCount[1]} visible event(s) · localStorage demo.`;
  const englishActivityCount = text.match(/^(\d+) visible event\(s\) · localStorage demo\.$/);
  if (englishActivityCount && normalized === 'es') return `${englishActivityCount[1]} evento(s) visible(s) · localStorage demo.`;
  const spanishApprovalCount = text.match(/^(\d+) propuesta\(s\) persistidas · agencia local · rol (.+)\.$/);
  if (spanishApprovalCount && normalized === 'en') return `${spanishApprovalCount[1]} persisted proposal(s) · local agency · role ${spanishApprovalCount[2]}.`;
  const englishApprovalCount = text.match(/^(\d+) persisted proposal\(s\) · local agency · role (.+)\.$/);
  if (englishApprovalCount && normalized === 'es') return `${englishApprovalCount[1]} propuesta(s) persistidas · agencia local · rol ${englishApprovalCount[2]}.`;
  if (text === 'Cola local · demo' && normalized === 'en') return 'Local queue · demo';
  if (text === 'Local queue · demo' && normalized === 'es') return 'Cola local · demo';
  const spanishApprovalQueueCount = text.match(/^(\d+) mostradas · demo local$/);
  if (spanishApprovalQueueCount && normalized === 'en') return `${spanishApprovalQueueCount[1]} shown · local demo`;
  const englishApprovalQueueCount = text.match(/^(\d+) shown · local demo$/);
  if (englishApprovalQueueCount && normalized === 'es') return `${englishApprovalQueueCount[1]} mostradas · demo local`;
  const spanishPortalRequestCount = text.match(/^(\d+) solicitud\(es\) cargadas( · hay más)? · solo datos sintéticos$/);
  if (spanishPortalRequestCount && normalized === 'en') return `${spanishPortalRequestCount[1]} request(s) loaded${spanishPortalRequestCount[2] ? ' · more available' : ''} · synthetic data only`;
  const englishPortalRequestCount = text.match(/^(\d+) request\(s\) loaded( · more available)? · synthetic data only$/);
  if (englishPortalRequestCount && normalized === 'es') return `${englishPortalRequestCount[1]} solicitud(es) cargadas${englishPortalRequestCount[2] ? ' · hay más' : ''} · solo datos sintéticos`;
  const supportStatusEnglish = { open: 'Open · support', waiting_agency: 'Waiting agency', waiting_customer: 'Waiting customer', resolved: 'Resolved', closed: 'Closed' };
  const supportPriorityEnglish = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
  const supportStatusSpanish = { open: 'Abierto · soporte', waiting_agency: 'Esperando a la agencia', waiting_customer: 'Pendiente de respuesta del cliente', resolved: 'Resuelto', closed: 'Cerrado' };
  const supportPrioritySpanish = { low: 'Baja', normal: 'Normal', high: 'Alta', urgent: 'Urgente' };
  const supportDetailsSpanish = text.match(/^(Claim ([A-Z0-9-]+)|Sin claim asociado) · (Abierto · soporte|Esperando a la agencia|Pendiente de respuesta del cliente|Resuelto|Cerrado) · Prioridad (Baja|Normal|Alta|Urgente) · (Responsable: tú|Responsable: miembro de agencia|Sin responsable)$/);
  const supportDetailsEnglish = text.match(/^(Claim ([A-Z0-9-]+)|No linked claim) · (Open · support|Waiting agency|Waiting customer|Resolved|Closed) · Priority (Low|Normal|High|Urgent) · (Assigned to you|Assigned to agency member|No assignee)$/);
  if (supportDetailsSpanish && normalized === 'en') {
    const [, claim, claimId, status, priority, owner] = supportDetailsSpanish;
    const claimText = claimId ? `Claim ${claimId}` : 'No linked claim';
    const ownerText = owner === 'Responsable: tú' ? 'Assigned to you' : owner === 'Responsable: miembro de agencia' ? 'Assigned to agency member' : 'No assignee';
    const statusKey = { 'Abierto · soporte': 'open', 'Esperando a la agencia': 'waiting_agency', 'Pendiente de respuesta del cliente': 'waiting_customer', Resuelto: 'resolved', Cerrado: 'closed' }[status];
    const priorityKey = { Baja: 'low', Normal: 'normal', Alta: 'high', Urgente: 'urgent' }[priority];
    return `${claimText} · ${supportStatusEnglish[statusKey]} · Priority ${supportPriorityEnglish[priorityKey]} · ${ownerText}`;
  }
  if (supportDetailsEnglish && normalized === 'es') {
    const [, claim, claimId, status, priority, owner] = supportDetailsEnglish;
    const claimText = claimId ? `Claim ${claimId}` : 'Sin claim asociado';
    const ownerText = owner === 'Assigned to you' ? 'Responsable: tú' : owner === 'Assigned to agency member' ? 'Responsable: miembro de agencia' : 'Sin responsable';
    const statusKey = status === 'Open · support' ? 'open' : status.toLowerCase().replaceAll(' ', '_');
    return `${claimText} · ${supportStatusSpanish[statusKey]} · Prioridad ${supportPrioritySpanish[priority.toLowerCase()]} · ${ownerText}`;
  }
  const spanishRoleCapabilityCount = text.match(/^(\d+) permisos seleccionados · versión (\d+) · actualizado (.+)$/);
  if (spanishRoleCapabilityCount && normalized === 'en') return `${spanishRoleCapabilityCount[1]} permissions selected · version ${spanishRoleCapabilityCount[2]} · updated ${spanishRoleCapabilityCount[3]}`;
  const englishRoleCapabilityCount = text.match(/^(\d+) permissions selected · version (\d+) · updated (.+)$/);
  if (englishRoleCapabilityCount && normalized === 'es') return `${englishRoleCapabilityCount[1]} permisos seleccionados · versión ${englishRoleCapabilityCount[2]} · actualizado ${englishRoleCapabilityCount[3]}`;
  const spanishCapabilityHistoryTitle = text.match(/^Historial de (adjuster|assistant|accounting)$/);
  if (spanishCapabilityHistoryTitle && normalized === 'en') return `History for ${spanishCapabilityHistoryTitle[1]}`;
  const englishCapabilityHistoryTitle = text.match(/^History for (adjuster|assistant|accounting)$/);
  if (englishCapabilityHistoryTitle && normalized === 'es') return `Historial de ${englishCapabilityHistoryTitle[1]}`;
  const spanishCapabilityVersion = text.match(/^Versión (\d+) · (\d+) permisos$/);
  if (spanishCapabilityVersion && normalized === 'en') return `Version ${spanishCapabilityVersion[1]} · ${spanishCapabilityVersion[2]} permissions`;
  const englishCapabilityVersion = text.match(/^Version (\d+) · (\d+) permissions$/);
  if (englishCapabilityVersion && normalized === 'es') return `Versión ${englishCapabilityVersion[1]} · ${englishCapabilityVersion[2]} permisos`;
  const spanishCapabilitySavePrompt = text.match(/^Guardar permisos de (adjuster|assistant|accounting) en esta agencia\?\n\nAgregar: (.*)\nQuitar: (.*)\n\nEl servidor aplicará la nueva política a las siguientes solicitudes\.$/);
  if (spanishCapabilitySavePrompt && normalized === 'en') {
    const [, role, added, removed] = spanishCapabilitySavePrompt;
    return `Save permissions for ${role} in this agency?\n\nAdd: ${added === 'ninguno' ? 'none' : added}\nRemove: ${removed === 'ninguno' ? 'none' : removed}\n\nThe server will apply the new policy to subsequent requests.`;
  }
  const englishCapabilitySavePrompt = text.match(/^Save permissions for (adjuster|assistant|accounting) in this agency\?\n\nAdd: (.*)\nRemove: (.*)\n\nThe server will apply the new policy to subsequent requests\.$/);
  if (englishCapabilitySavePrompt && normalized === 'es') {
    const [, role, added, removed] = englishCapabilitySavePrompt;
    return `Guardar permisos de ${role} en esta agencia?\n\nAgregar: ${added === 'none' ? 'ninguno' : added}\nQuitar: ${removed === 'none' ? 'ninguno' : removed}\n\nEl servidor aplicará la nueva política a las siguientes solicitudes.`;
  }
  const spanishCapabilityRestorePrompt = text.match(/^Restaurar la versión (\d+) de permisos para (adjuster|assistant|accounting)\? Se guardará como un cambio nuevo y auditado; la versión actual no se elimina\.$/);
  if (spanishCapabilityRestorePrompt && normalized === 'en') return `Restore permission version ${spanishCapabilityRestorePrompt[1]} for ${spanishCapabilityRestorePrompt[2]}? This will be saved as a new audited change; the current version will remain.`;
  const englishCapabilityRestorePrompt = text.match(/^Restore permission version (\d+) for (adjuster|assistant|accounting)\? This will be saved as a new audited change; the current version will remain\.$/);
  if (englishCapabilityRestorePrompt && normalized === 'es') return `Restaurar la versión ${englishCapabilityRestorePrompt[1]} de permisos para ${englishCapabilityRestorePrompt[2]}? Se guardará como un cambio nuevo y auditado; la versión actual no se elimina.`;
  const spanishCapabilitySaved = text.match(/^Permisos guardados como versión (\d+)\. El API aplica el cambio en las siguientes solicitudes\.$/);
  if (spanishCapabilitySaved && normalized === 'en') return `Permissions saved as version ${spanishCapabilitySaved[1]}. The API applies the change to subsequent requests.`;
  const englishCapabilitySaved = text.match(/^Permissions saved as version (\d+)\. The API applies the change to subsequent requests\.$/);
  if (englishCapabilitySaved && normalized === 'es') return `Permisos guardados como versión ${englishCapabilitySaved[1]}. El API aplica el cambio en las siguientes solicitudes.`;
  const spanishCapabilityRestored = text.match(/^La versión (\d+) se restauró como versión (\d+)\.$/);
  if (spanishCapabilityRestored && normalized === 'en') return `Version ${spanishCapabilityRestored[1]} was restored as version ${spanishCapabilityRestored[2]}.`;
  const englishCapabilityRestored = text.match(/^Version (\d+) was restored as version (\d+)\.$/);
  if (englishCapabilityRestored && normalized === 'es') return `La versión ${englishCapabilityRestored[1]} se restauró como versión ${englishCapabilityRestored[2]}.`;
  const spanishBrandingSaved = text.match(/^Perfil y marca guardados para (.+) · versión (\d+)\.$/);
  if (spanishBrandingSaved && normalized === 'en') return `Profile and branding saved for ${spanishBrandingSaved[1]} · version ${spanishBrandingSaved[2]}.`;
  const englishBrandingSaved = text.match(/^Profile and branding saved for (.+) · version (\d+)\.$/);
  if (englishBrandingSaved && normalized === 'es') return `Perfil y marca guardados para ${englishBrandingSaved[1]} · versión ${englishBrandingSaved[2]}.`;
  const spanishBrandingVersion = text.match(/^(.+) · configuración versión (\d+)$/);
  if (spanishBrandingVersion && normalized === 'en') return `${spanishBrandingVersion[1]} · settings version ${spanishBrandingVersion[2]}`;
  const englishBrandingVersion = text.match(/^(.+) · settings version (\d+)$/);
  if (englishBrandingVersion && normalized === 'es') return `${englishBrandingVersion[1]} · configuración versión ${englishBrandingVersion[2]}`;
  const spanishPolicyCount = text.match(/^Pólizas · (\d+|—)$/);
  if (spanishPolicyCount && normalized === 'en') return `Policies · ${spanishPolicyCount[1]}`;
  const englishPolicyCount = text.match(/^Policies · (\d+|—)$/);
  if (englishPolicyCount && normalized === 'es') return `Pólizas · ${englishPolicyCount[1]}`;
  const spanishPolicyDocumentCount = text.match(/^Pólizas y anexos · (\d+|—)$/);
  if (spanishPolicyDocumentCount && normalized === 'en') return `Policies and attachments · ${spanishPolicyDocumentCount[1]}`;
  const englishPolicyDocumentCount = text.match(/^Policies and attachments · (\d+|—)$/);
  if (englishPolicyDocumentCount && normalized === 'es') return `Pólizas y anexos · ${englishPolicyDocumentCount[1]}`;
  const spanishClaimDocumentCount = text.match(/^Expediente del claim · (\d+|—)$/);
  if (spanishClaimDocumentCount && normalized === 'en') return `Claim file · ${spanishClaimDocumentCount[1]}`;
  const englishClaimDocumentCount = text.match(/^Claim file · (\d+|—)$/);
  if (englishClaimDocumentCount && normalized === 'es') return `Expediente del claim · ${englishClaimDocumentCount[1]}`;
  const spanishAutomatedSource = text.match(/^Origen automatizado · ([^·]+) · ([^·]+) · versión ([^·]+)$/);
  if (spanishAutomatedSource && normalized === 'en') return `Automated source · ${spanishAutomatedSource[1]} · ${spanishAutomatedSource[2]} · version ${spanishAutomatedSource[3]}`;
  const englishAutomatedSource = text.match(/^Automated source · ([^·]+) · ([^·]+) · version ([^·]+)$/);
  if (englishAutomatedSource && normalized === 'es') return `Origen automatizado · ${englishAutomatedSource[1]} · ${englishAutomatedSource[2]} · versión ${englishAutomatedSource[3]}`;
  const spanishRelationshipRestore = text.match(/^Se volverá a vincular (.+) con este claim, tras validar su estado actual\. La acción quedará registrada; no se contactará ningún servicio externo\.$/);
  if (spanishRelationshipRestore && normalized === 'en') return `This will relink ${spanishRelationshipRestore[1]} to this claim after validating its current status. The action will be recorded; no external service will be contacted.`;
  const englishRelationshipRestore = text.match(/^This will relink (.+) to this claim after validating its current status\. The action will be recorded; no external service will be contacted\.$/);
  if (englishRelationshipRestore && normalized === 'es') return `Se volverá a vincular ${englishRelationshipRestore[1]} con este claim, tras validar su estado actual. La acción quedará registrada; no se contactará ningún servicio externo.`;
  const spanishAccessPolicyPrompt = text.match(/^Guardar reglas de alcance y visibilidad para ([^?]+)\?\n\n([\s\S]*)\n\nEl servidor aplicará estos límites a las siguientes solicitudes\.$/);
  if (spanishAccessPolicyPrompt && normalized === 'en') return `Save scope and visibility rules for ${spanishAccessPolicyPrompt[1]}?\n\n${spanishAccessPolicyPrompt[2]}\n\nThe server will enforce these limits on subsequent requests.`;
  const englishAccessPolicyPrompt = text.match(/^Save scope and visibility rules for ([^?]+)\?\n\n([\s\S]*)\n\nThe server will enforce these limits on subsequent requests\.$/);
  if (englishAccessPolicyPrompt && normalized === 'es') return `Guardar reglas de alcance y visibilidad para ${englishAccessPolicyPrompt[1]}?\n\n${englishAccessPolicyPrompt[2]}\n\nEl servidor aplicará estos límites a las siguientes solicitudes.`;
  const spanishAccessPolicyRestore = text.match(/^Restaurar la versión (\d+) de ([^?]+)\? Se creará una nueva versión auditada y no se borrará la configuración actual\.$/);
  if (spanishAccessPolicyRestore && normalized === 'en') return `Restore version ${spanishAccessPolicyRestore[1]} of ${spanishAccessPolicyRestore[2]}? A new audited version will be created, and the current settings will not be deleted.`;
  const englishAccessPolicyRestore = text.match(/^Restore version (\d+) of ([^?]+)\? A new audited version will be created, and the current settings will not be deleted\.$/);
  if (englishAccessPolicyRestore && normalized === 'es') return `Restaurar la versión ${englishAccessPolicyRestore[1]} de ${englishAccessPolicyRestore[2]}? Se creará una nueva versión auditada y no se borrará la configuración actual.`;
  const spanishCustomFieldStatus = text.match(/^¿Quieres (archivar|restaurar) “(.+?)”\? Los valores existentes se conservan\.$/);
  if (spanishCustomFieldStatus && normalized === 'en') return `Do you want to ${spanishCustomFieldStatus[1] === 'archivar' ? 'archive' : 'restore'} “${spanishCustomFieldStatus[2]}”? Existing values will be preserved.`;
  const englishCustomFieldStatus = text.match(/^Do you want to (archive|restore) “(.+?)”\? Existing values will be preserved\.$/);
  if (englishCustomFieldStatus && normalized === 'es') return `¿Quieres ${englishCustomFieldStatus[1] === 'archive' ? 'archivar' : 'restaurar'} “${englishCustomFieldStatus[2]}”? Los valores existentes se conservan.`;
  const spanishClientDelete = text.match(/^¿Eliminar a (.+)\? Se marcará como eliminado y dejará de aparecer en las carteras activas\. El registro se puede restaurar con los controles de administración de la agencia\.$/);
  if (spanishClientDelete && normalized === 'en') return `Delete ${spanishClientDelete[1]}? The record will be marked deleted and removed from active directories. An agency Admin can restore it.`;
  const englishClientDelete = text.match(/^Delete (.+)\? The record will be marked deleted and removed from active directories\. An agency Admin can restore it\.$/);
  if (englishClientDelete && normalized === 'es') return `¿Eliminar a ${englishClientDelete[1]}? Se marcará como eliminado y dejará de aparecer en las carteras activas. El registro se puede restaurar con los controles de administración de la agencia.`;
  const spanishContactCode = text.match(/^Código local: (.+)$/);
  if (spanishContactCode && normalized === 'en') return `Local code: ${spanishContactCode[1]}`;
  const englishContactCode = text.match(/^Local code: (.+)$/);
  if (englishContactCode && normalized === 'es') return `Código local: ${englishContactCode[1]}`;
  const spanishContactOutcome = text.match(/^Resultado de la simulación: (.+)\.$/);
  if (spanishContactOutcome && normalized === 'en') return `Simulation result: ${spanishContactOutcome[1]}.`;
  const englishContactOutcome = text.match(/^Simulation result: (.+)\.$/);
  if (englishContactOutcome && normalized === 'es') return `Resultado de la simulación: ${englishContactOutcome[1]}.`;
  const spanishContactChallenge = text.match(/^Estado: (.+) · vence (.+)$/);
  if (spanishContactChallenge && normalized === 'en') return `Status: ${spanishContactChallenge[1]} · expires ${spanishContactChallenge[2]}`;
  const englishContactChallenge = text.match(/^Status: (.+) · expires (.+)$/);
  if (englishContactChallenge && normalized === 'es') return `Estado: ${englishContactChallenge[1]} · vence ${englishContactChallenge[2]}`;
  const spanishAccessPolicySaved = text.match(/^Política guardada y auditada · versión (\d+)\.$/);
  if (spanishAccessPolicySaved && normalized === 'en') return `Policy saved and audited · version ${spanishAccessPolicySaved[1]}.`;
  const englishAccessPolicySaved = text.match(/^Policy saved and audited · version (\d+)\.$/);
  if (englishAccessPolicySaved && normalized === 'es') return `Política guardada y auditada · versión ${englishAccessPolicySaved[1]}.`;
  const spanishVersionUpdated = text.match(/^Versión (\d+) · actualizado (.+)$/);
  if (spanishVersionUpdated && normalized === 'en') return `Version ${spanishVersionUpdated[1]} · updated ${spanishVersionUpdated[2]}`;
  const englishVersionUpdated = text.match(/^Version (\d+) · updated (.+)$/);
  if (englishVersionUpdated && normalized === 'es') return `Versión ${englishVersionUpdated[1]} · actualizado ${englishVersionUpdated[2]}`;
  const spanishCustomFieldSummary = text.match(/^([^ ·]+) · (client|claim) · ([a-z_]+) · ([a-z_]+) · versión (\d+)( · obligatorio)?$/);
  if (spanishCustomFieldSummary && normalized === 'en') {
    const [, key, entity, type, classification, version, required] = spanishCustomFieldSummary;
    const fieldTypes = { text: 'Text', number: 'Number', boolean: 'Yes / no', select: 'Selection' };
    const classes = { internal: 'Internal', sensitive: 'Sensitive', restricted: 'Restricted' };
    return `${key} · ${entity} · ${fieldTypes[type] || type} · ${classes[classification] || classification} · version ${version}${required ? ' · required' : ''}`;
  }
  const englishCustomFieldSummary = text.match(/^([^ ·]+) · (client|claim) · (Text|Number|Yes \/ no|Selection) · (Internal|Sensitive|Restricted) · version (\d+)( · required)?$/);
  if (englishCustomFieldSummary && normalized === 'es') {
    const [, key, entity, type, classification, version, required] = englishCustomFieldSummary;
    const fieldTypes = { Text: 'Texto', Number: 'Número', 'Yes / no': 'Sí / no', Selection: 'Selección' };
    const classes = { Internal: 'Interno', Sensitive: 'Sensible', Restricted: 'Restringido' };
    return `${key} · ${entity} · ${fieldTypes[type]} · ${classes[classification]} · versión ${version}${required ? ' · obligatorio' : ''}`;
  }
  const spanishLibraryStatus = text.match(/^Estado: (.+) · escaneo: (.+)$/);
  if (spanishLibraryStatus && normalized === 'en') return `Status: ${translateDocumentDynamicLabel(spanishLibraryStatus[1], 'en')} · scan: ${translateDocumentDynamicLabel(spanishLibraryStatus[2], 'en')}`;
  const englishLibraryStatus = text.match(/^Status: (.+) · scan: (.+)$/);
  if (englishLibraryStatus && normalized === 'es') return `Estado: ${translateDocumentDynamicLabel(englishLibraryStatus[1], 'es')} · escaneo: ${translateDocumentDynamicLabel(englishLibraryStatus[2], 'es')}`;
  const spanishLibraryClass = text.match(/^Clasificación: (.+) · (Visible al cliente|Interno)$/);
  if (spanishLibraryClass && normalized === 'en') return `Classification: ${translateDocumentDynamicLabel(spanishLibraryClass[1], 'en')} · ${spanishLibraryClass[2] === 'Visible al cliente' ? 'Client-visible' : 'Internal'}`;
  const englishLibraryClass = text.match(/^Classification: (.+) · (Client-visible|Internal)$/);
  if (englishLibraryClass && normalized === 'es') return `Clasificación: ${translateDocumentDynamicLabel(englishLibraryClass[1], 'es')} · ${englishLibraryClass[2] === 'Client-visible' ? 'Visible al cliente' : 'Interno'}`;
  const spanishLibraryVersion = text.match(/^Versión (\d+) · (.+)$/);
  if (spanishLibraryVersion && normalized === 'en') return `Version ${spanishLibraryVersion[1]} · ${spanishLibraryVersion[2]}`;
  const englishLibraryVersion = text.match(/^Version (\d+) · (.+)$/);
  if (englishLibraryVersion && normalized === 'es') return `Versión ${englishLibraryVersion[1]} · ${englishLibraryVersion[2]}`;
  const spanishIntakeOrigin = text.match(/^Origen: (.+) · fixture sintético ((?:email|phone)-demo-[a-z0-9-]{1,48})\. Solo se guardará un borrador local; no se crea cliente\/claim y no se contacta ningún servicio\.$/);
  if (spanishIntakeOrigin && normalized === 'en') return `Source: ${spanishIntakeOrigin[1]} · synthetic fixture ${spanishIntakeOrigin[2]}. Only a local draft will be saved; no client/claim is created and no service is contacted.`;
  const englishIntakeOrigin = text.match(/^Source: (.+) · synthetic fixture ((?:email|phone)-demo-[a-z0-9-]{1,48})\. Only a local draft will be saved; no client\/claim is created and no service is contacted\.$/);
  if (englishIntakeOrigin && normalized === 'es') return `Origen: ${englishIntakeOrigin[1]} · fixture sintético ${englishIntakeOrigin[2]}. Solo se guardará un borrador local; no se crea cliente/claim y no se contacta ningún servicio.`;
  const spanishIntakeDraftStatus = text.match(/^Borrador (.+) · v(\d+) · (en revisión humana|pendiente de clasificación humana|aprobado · pendiente de aplicar|rechazado · editable para corregir|cancelado · editable para reenviar|aplicado · cliente y claim creados)\.$/);
  if (spanishIntakeDraftStatus && normalized === 'en') return `Draft ${spanishIntakeDraftStatus[1]} · v${spanishIntakeDraftStatus[2]} · ${translatePortalPreviewText(spanishIntakeDraftStatus[3], 'en')}.`;
  const englishIntakeDraftStatus = text.match(/^Draft (.+) · v(\d+) · (under human review|pending human classification|approved · pending application|rejected · editable to correct|cancelled · editable to resubmit|applied · client and claim created)\.$/);
  if (englishIntakeDraftStatus && normalized === 'es') return `Borrador ${englishIntakeDraftStatus[1]} · v${englishIntakeDraftStatus[2]} · ${translatePortalPreviewText(englishIntakeDraftStatus[3], 'es')}.`;
  const spanishIntakeRow = text.match(/^(.+) · (.+), ([A-Z]{2}) ([a-zA-Z0-9-]+) · (Agua|Moho|Viento|Huracán|Incendio|Otro|water|mold|wind|hurricane|fire|other) · (en revisión humana|pendiente de clasificación humana|pendiente de clasificación|aprobado · pendiente de aplicar|rechazado · editable para corregir|cancelado · editable para reenviar|aplicado · cliente y claim creados)$/i);
  if (spanishIntakeRow && normalized === 'en') return `${spanishIntakeRow[1]} · ${spanishIntakeRow[2]}, ${spanishIntakeRow[3]} ${spanishIntakeRow[4]} · ${translateClaimDynamicLabel(spanishIntakeRow[5], 'lossType', 'en')} · ${translatePortalPreviewText(spanishIntakeRow[6], 'en')}`;
  const englishIntakeRow = text.match(/^(.+) · (.+), ([A-Z]{2}) ([a-zA-Z0-9-]+) · (Water|Mold|Wind|Hurricane|Fire|Other|water|mold|wind|hurricane|fire|other) · (under human review|pending human classification|pending classification|approved · pending application|rejected · editable to correct|cancelled · editable to resubmit|applied · client and claim created)$/);
  if (englishIntakeRow && normalized === 'es') return `${englishIntakeRow[1]} · ${englishIntakeRow[2]}, ${englishIntakeRow[3]} ${englishIntakeRow[4]} · ${translateClaimDynamicLabel(englishIntakeRow[5], 'lossType', 'es')} · ${translatePortalPreviewText(englishIntakeRow[6], 'es')}`;
  const spanishIntakeStatus = text.match(/^Estado de intake · (en revisión humana|pendiente de clasificación humana|aprobado · pendiente de aplicar|rechazado · editable para corregir|cancelado · editable para reenviar|aplicado · cliente y claim creados) · DEMO$/);
  if (spanishIntakeStatus && normalized === 'en') return `Intake status · ${translatePortalPreviewText(spanishIntakeStatus[1], 'en')} · DEMO`;
  const englishIntakeStatus = text.match(/^Intake status · (under human review|pending human classification|approved · pending application|rejected · editable to correct|cancelled · editable to resubmit|applied · client and claim created) · DEMO$/);
  if (englishIntakeStatus && normalized === 'es') return `Estado de intake · ${translatePortalPreviewText(englishIntakeStatus[1], 'es')} · DEMO`;
  const spanishIntakeRecordCount = text.match(/^(\d+) registro\(s\) · DEMO local$/);
  if (spanishIntakeRecordCount && normalized === 'en') return `${spanishIntakeRecordCount[1]} record(s) · local DEMO`;
  const englishIntakeRecordCount = text.match(/^(\d+) record\(s\) · local DEMO$/);
  if (englishIntakeRecordCount && normalized === 'es') return `${englishIntakeRecordCount[1]} registro(s) · DEMO local`;
  const spanishIntakeCount = text.match(/^(\d+) pendiente\(s\) · DEMO local$/);
  if (spanishIntakeCount && normalized === 'en') return `${spanishIntakeCount[1]} pending · local DEMO`;
  const englishIntakeCount = text.match(/^(\d+) pending · local DEMO$/);
  if (englishIntakeCount && normalized === 'es') return `${englishIntakeCount[1]} pendiente(s) · DEMO local`;
  const spanishIntakeDashboardOutcomes = text.match(/^(\d+) por clasificar o corregir · (\d+) en revisión humana · (\d+) aprobados por aplicar\.$/);
  if (spanishIntakeDashboardOutcomes && normalized === 'en') return `${spanishIntakeDashboardOutcomes[1]} to classify or correct · ${spanishIntakeDashboardOutcomes[2]} under human review · ${spanishIntakeDashboardOutcomes[3]} approved to apply.`;
  const englishIntakeDashboardOutcomes = text.match(/^(\d+) to classify or correct · (\d+) under human review · (\d+) approved to apply\.$/);
  if (englishIntakeDashboardOutcomes && normalized === 'es') return `${englishIntakeDashboardOutcomes[1]} por clasificar o corregir · ${englishIntakeDashboardOutcomes[2]} en revisión humana · ${englishIntakeDashboardOutcomes[3]} aprobados por aplicar.`;
  const spanishIntakeDashboard = text.match(/^(\d+) borrador\(es\) sintético\(s\) · datos solo en este navegador · requieren revisión humana\.$/);
  if (spanishIntakeDashboard && normalized === 'en') return `${spanishIntakeDashboard[1]} synthetic draft(s) · data stays in this browser · requires human review.`;
  const englishIntakeDashboard = text.match(/^(\d+) synthetic draft\(s\) · data stays in this browser · requires human review\.$/);
  if (englishIntakeDashboard && normalized === 'es') return `${englishIntakeDashboard[1]} borrador(es) sintético(s) · datos solo en este navegador · requieren revisión humana.`;
  const spanishIntakeSaved = text.match(/^Borrador local guardado · (.+) · pendiente de clasificación · sin cliente\/claim real\.$/);
  if (spanishIntakeSaved && normalized === 'en') return `Local draft saved · ${spanishIntakeSaved[1]} · pending classification · no real client/claim.`;
  const englishIntakeSaved = text.match(/^Local draft saved · (.+) · pending classification · no real client\/claim\.$/);
  if (englishIntakeSaved && normalized === 'es') return `Borrador local guardado · ${englishIntakeSaved[1]} · pendiente de clasificación · sin cliente/claim real.`;
  const spanishIntakeReviewError = text.match(/^No se envió a revisión: (.*)$/);
  if (spanishIntakeReviewError && normalized === 'en') return `Not submitted for review: ${spanishIntakeReviewError[1]}`;
  const englishIntakeReviewError = text.match(/^Not submitted for review: (.*)$/);
  if (englishIntakeReviewError && normalized === 'es') return `No se envió a revisión: ${englishIntakeReviewError[1]}`;
  const spanishIntakeDeletePrompt = text.match(/^¿Eliminar el borrador local de “(.+)”\? No se afectará ningún cliente ni servicio externo\.$/);
  if (spanishIntakeDeletePrompt && normalized === 'en') return `Delete local draft for “${spanishIntakeDeletePrompt[1]}”? No client or external service will be affected.`;
  const englishIntakeDeletePrompt = text.match(/^Delete local draft for “(.+)”\? No client or external service will be affected\.$/);
  if (englishIntakeDeletePrompt && normalized === 'es') return `¿Eliminar el borrador local de “${englishIntakeDeletePrompt[1]}”? No se afectará ningún cliente ni servicio externo.`;
  const financeSourceSheets = { Leads: ['Leads', 'Prospectos'], Transactions: ['Transactions', 'Transacciones'], Gastos: ['Expenses', 'Gastos'], Entradas: ['Income', 'Entradas'] };
  const financeEntryTypes = {
    'carrier-payment': ['Carrier payment', 'Pago de aseguradora'], 'agency-receipt': ['Agency receipt', 'Ingreso de agencia'],
    'check-received': ['Check notification', 'Cheque notificado'], expense: ['Expense', 'Gasto'], lead: ['Lead', 'Prospecto'],
  };
  const financeMatchStatus = { associated: ['Associated', 'Asociado'], pending: ['Pending', 'Pendiente'], review: ['Review', 'Revisar'] };
  const spanishFinanceDemoStatus = text.match(/^(Asociado|Revisar|Pendiente) · demo$/);
  if (spanishFinanceDemoStatus && normalized === 'en') return `${spanishFinanceDemoStatus[1] === 'Asociado' ? 'Associated' : spanishFinanceDemoStatus[1] === 'Revisar' ? 'Review' : 'Pending'} · demo`;
  const englishFinanceDemoStatus = text.match(/^(Associated|Review|Pending) · demo$/);
  if (englishFinanceDemoStatus && normalized === 'es') return `${englishFinanceDemoStatus[1] === 'Associated' ? 'Asociado' : englishFinanceDemoStatus[1] === 'Review' ? 'Revisar' : 'Pendiente'} · demo`;
  const financeSheetHeading = text.match(/^(.+) · source mirror$/);
  if (financeSheetHeading && financeSourceSheets[financeSheetHeading[1]]) return `${financeSourceSheets[financeSheetHeading[1]][normalized === 'en' ? 0 : 1]} · ${normalized === 'en' ? 'source mirror' : 'espejo de fuente'}`;
  if (financeSheetHeading && normalized === 'es') {
    const spanishSheet = Object.entries(financeSourceSheets).find(([sheet, names]) => sheet === financeSheetHeading[1] || names[0] === financeSheetHeading[1] || names[1] === financeSheetHeading[1])?.[1][1];
    if (spanishSheet) return `${spanishSheet} · espejo de fuente`;
  }
  const financeEntryType = financeEntryTypes[text];
  if (financeEntryType) return normalized === 'en' ? financeEntryType[0] : financeEntryType[1];
  const englishFinanceEntryType = Object.values(financeEntryTypes).find(([english]) => english === text);
  if (englishFinanceEntryType && normalized === 'es') return englishFinanceEntryType[1];
  const spanishFinanceSummary = text.match(/^(\d+) filas en esta vista · (\d+) cargadas · snapshot (.+) · versión (\d+)$/);
  if (spanishFinanceSummary && normalized === 'en') return `${spanishFinanceSummary[1]} rows in this view · ${spanishFinanceSummary[2]} loaded · snapshot ${spanishFinanceSummary[3]} · version ${spanishFinanceSummary[4]}`;
  const englishFinanceSummary = text.match(/^(\d+) rows in this view · (\d+) loaded · snapshot (.+) · version (\d+)$/);
  if (englishFinanceSummary && normalized === 'es') return `${englishFinanceSummary[1]} filas en esta vista · ${englishFinanceSummary[2]} cargadas · snapshot ${englishFinanceSummary[3]} · versión ${englishFinanceSummary[4]}`;
  const spanishFinanceAnnotation = text.match(/^(Claim asociado|Sin claim)(?: · (.*))? · (associated|pending|review) · v(\d+)$/);
  if (spanishFinanceAnnotation && normalized === 'en') {
    const status = financeMatchStatus[spanishFinanceAnnotation[3]][0];
    return `${translatePortalPreviewText(spanishFinanceAnnotation[1], 'en')}${spanishFinanceAnnotation[2] ? ` · ${spanishFinanceAnnotation[2]}` : ''} · ${status} · v${spanishFinanceAnnotation[4]}`;
  }
  const englishFinanceAnnotation = text.match(/^(Associated claim|No claim)(?: · (.*))? · (Associated|Pending|Review) · v(\d+)$/);
  if (englishFinanceAnnotation && normalized === 'es') {
    const status = Object.values(financeMatchStatus).find(([english]) => english === englishFinanceAnnotation[3])?.[1] || englishFinanceAnnotation[3];
    return `${englishFinanceAnnotation[1] === 'Associated claim' ? 'Claim asociado' : 'Sin claim'}${englishFinanceAnnotation[2] ? ` · ${englishFinanceAnnotation[2]}` : ''} · ${status} · v${englishFinanceAnnotation[4]}`;
  }
  const spanishReconciliationRow = text.match(/^(Asociado local|Sin claim asociado) · (.+?)(?: · (.*))? · (Asociado|Revisar|Pendiente) · demo$/);
  if (spanishReconciliationRow && normalized === 'en') {
    const status = spanishReconciliationRow[4] === 'Asociado' ? 'Associated' : spanishReconciliationRow[4] === 'Revisar' ? 'Review' : 'Pending';
    return `${spanishReconciliationRow[1] === 'Asociado local' ? 'Associated locally' : 'No linked claim'} · ${spanishReconciliationRow[2]}${spanishReconciliationRow[3] ? ` · ${spanishReconciliationRow[3]}` : ''} · ${status} · demo`;
  }
  const englishReconciliationRow = text.match(/^(Associated locally|No linked claim) · (.+?)(?: · (.*))? · (Associated|Review|Pending) · demo$/);
  if (englishReconciliationRow && normalized === 'es') {
    const status = englishReconciliationRow[4] === 'Associated' ? 'Asociado' : englishReconciliationRow[4] === 'Review' ? 'Revisar' : 'Pendiente';
    return `${englishReconciliationRow[1] === 'Associated locally' ? 'Asociado local' : 'Sin claim asociado'} · ${englishReconciliationRow[2]}${englishReconciliationRow[3] ? ` · ${englishReconciliationRow[3]}` : ''} · ${status} · demo`;
  }
  const spanishFinanceDeletePrompt = text.match(/^¿Eliminar la anotación local de (.+)\? La fila fuente seguirá intacta\.$/);
  if (spanishFinanceDeletePrompt && normalized === 'en') return `Delete the local annotation for ${spanishFinanceDeletePrompt[1]}? The source row will remain unchanged.`;
  const englishFinanceDeletePrompt = text.match(/^Delete the local annotation for (.+)\? The source row will remain unchanged\.$/);
  if (englishFinanceDeletePrompt && normalized === 'es') return `¿Eliminar la anotación local de ${englishFinanceDeletePrompt[1]}? La fila fuente seguirá intacta.`;
  const spanishFinanceDeleteError = text.match(/^No se pudo eliminar: (.*)$/);
  if (spanishFinanceDeleteError && normalized === 'en') return `Could not delete: ${spanishFinanceDeleteError[1]}`;
  const englishFinanceDeleteError = text.match(/^Could not delete: (.*)$/);
  if (englishFinanceDeleteError && normalized === 'es') return `No se pudo eliminar: ${englishFinanceDeleteError[1]}`;
  const spanishGeneratedTemplate = text.match(/^Generado desde (.+) · plantilla v(\d+)$/);
  if (spanishGeneratedTemplate && normalized === 'en') return `Generated from ${spanishGeneratedTemplate[1]} · template v${spanishGeneratedTemplate[2]}`;
  const englishGeneratedTemplate = text.match(/^Generated from (.+) · template v(\d+)$/);
  if (englishGeneratedTemplate && normalized === 'es') return `Generado desde ${englishGeneratedTemplate[1]} · plantilla v${englishGeneratedTemplate[2]}`;
  const spanishLastUpdated = text.match(/^Actualizado (.+)$/);
  if (spanishLastUpdated && normalized === 'en') return `Updated ${spanishLastUpdated[1]}`;
  const englishLastUpdated = text.match(/^Updated (.+)$/);
  if (englishLastUpdated && normalized === 'es') return `Actualizado ${englishLastUpdated[1]}`;
  const spanishImportCollections = text.match(/^Colecciones disponibles para (.+) · datos de muestra; no se consultó el servicio\.$/);
  if (spanishImportCollections && normalized === 'en') return `Collections available for ${spanishImportCollections[1]} · sample data; the service was not queried.`;
  const englishImportCollections = text.match(/^Collections available for (.+) · sample data; the service was not queried\.$/);
  if (englishImportCollections && normalized === 'es') return `Colecciones disponibles para ${englishImportCollections[1]} · datos de muestra; no se consultó el servicio.`;
  const spanishImportDecision = text.match(/^Decisión demo para (.+)$/);
  if (spanishImportDecision && normalized === 'en') return `Demo decision for ${spanishImportDecision[1]}`;
  const englishImportDecision = text.match(/^Demo decision for (.+)$/);
  if (englishImportDecision && normalized === 'es') return `Decisión demo para ${englishImportDecision[1]}`;
  const spanishImportPreviewError = text.match(/^No se pudo validar contra el API local: (.+)\. La vista sintética sigue disponible\.$/);
  if (spanishImportPreviewError && normalized === 'en') return `Could not validate against the local API: ${spanishImportPreviewError[1]}. The synthetic view remains available.`;
  const englishImportPreviewError = text.match(/^Could not validate against the local API: (.+)\. The synthetic view remains available\.$/);
  if (englishImportPreviewError && normalized === 'es') return `No se pudo validar contra el API local: ${englishImportPreviewError[1]}. La vista sintética sigue disponible.`;
  const spanishImportCandidateCount = text.match(/^(\d+) candidatas · (\d+) ya importadas · (\d+) necesitan revisión\. No se crea ningún claim\.$/);
  if (spanishImportCandidateCount && normalized === 'en') return `${spanishImportCandidateCount[1]} candidates · ${spanishImportCandidateCount[2]} already imported · ${spanishImportCandidateCount[3]} need review. No claims are created.`;
  const englishImportCandidateCount = text.match(/^(\d+) candidates · (\d+) already imported · (\d+) need review\. No claims are created\.$/);
  if (englishImportCandidateCount && normalized === 'es') return `${englishImportCandidateCount[1]} candidatas · ${englishImportCandidateCount[2]} ya importadas · ${englishImportCandidateCount[3]} necesitan revisión. No se crea ningún claim.`;
  const spanishImportSummary = text.match(/^Resumen: (\d+) candidatas · (\d+) coincidencias · (\d+) conflictos · (\d+) inválidas · (\d+) ya importadas · (\d+) omitidas · (\d+) separadas\.$/);
  if (spanishImportSummary && normalized === 'en') return `Summary: ${spanishImportSummary[1]} candidates · ${spanishImportSummary[2]} matches · ${spanishImportSummary[3]} conflicts · ${spanishImportSummary[4]} invalid · ${spanishImportSummary[5]} already imported · ${spanishImportSummary[6]} omitted · ${spanishImportSummary[7]} separated.`;
  const englishImportSummary = text.match(/^Summary: (\d+) candidates · (\d+) matches · (\d+) conflicts · (\d+) invalid · (\d+) already imported · (\d+) omitted · (\d+) separated\.$/);
  if (englishImportSummary && normalized === 'es') return `Resumen: ${englishImportSummary[1]} candidatas · ${englishImportSummary[2]} coincidencias · ${englishImportSummary[3]} conflictos · ${englishImportSummary[4]} inválidas · ${englishImportSummary[5]} ya importadas · ${englishImportSummary[6]} omitidas · ${englishImportSummary[7]} separadas.`;
  const spanishImportPreviewStale = text.match(/^No se validó el preview vigente del API local: (.+)$/);
  if (spanishImportPreviewStale && normalized === 'en') return `The current local API preview was not validated: ${spanishImportPreviewStale[1]}`;
  const englishImportPreviewStale = text.match(/^The current local API preview was not validated: (.+)$/);
  if (englishImportPreviewStale && normalized === 'es') return `No se validó el preview vigente del API local: ${englishImportPreviewStale[1]}`;
  const spanishImportProposalRows = text.match(/^Crear propuesta · (\d+) fila\(s\) válidas$/);
  if (spanishImportProposalRows && normalized === 'en') return `Create proposal · ${spanishImportProposalRows[1]} valid row(s)`;
  const englishImportProposalRows = text.match(/^Create proposal · (\d+) valid row\(s\)$/);
  if (englishImportProposalRows && normalized === 'es') return `Crear propuesta · ${englishImportProposalRows[1]} fila(s) válidas`;
  const spanishImportProposal = text.match(/^Propuesta (.+) · versión (\d+) · (.+)$/);
  if (spanishImportProposal && normalized === 'en') return `Proposal ${spanishImportProposal[1]} · version ${spanishImportProposal[2]} · ${spanishImportProposal[3]}`;
  const englishImportProposal = text.match(/^Proposal (.+) · version (\d+) · (.+)$/);
  if (englishImportProposal && normalized === 'es') return `Propuesta ${englishImportProposal[1]} · versión ${englishImportProposal[2]} · ${englishImportProposal[3]}`;
  const spanishImportPageError = text.match(/^No se cargó la siguiente página de importaciones: (.*)$/);
  if (spanishImportPageError && normalized === 'en') return `Could not load the next import page: ${spanishImportPageError[1]}`;
  const englishImportPageError = text.match(/^Could not load the next import page: (.*)$/);
  if (englishImportPageError && normalized === 'es') return `No se cargó la siguiente página de importaciones: ${englishImportPageError[1]}`;
  const spanishStaffRecordNotFound = text.match(/^(?:El|La) (.+) no existe o está fuera del alcance de tu rol\.$/);
  if (spanishStaffRecordNotFound && normalized === 'en') return `The ${translateStaffEntity(spanishStaffRecordNotFound[1], 'en')} does not exist or is outside your role scope.`;
  const englishStaffRecordNotFound = text.match(/^The (.+) does not exist or is outside your role scope\.$/);
  if (englishStaffRecordNotFound && normalized === 'es') {
    const entity = staffEntityNames.find(([, english]) => englishStaffRecordNotFound[1] === english || englishStaffRecordNotFound[1].startsWith(`${english} `));
    return `${entity?.[2] || 'El'} ${translateStaffEntity(englishStaffRecordNotFound[1], 'es')} no existe o está fuera del alcance de tu rol.`;
  }
  const spanishStaffRecordChanged = text.match(/^(?:El|La) (.+) cambió desde que la abriste\. Actualiza y vuelve a intentarlo\.$/);
  if (spanishStaffRecordChanged && normalized === 'en') return `The ${translateStaffEntity(spanishStaffRecordChanged[1], 'en')} changed since you opened it. Refresh and try again.`;
  const englishStaffRecordChanged = text.match(/^The (.+) changed since you opened it\. Refresh and try again\.$/);
  if (englishStaffRecordChanged && normalized === 'es') {
    const entity = staffEntityNames.find(([, english]) => englishStaffRecordChanged[1] === english || englishStaffRecordChanged[1].startsWith(`${english} `));
    const label = translateStaffEntity(englishStaffRecordChanged[1], 'es');
    return `${entity?.[2] || 'El'} ${label} cambió desde que la abriste. Actualiza y vuelve a intentarlo.`;
  }
  const spanishStaffListInvalid = text.match(/^La lista de (.+) no pasó la validación del cliente\.$/);
  if (spanishStaffListInvalid && normalized === 'en') {
    const item = spanishStaffListInvalid[1] === 'documentos' ? 'document' : translatePortalPreviewText(spanishStaffListInvalid[1], 'en');
    return `The ${item} list did not pass client validation.`;
  }
  const englishStaffListInvalid = text.match(/^The (.+) list did not pass client validation\.$/);
  if (englishStaffListInvalid && normalized === 'es') {
    const item = englishStaffListInvalid[1] === 'document' ? 'documentos' : translatePortalPreviewText(englishStaffListInvalid[1], 'es');
    return `La lista de ${item} no pasó la validación del cliente.`;
  }
  const spanishTemplateCount = text.match(/^(\d+) templates locales · (borradores|archivados)$/);
  if (spanishTemplateCount && normalized === 'en') return `${spanishTemplateCount[1]} local templates · ${spanishTemplateCount[2] === 'borradores' ? 'drafts' : 'archived'}`;
  const englishTemplateCount = text.match(/^(\d+) local templates · (drafts|archived)$/);
  if (englishTemplateCount && normalized === 'es') return `${englishTemplateCount[1]} templates locales · ${englishTemplateCount[2] === 'drafts' ? 'borradores' : 'archivados'}`;
  const spanishMortgageSummary = text.match(/^(.+) · préstamo (.+) · escrow (.+?)(?: · verificada (.+?))? · (Activa|Archivada)$/);
  if (spanishMortgageSummary && normalized === 'en') {
    const [, lender, loanStatus, escrowStatus, verifiedDate, status] = spanishMortgageSummary;
    return `${lender} · loan ${loanStatus} · escrow ${escrowStatus}${verifiedDate ? ` · verified ${verifiedDate}` : ''} · ${status === 'Activa' ? 'Active' : 'Archived'}`;
  }
  const englishMortgageSummary = text.match(/^(.+) · loan (.+) · escrow (.+?)(?: · verified (.+?))? · (Active|Archived)$/);
  if (englishMortgageSummary && normalized === 'es') {
    const [, lender, loanStatus, escrowStatus, verifiedDate, status] = englishMortgageSummary;
    return `${lender} · préstamo ${loanStatus} · escrow ${escrowStatus}${verifiedDate ? ` · verificada ${verifiedDate}` : ''} · ${status === 'Active' ? 'Activa' : 'Archivada'}`;
  }
  const spanishStaffDocument = text.match(/^(.+) · (.+) · (.+) · scanner (.+) · (tamaño desconocido|\d+ bytes)$/);
  if (spanishStaffDocument && normalized === 'en') {
    const [, type, classification, status, scan, size] = spanishStaffDocument;
    const translated = [type, classification, status, scan].map((value) => translateDocumentDynamicLabel(value, 'en'));
    return `${translated[0]} · ${translated[1]} · ${translated[2]} · scan ${translated[3]} · ${size === 'tamaño desconocido' ? 'unknown size' : size}`;
  }
  const englishStaffDocument = text.match(/^(.+) · (.+) · (.+) · scan (.+) · (unknown size|\d+ bytes)$/);
  if (englishStaffDocument && normalized === 'es') {
    const [, type, classification, status, scan, size] = englishStaffDocument;
    const translated = [type, classification, status, scan].map((value) => translateDocumentDynamicLabel(value, 'es'));
    return `${translated[0]} · ${translated[1]} · ${translated[2]} · scanner ${translated[3]} · ${size === 'unknown size' ? 'tamaño desconocido' : size}`;
  }
  const documentMetadata = text.split(' · ');
  if (documentMetadata.length >= 5) {
    const labels = documentMetadata.slice(1, 5).map((item) => translateDocumentDynamicLabel(item, normalized));
    if (labels.some((item, index) => item !== documentMetadata[index + 1])) {
      return [documentMetadata[0], ...labels, ...documentMetadata.slice(5)].join(' · ');
    }
  }
  const versionedDocumentType = text.match(/^v(\d+) · ([a-z_]+)$/i);
  if (versionedDocumentType) {
    const label = translateDocumentDynamicLabel(versionedDocumentType[2], normalized);
    if (label !== versionedDocumentType[2]) return `v${versionedDocumentType[1]} · ${label}`;
  }
  const documentStatus = translateDocumentDynamicLabel(text, normalized);
  if (documentStatus !== text) return documentStatus;
  const lossAndDate = text.match(/^(water|mold|wind|hurricane|fire|other|agua|moho|viento|huracán|incendio|otro) · (\d{4}-\d{2}-\d{2})$/i);
  if (lossAndDate) {
    const lossType = translateClaimDynamicLabel(lossAndDate[1], 'lossType', normalized);
    if (lossType !== lossAndDate[1]) return `${lossType} · ${lossAndDate[2]}`;
  }
  const claimSummary = text.match(/^(water|mold|wind|hurricane|fire|other|agua|moho|viento|huracán|incendio|otro) · (intake|review|closed|ingreso|revisión|cerrado) · (open|closed|abierto|cerrado) · (\d{4}-\d{2}-\d{2})$/i);
  if (claimSummary) {
    const lossType = translateClaimDynamicLabel(claimSummary[1], 'lossType', normalized);
    const stage = translateClaimDynamicLabel(claimSummary[2], 'stage', normalized);
    const status = translateClaimDynamicLabel(claimSummary[3], 'status', normalized);
    return `${lossType} · ${stage} · ${status} · ${claimSummary[4]}`;
  }
  const claimStageStatus = text.match(/^(intake|review|closed|ingreso|revisión|cerrado) · (open|closed|abierto|cerrado)$/i);
  if (claimStageStatus) {
    const stage = translateClaimDynamicLabel(claimStageStatus[1], 'stage', normalized);
    const status = translateClaimDynamicLabel(claimStageStatus[2], 'status', normalized);
    if (stage !== claimStageStatus[1] || status !== claimStageStatus[2]) return `${stage} · ${status}`;
  }
  const spanishTaskCount = text.match(/^(\d+) tareas ficticias\.$/);
  if (spanishTaskCount && normalized === 'en') return `${spanishTaskCount[1]} fictional tasks.`;
  const englishTaskCount = text.match(/^(\d+) fictional tasks\.$/);
  if (englishTaskCount && normalized === 'es') return `${englishTaskCount[1]} tareas ficticias.`;
  const spanishEventCount = text.match(/^(\d+) eventos ficticios\.$/);
  if (spanishEventCount && normalized === 'en') return `${spanishEventCount[1]} fictional events.`;
  const englishEventCount = text.match(/^(\d+) fictional events\.$/);
  if (englishEventCount && normalized === 'es') return `${englishEventCount[1]} eventos ficticios.`;
  if (normalized === 'en') {
    const taskClientOption = text.match(/^Cliente · (.+)$/);
    if (taskClientOption) return `Client · ${taskClientOption[1]}`;
    const localClaims = text.match(/^Claims · datos sintéticos de API local · rol (.+)\.$/);
    if (localClaims) return `Claims · synthetic local API data · role ${localClaims[1]}.`;
    const documentTemplateClaims = text.match(/^No se pudieron cargar claims para el documento: (.*)$/);
    if (documentTemplateClaims) return `Could not load claims for the document: ${documentTemplateClaims[1]}`;
    const caseFile = text.match(/^Expediente (.+) · API local\.$/);
    if (caseFile) return `Case file ${caseFile[1]} · Local API.`;
    const approvalType = text.match(/^Tipo de propuesta: (.*)$/);
    if (approvalType) return `Proposal type: ${translatePortalPreviewText(approvalType[1], 'en')}`;
    const decisionNote = text.match(/^Nota humana: (.*)$/);
    if (decisionNote) return `Human note: ${decisionNote[1]}`;
    const approvalNextPage = text.match(/^No se cargó la siguiente página: (?!.*Las filas anteriores siguen disponibles\.)(.*)$/);
    if (approvalNextPage) return `Could not load the next approvals page: ${approvalNextPage[1]}`;
    const portalRequestNextPage = text.match(/^No se cargó la siguiente página de solicitudes: (.*)$/);
    if (portalRequestNextPage) return `Could not load the next requests page: ${portalRequestNextPage[1]}`;
    const loadMatches = text.match(/^No se pudieron cargar las asociaciones:\s*(.*)$/);
    if (loadMatches) return `Could not load message matches: ${loadMatches[1]}`;
    const loadNext = text.match(/^No se pudo cargar la página siguiente:\s*(.*)$/);
    if (loadNext) return `Could not load the next page: ${loadNext[1]}`;
    const noClaimEmails = text.match(/^No hay emails asociados al expediente (.+)\. Puedes revisar “Needs matching” para clasificar mensajes manualmente\.$/);
    if (noClaimEmails) return `No emails are locally matched to case ${noClaimEmails[1]}. Review “Needs matching” to classify messages manually.`;
    const noFolderMessages = text.match(/^No hay mensajes sintéticos en “(.+)”\.$/);
    if (noFolderMessages) return `No synthetic messages in “${noFolderMessages[1]}”.`;
    const failedSave = text.match(/^No se guardó:\s*(.*)$/);
    if (failedSave) return `Could not save: ${failedSave[1]}`;
    const workflowDetail = text.match(/^Fase inicial: (.+) · Estado: (.+) · versión (\d+)$/);
    if (workflowDetail) return `Initial phase: ${workflowDetail[1]} · Status: ${translatePortalPreviewText(workflowDetail[2], 'en')} · version ${workflowDetail[3]}`;
    const moveTask = text.match(/^Mover (.+) a estado$/);
    if (moveTask) return `Move ${moveTask[1]} to status`;
    const assigneeError = text.match(/^No se pudieron cargar responsables:\s*(.*)$/);
    if (assigneeError) return `Could not load assignees: ${assigneeError[1]}`;
    const cancelDemoEvent = text.match(/^¿Cancelar el evento ficticio “(.+)”\?$/);
    if (cancelDemoEvent) return `Cancel fictional event “${cancelDemoEvent[1]}”?`;
    const localErrorMessages = [
      [/^No se pudieron consultar borradores: (.*)$/, 'Could not load drafts: '],
      [/^No se cargó la siguiente página de borradores: (.*)$/, 'Could not load the next drafts page: '],
      [/^No se cargó la siguiente página de documentos: (.*)$/, 'Could not load the next documents page: '],
      [/^No se pudieron cargar los policyholders: (.*)$/, 'Could not load policyholders: '],
      [/^No se pudieron cargar los destinatarios: (.*)$/, 'Could not load recipients: '],
    ];
    for (const [pattern, prefix] of localErrorMessages) {
      const match = text.match(pattern);
      if (match) return `${prefix}${match[1]}`;
    }
    const localNextPage = text.match(/^No se cargó la siguiente página: (.*)\. Las filas anteriores siguen disponibles\.$/);
    if (localNextPage) return `Could not retrieve the next page: ${localNextPage[1]}. Previous rows remain available.`;
    const localClaimAccess = text.match(/^Tu rol puede crear registros en esta pestaña, pero no consultar los existentes \((.*)\)\.$/);
    if (localClaimAccess) return `Your role can create records in this tab, but cannot view existing ones (${localClaimAccess[1]}).`;
    const caseStage = text.match(/^Expediente · (.*) · (.*)$/);
    if (caseStage) return `Case file · ${translatePortalPreviewText(caseStage[1], 'en')} · ${translatePortalPreviewText(caseStage[2], 'en')}`;
    const draftStatus = text.match(/^Borrador · (.*) · v(\d+)$/);
    if (draftStatus) return `Draft · ${translatePortalPreviewText(draftStatus[1], 'en')} · v${draftStatus[2]}`;
  }
  if (normalized === 'es') {
    const inboxCount = text.match(/^· (\d+) demo messages?(?: · (\d+) unread)?$/);
    if (inboxCount) return `· ${inboxCount[1]} mensaje${inboxCount[1] === '1' ? '' : 's'} demo${inboxCount[2] ? ` · ${inboxCount[2]} sin leer` : ''}`;
    const unreadCount = text.match(/^· (\d+) unread$/);
    if (unreadCount) return `· ${unreadCount[1]} sin leer`;
    const loadedDrafts = text.match(/^Email drafts loaded: (\d+) · synthetic data$/);
    if (loadedDrafts) return `Borradores de email cargados: ${loadedDrafts[1]} · datos sintéticos`;
    const emailLoadError = text.match(/^Loading did not complete:\s*(.*)$/);
    if (emailLoadError) return `No se completó la carga: ${emailLoadError[1]}`;
    const taskClientOption = text.match(/^Client · (.+)$/);
    if (taskClientOption) return `Cliente · ${taskClientOption[1]}`;
    const localClaims = text.match(/^Claims · synthetic local API data · role (.+)\.$/);
    if (localClaims) return `Claims · datos sintéticos de API local · rol ${localClaims[1]}.`;
    const documentTemplateClaims = text.match(/^Could not load claims for the document: (.*)$/);
    if (documentTemplateClaims) return `No se pudieron cargar claims para el documento: ${documentTemplateClaims[1]}`;
    const caseFile = text.match(/^Case file (.+) · Local API\.$/);
    if (caseFile) return `Expediente ${caseFile[1]} · API local.`;
    const approvalType = text.match(/^Proposal type: (.*)$/);
    if (approvalType) return `Tipo de propuesta: ${translatePortalPreviewText(approvalType[1], 'es')}`;
    const decisionNote = text.match(/^Human note: (.*)$/);
    if (decisionNote) return `Nota humana: ${decisionNote[1]}`;
    const approvalNextPage = text.match(/^Could not load the next approvals page: (.*)$/);
    if (approvalNextPage) return `No se cargó la siguiente página: ${approvalNextPage[1]}`;
    const portalRequestNextPage = text.match(/^Could not load the next requests page: (.*)$/);
    if (portalRequestNextPage) return `No se cargó la siguiente página de solicitudes: ${portalRequestNextPage[1]}`;
    const loadMatches = text.match(/^Could not load message matches:\s*(.*)$/);
    if (loadMatches) return `No se pudieron cargar las asociaciones: ${loadMatches[1]}`;
    const loadNext = text.match(/^Could not load the next page:\s*(.*)$/);
    if (loadNext) return `No se pudo cargar la página siguiente: ${loadNext[1]}`;
    const noClaimEmails = text.match(/^No emails are locally matched to case (.+)\. Review “Needs matching” to classify messages manually\.$/);
    if (noClaimEmails) return `No hay emails asociados al expediente ${noClaimEmails[1]}. Puedes revisar “Needs matching” para clasificar mensajes manualmente.`;
    const noFolderMessages = text.match(/^No synthetic messages in “(.+)”\.$/);
    if (noFolderMessages) return `No hay mensajes sintéticos en “${noFolderMessages[1]}”.`;
    const failedSave = text.match(/^Could not save:\s*(.*)$/);
    if (failedSave) return `No se guardó: ${failedSave[1]}`;
    const workflowDetail = text.match(/^Initial phase: (.+) · Status: (.+) · version (\d+)$/);
    if (workflowDetail) return `Fase inicial: ${workflowDetail[1]} · Estado: ${translatePortalPreviewText(workflowDetail[2], 'es')} · versión ${workflowDetail[3]}`;
    const moveTask = text.match(/^Move (.+) to status$/);
    if (moveTask) return `Mover ${moveTask[1]} a estado`;
    const assigneeError = text.match(/^Could not load assignees:\s*(.*)$/);
    if (assigneeError) return `No se pudieron cargar responsables: ${assigneeError[1]}`;
    const cancelDemoEvent = text.match(/^Cancel fictional event “(.+)”\?$/);
    if (cancelDemoEvent) return `¿Cancelar el evento ficticio “${cancelDemoEvent[1]}”?`;
    const localErrorMessages = [
      [/^Could not load drafts: (.*)$/, 'No se pudieron consultar borradores: '],
      [/^Could not load the next drafts page: (.*)$/, 'No se cargó la siguiente página de borradores: '],
      [/^Could not load the next documents page: (.*)$/, 'No se cargó la siguiente página de documentos: '],
      [/^Could not load policyholders: (.*)$/, 'No se pudieron cargar los policyholders: '],
      [/^Could not load recipients: (.*)$/, 'No se pudieron cargar los destinatarios: '],
    ];
    for (const [pattern, prefix] of localErrorMessages) {
      const match = text.match(pattern);
      if (match) return `${prefix}${match[1]}`;
    }
    const localNextPage = text.match(/^Could not retrieve the next page: (.*)\. Previous rows remain available\.$/);
    if (localNextPage) return `No se cargó la siguiente página: ${localNextPage[1]}. Las filas anteriores siguen disponibles.`;
    const localClaimAccess = text.match(/^Your role can create records in this tab, but cannot view existing ones \((.*)\)\.$/);
    if (localClaimAccess) return `Tu rol puede crear registros en esta pestaña, pero no consultar los existentes (${localClaimAccess[1]}).`;
    const caseStage = text.match(/^Case file · (.*) · (.*)$/);
    if (caseStage) return `Expediente · ${translatePortalPreviewText(caseStage[1], 'es')} · ${translatePortalPreviewText(caseStage[2], 'es')}`;
    const draftStatus = text.match(/^Draft · (.*) · v(\d+)$/);
    if (draftStatus) return `Borrador · ${translatePortalPreviewText(draftStatus[1], 'es')} · v${draftStatus[2]}`;
  }
  const emptyCustomerTab = text.match(/^Aún no hay elementos en (.+)\.$/);
  if (normalized === 'en' && emptyCustomerTab) return `No items yet in ${translatePortalPreviewText(emptyCustomerTab[1], 'en')}.`;
  const emptyCustomerTabEnglish = text.match(/^No items yet in (.+)\.$/);
  if (normalized === 'es' && emptyCustomerTabEnglish) return `Aún no hay elementos en ${translatePortalPreviewText(emptyCustomerTabEnglish[1], 'es')}.`;
  if (normalized === 'es') return ENGLISH_TO_SPANISH.get(text) || text;
  return SPANISH_TO_ENGLISH.get(text) || text;
}

function translateAttachmentQuarantineText(text, language) {
  const direction = language === 'en' ? 'en' : 'es';
  const category = text.match(direction === 'en'
    ? /^(.+) · (Pólizas y documentos de cobertura|Repair estimates|Estimados|Photographs|Fotografías|Facturas|Policies and coverage documents|Estimates|Invoices|Correspondencia|Otros|Categoría desconocida)$/
    : /^(.+) · (Policies and coverage documents|Repair estimates|Photographs|Invoices|Correspondence|Other|Unknown category)$/);
  if (category) return `${category[1]} · ${translatePortalPreviewText(category[2], direction)}`;

  const patterns = direction === 'en'
    ? [
        [/^Versión (\d+) · cambios locales$/, (_m, version) => `Version ${version} · local changes`],
        [/^No se pudo evaluar la política: (.*)$/, (_m, error) => `Could not evaluate the policy: ${error}`],
        [/^No se pudo cargar: (.*)$/, (_m, error) => `Could not load: ${error}`],
        [/^Versión (\d+) restaurada como versión (\d+) · solo configuración local\.$/, (_m, restored, current) => `Version ${restored} restored as version ${current} · local configuration only.`],
        [/^Versión (\d+) · (habilitada|deshabilitada) · (.+) · (.+) · (\d+) MB$/, (_m, version, enabled, media, extensions, size) => `Version ${version} · ${enabled === 'habilitada' ? 'enabled' : 'disabled'} · ${media} · ${extensions} · ${size} MB`],
        [/^Ficha metadata-only registrada en el claim (.+) · documento (.+)\. No hay bytes ni descarga disponible\.$/, (_m, claim, documentId) => `Metadata-only record registered on claim ${claim} · document ${documentId}. No bytes or download are available.`],
        [/^Anotación local de inbox: (.+) · no modifica el registro del API\.$/, (_m, name) => `Local Inbox annotation: ${name} · does not change the API record.`],
        [/^La anotación local apunta al intake (.+), que ya no está disponible\.$/, (_m, intakeId) => `The local annotation points to intake ${intakeId}, which is no longer available.`],
        [/^No se pudieron cargar claims: (.*)$/, (_m, error) => `Could not load claims: ${error}`],
        [/^El borrador (.+) ya no está en el inbox; este vínculo demo quedó huérfano\.$/, (_m, draftId) => `Draft ${draftId} is no longer in the Inbox; this demo link is orphaned.`],
        [/^Vínculo demo: (.+) · carga el inbox para comprobar el estado vigente\.$/, (_m, value) => `Demo link: ${value} · load the Inbox to verify the current status.`],
        [/^Vínculo demo: (.+) · (intake en revisión humana|intake pendiente de clasificación)\. Sin asociación real\.$/, (_m, value, status) => `Demo link: ${value} · ${translatePortalPreviewText(status, 'en')}. No real association.`],
        [/^Metadatos rechazados por la política \((.+)\); no se creó una entrada\.$/, (_m, reason) => `Metadata rejected by policy (${reason}); no entry was created.`],
        [/^Metadatos rechazados por la política \((.+)\); no se guardó un archivo\.$/, (_m, reason) => `Metadata rejected by policy (${reason}); no file was stored.`],
        [/^Cargados (\d+) claims autorizados; selecciona el expediente correcto\.$/, (_m, count) => `Loaded ${count} authorized claims; select the correct claim.`],
        [/^Cargados (\d+) claims autorizados\.$/, (_m, count) => `Loaded ${count} authorized claims.`],
        [/^¿Eliminar solo este registro ficticio de metadatos\? La ficha metadata-only del expediente OCS se conservará\.$/, () => 'Delete only this synthetic metadata record? The OCS claim metadata-only record will be kept.'],
        [/^¿Eliminar solo este registro ficticio de metadatos\? No se borrarán archivos porque no hay bytes\.$/, () => 'Delete only this synthetic metadata record? No files will be deleted because there are no bytes.'],
      ]
    : [
        [/^Version (\d+) · local changes$/, (_m, version) => `Versión ${version} · cambios locales`],
        [/^Could not evaluate the policy: (.*)$/, (_m, error) => `No se pudo evaluar la política: ${error}`],
        [/^Could not load: (.*)$/, (_m, error) => `No se pudo cargar: ${error}`],
        [/^Version (\d+) restored as version (\d+) · local configuration only\.$/, (_m, restored, current) => `Versión ${restored} restaurada como versión ${current} · solo configuración local.`],
        [/^Version (\d+) · (enabled|disabled) · (.+) · (.+) · (\d+) MB$/, (_m, version, enabled, media, extensions, size) => `Versión ${version} · ${enabled === 'enabled' ? 'habilitada' : 'deshabilitada'} · ${media} · ${extensions} · ${size} MB`],
        [/^Metadata-only record registered on claim (.+) · document (.+)\. No bytes or download are available\.$/, (_m, claim, documentId) => `Ficha metadata-only registrada en el claim ${claim} · documento ${documentId}. No hay bytes ni descarga disponible.`],
        [/^Local Inbox annotation: (.+) · does not change the API record\.$/, (_m, name) => `Anotación local de inbox: ${name} · no modifica el registro del API.`],
        [/^The local annotation points to intake (.+), which is no longer available\.$/, (_m, intakeId) => `La anotación local apunta al intake ${intakeId}, que ya no está disponible.`],
        [/^Could not load claims: (.*)$/, (_m, error) => `No se pudieron cargar claims: ${error}`],
        [/^Draft (.+) is no longer in the Inbox; this demo link is orphaned\.$/, (_m, draftId) => `El borrador ${draftId} ya no está en el inbox; este vínculo demo quedó huérfano.`],
        [/^Demo link: (.+) · load the Inbox to verify the current status\.$/, (_m, value) => `Vínculo demo: ${value} · carga el inbox para comprobar el estado vigente.`],
        [/^Demo link: (.+) · (intake under human review|intake pending classification)\. No real association\.$/, (_m, value, status) => `Vínculo demo: ${value} · ${translatePortalPreviewText(status, 'es')}. Sin asociación real.`],
        [/^Metadata rejected by policy \((.+)\); no entry was created\.$/, (_m, reason) => `Metadatos rechazados por la política (${reason}); no se creó una entrada.`],
        [/^Metadata rejected by policy \((.+)\); no file was stored\.$/, (_m, reason) => `Metadatos rechazados por la política (${reason}); no se guardó un archivo.`],
        [/^Loaded (\d+) authorized claims; select the correct claim\.$/, (_m, count) => `Cargados ${count} claims autorizados; selecciona el expediente correcto.`],
        [/^Loaded (\d+) authorized claims\.$/, (_m, count) => `Cargados ${count} claims autorizados.`],
        [/^Delete only this synthetic metadata record\? The OCS claim metadata-only record will be kept\.$/, () => '¿Eliminar solo este registro ficticio de metadatos? La ficha metadata-only del expediente OCS se conservará.'],
        [/^Delete only this synthetic metadata record\? No files will be deleted because there are no bytes\.$/, () => '¿Eliminar solo este registro ficticio de metadatos? No se borrarán archivos porque no hay bytes.'],
      ];
  for (const [pattern, render] of patterns) {
    const match = text.match(pattern);
    if (match) return render(...match);
  }
  return null;
}

const portalPreviewTranslatedTextNodes = new WeakMap();

function translatePortalTextNode(node, language) {
  if (!node || node.nodeType !== 3) return false;
  if(node.parentElement?.closest?.('[data-staff-claim-preparation-locale]'))return localizeStaffClaimCreateTextNode(node,language);
  const original = node.nodeValue || '';
  const previousTranslation = portalPreviewTranslatedTextNodes.get(node);
  if (previousTranslation?.language === normalizePortalLanguage(language) && previousTranslation.value === original) return false;
  const trimmed = original.trim();
  if (!trimmed || node.parentElement?.closest?.('[data-portal-translate="off"]')) return false;
  const localTaskText=node.parentElement?.closest?.('.local-api-tasks-panel')?translateLocalTaskRuntimeText(trimmed,language):null;
  const staffTaskText=node.parentElement?.closest?.('.ocs-staff-claim-tasks')?translateStaffTaskRuntimeText(trimmed,language,{proofKind:node.parentElement?.getAttribute?.('data-staff-task-proof-state')??null}):null;
  const calendarText=node.parentElement?.closest?.('.ocs-staff-claim-calendar')?translateStaffCalendarRuntimeText(trimmed,language):null;
  const workflowText=node.parentElement?.closest?.('.ocs-staff-claim-workflow')?(translateStaffClaimWorkflowText(trimmed,language)??trimmed):null;
  const inboxCommandText=node.parentElement?.closest?.('[data-task-command-panel]')?translateInboxRuntimeText(trimmed,language,{command:true}):null;
  const translated = workflowText ?? calendarText ?? staffTaskText ?? localTaskText ?? inboxCommandText ?? translatePortalPreviewText(trimmed, language);
  if (translated === trimmed) return false;
  const leading = original.match(/^\s*/)?.[0] || '';
  const trailing = original.match(/\s*$/)?.[0] || '';
  node.nodeValue = `${leading}${translated}${trailing}`;
  portalPreviewTranslatedTextNodes.set(node, { language: normalizePortalLanguage(language), value: node.nodeValue });
  return true;
}

function translatePortalElementAttributes(element, language, attributes = ['title', 'aria-label', 'aria-description', 'placeholder', 'alt']) {
  if (!element || element.nodeType !== 1 || element.closest?.('[data-staff-portal-inbox], [data-staff-client-relations]')) return false;
  if(element.closest?.('[data-staff-claim-preparation-locale]'))return localizeStaffClaimCreateAttributes(element,language);
  let changed = false;
  const localTask=Boolean(element.closest?.('.local-api-tasks-panel'));
  const names=localTask?[...attributes,'data-label']:attributes;
  for (const attribute of names) {
    if(localTask&&attribute==='aria-label'&&element.dataset?.localTaskFocus!==undefined)continue;
    const value = element.getAttribute?.(attribute);
    if (!value) continue;
    const staffTask=Boolean(element.closest?.('.ocs-staff-claim-tasks'));
    const calendarText=element.closest?.('.ocs-staff-claim-calendar')?translateStaffCalendarRuntimeText(value,language):null;
    const workflowText=element.closest?.('.ocs-staff-claim-workflow')?(translateStaffClaimWorkflowText(value,language)??value):null;
    const translated = workflowText ?? calendarText ?? (staffTask?translateStaffTaskRuntimeText(value,language):null) ?? (localTask?translateLocalTaskRuntimeText(value,language):null) ?? translatePortalPreviewText(value, language);
    if (translated !== value) { element.setAttribute(attribute, translated); changed = true; }
  }
  return changed;
}

export function applyPortalPreviewLanguage(root, language) {
  if (!root) return normalizePortalLanguage(language);
  const normalized = normalizePortalLanguage(language);
  if (root.dataset && root.dataset.portalLanguageRequested !== normalized) root.dataset.portalLanguageRequested = normalized;
  if (!isPortalPreviewTranslationReady(normalized)) {
    if (root.dataset) root.dataset.portalTranslationLoading = 'true';
    void loadPortalPreviewTranslations(normalized).then(() => {
      if (!root.dataset || root.dataset.portalLanguageRequested !== normalized) return;
      delete root.dataset.portalTranslationLoading;
      delete root.dataset.portalTranslationError;
      applyPortalPreviewLanguage(root, normalized);
    }).catch(() => {
      if (root.dataset?.portalLanguageRequested === normalized) {
        delete root.dataset.portalTranslationLoading;
        root.dataset.portalTranslationError = normalized;
      }
    });
    return normalized;
  }
  if (root.dataset) {
    delete root.dataset.portalTranslationLoading;
    delete root.dataset.portalTranslationError;
  }
  refreshStaffSourceLanguage(root,normalized);
  refreshStaffClaimWorkflowAssigneeLabels(root,normalized);
  refreshStaffPortfolioFilterLabels(root,normalized);
  refreshStaffClientTableLabels(root,normalized);
  refreshStaffClaimColumnLabels(root,normalized);
  refreshRecordCustomValuesLabels(root,normalized);
  refreshClientIntakeLabels(root,normalized);
  refreshStaffClaimCreateLabels(root,normalized);
  const document = root.ownerDocument || globalThis.document;
  const showText = document?.defaultView?.NodeFilter?.SHOW_TEXT ?? 4;
  const walker = document?.createTreeWalker?.(root, showText);
  if (walker) {
    let node = walker.nextNode();
    while (node) {
      translatePortalTextNode(node, normalized);
      node = walker.nextNode();
    }
  }
  const attributes = ['title', 'aria-label', 'aria-description', 'placeholder', 'alt'];
  for (const element of [root, ...(root.querySelectorAll?.('*') || [])]) {
    translatePortalElementAttributes(element, normalized, attributes);
  }
  root.querySelectorAll?.('[data-portal-language-toggle]').forEach((button) => {
    const label = normalized === 'es' ? 'View in English' : 'View as Spanish';
    if (button.textContent !== label) button.textContent = label;
    if (button.getAttribute?.('aria-label') !== label) button.setAttribute('aria-label', label);
  });
  root.dataset.portalLanguage = normalized;
  return normalized;
}

export function observePortalPreviewLanguage(root, getLanguage) {
  if (!root || !root.dataset || root.dataset.portalTranslationObserver === 'true') return false;
  const Observer = root.ownerDocument?.defaultView?.MutationObserver || globalThis.MutationObserver;
  if (!Observer || typeof getLanguage !== 'function') return false;
  root.dataset.portalLanguage ||= normalizePortalLanguage(getLanguage());
  root.dataset.portalTranslationObserver = 'true';
  const observer = new Observer((records) => {
    const language = normalizePortalLanguage(getLanguage());
    if (root.dataset.portalLanguage !== language || !isPortalPreviewTranslationReady(language)) {
      if (root.dataset.portalTranslationLoading === 'true') return;
      applyPortalPreviewLanguage(root, language);
      return;
    }
    const changedTextNodes = new Set();
    const addedElements = new Set();
    const changedAttributes = new Map();
    for (const record of records) {
      if (record.type === 'characterData') {
        const previousTranslation = portalPreviewTranslatedTextNodes.get(record.target);
        if (previousTranslation?.language !== language || previousTranslation.value !== record.target?.nodeValue) changedTextNodes.add(record.target);
      } else if (record.type === 'childList') {
        record.addedNodes?.forEach((node) => {
          if (node.nodeType === 3) changedTextNodes.add(node);
          else if (node.nodeType === 1) addedElements.add(node);
        });
      } else if (record.type === 'attributes') {
        changedAttributes.set(record.target, [...(changedAttributes.get(record.target) || []), record.attributeName]);
      }
    }

    const isInsideAddedElement = (node) => {
      let parent = node?.parentElement;
      while (parent && parent !== root) {
        if (addedElements.has(parent)) return true;
        parent = parent.parentElement;
      }
      return false;
    };
    for (const element of addedElements) {
      let parent = element.parentElement;
      let nested = false;
      while (parent && parent !== root) {
        if (addedElements.has(parent)) { nested = true; break; }
        parent = parent.parentElement;
      }
      if (!nested) applyPortalPreviewLanguage(element, language);
    }
    for (const node of changedTextNodes) {
      if (!isInsideAddedElement(node)) translatePortalTextNode(node, language);
    }
    for (const [element, attributes] of changedAttributes) {
      if (!isInsideAddedElement(element)) translatePortalElementAttributes(element, language, [...new Set(attributes)]);
    }
  });
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['title', 'aria-label', 'aria-description', 'placeholder', 'alt'],
  });
  return true;
}
