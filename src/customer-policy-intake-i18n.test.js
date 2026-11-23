import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { translateCustomerPolicyIntakeText } from './customer-policy-intake-i18n.js';

test('Customer 360 policy intake and reviewed-draft application copy is bilingual', () => {
  const pairs = [
    ['Crear perfil de cliente · demo local', 'Create customer profile · local demo'],
    ['Opción de carga de póliza', 'Policy upload option'],
    ['Upload Policy · continuar a carga demo', 'Upload Policy · continue to demo upload'],
    ['Completa el nombre del perfil; después puedes cargar una póliza a cuarentena local. No hay OCR ni IA conectados.', 'Enter the profile name; then you can upload a policy to local quarantine. OCR and AI are not connected.'],
    ['Perfil creado. Siguiente paso: carga una póliza en cuarentena local; el escaneo debe completarse y OCR/IA permanece desactivado.', 'Profile created. Next, upload a policy to local quarantine; it must pass a scan and OCR/AI remains disabled.'],
    ['O escribe la información del cliente manualmente. Se guardan solo datos ficticios en la base local.', 'Or enter customer information manually. Only fictional data is saved in the local database.'],
    ['Nombre del cliente', 'Customer name'], ['Teléfono', 'Phone'],
    ['Creando perfil…', 'Creating profile…'], ['Reintentar misma alta', 'Retry the same submission'], ['Crear perfil manualmente', 'Create profile manually'],
    ['Guía de expediente', 'Case setup guide'],
    ['Validando progreso y permisos del expediente…', 'Checking case progress and permissions…'],
    ['El progreso aparecerá cuando se valide el perfil y los permisos de API.', 'Progress will appear after the profile and API permissions are verified.'],
    ['Requisitos del expediente', 'Case requirements'],
    ['Perfil del cliente', 'Customer profile'], ['Propiedad', 'Property'], ['Policyholder', 'Policyholder'], ['Póliza', 'Policy'], ['Hipoteca', 'Mortgage'], ['Claim', 'Claim'],
    ['· requerido', '· required'], ['· opcional', '· optional'],
    ['Completado', 'Completed'], ['Pendiente', 'Pending'], ['Opcional', 'Optional'], ['No visible para este rol', 'Not visible to this role'], ['No se pudo validar', 'Could not verify'], ['Verificando', 'Checking'],
    ['Abrir', 'Open'], ['Continuar', 'Continue'], ['Reintentar', 'Retry'],
    ['Propiedad y policyholder listos. La póliza y la hipoteca son opcionales; la creación del claim sigue validando permisos en la API.', 'Property and policyholder are ready. Policy and mortgage are optional; claim creation still validates permissions in the API.'],
    ['La guía resume conteos de API autorizados; un permiso ausente o error no se interpreta como dato faltante.', 'The guide summarizes authorized API counts; a missing permission or error is not treated as missing data.'],
    ['Borrador manual · sin IA', 'Manual draft · no AI'],
    ['Extracción automática de póliza', 'Automatic policy extraction'],
    ['Extracción automática', 'Automatic extraction'],
    ['En cuarentena · escaneo pendiente', 'Quarantined · scan pending'],
    ['El archivo permanece en cuarentena. No se puede extraer, revisar ni aplicar hasta que el análisis configurado finalice.', 'The file remains in quarantine. It cannot be extracted, reviewed, or applied until the configured scan finishes.'],
    ['Actualizar estado del escaneo', 'Refresh scan status'], ['Actualizando…', 'Refreshing…'],
    ['Escaneo rechazado', 'Scan rejected'],
    ['No se habilitan extracción ni aplicación. Revisa el estado con Administración y carga una copia admitida si corresponde.', 'Extraction and application are disabled. Review the status with Administration and upload an accepted copy if appropriate.'],
    ['Escaneo limpio confirmado', 'Clean scan confirmed'],
    ['Siguientes pasos: crear o cargar un borrador, enviarlo a revisión humana y aplicar solo los campos aprobados.', 'Next steps: create or load a draft, submit it for human review, and apply only approved fields.'],
    ['Archivo aún no disponible', 'File not yet available'],
    ['La metadata por sí sola no habilita extracción, revisión ni aplicación.', 'Metadata alone does not enable extraction, review, or application.'],
    ['Demo local · ningún servicio externo está conectado. La solicitud se acepta solo si el servidor tiene worker y política aprobada; la IA/OCR permanece apagada por defecto.', 'Local demo · no external service is connected. A request is accepted only when the server has a worker and an approved policy; AI/OCR remains off by default.'],
    ['Disponible cuando el documento esté interno, disponible y escaneado limpio.', 'Available when the document is internal, available, and has passed a clean scan.'],
    ['Ya hay una extracción en curso para este documento.', 'An extraction is already in progress for this document.'],
    ['Solicitar extracción', 'Request extraction'],
    ['Este rol puede consultar jobs autorizados, pero no solicitar ni cancelar extracción.', 'This role can view authorized jobs, but cannot request or cancel an extraction.'],
    ['Cargando historial de extracción…', 'Loading extraction history…'],
    ['No hay solicitudes de extracción para este documento.', 'There are no extraction requests for this document.'],
    ['La respuesta de borradores de extracción no es válida.', 'The extraction draft response is invalid.'],
    ['Tu rol demo no puede leer este borrador de extracción.', 'Your demo role cannot read this extraction draft.'],
    ['Borrador cargado desde su job y validado dentro del expediente. Requiere revisión humana antes de aplicar cambios.', 'Draft loaded from its job and validated in the case file. Human review is required before applying changes.'],
    ['El borrador no está disponible para este rol o ya no pertenece a un documento visible. No se mostraron sus campos.', 'The draft is unavailable to this role or no longer belongs to a visible document. Its fields were not shown.'],
    ['Tu rol demo no puede solicitar extracción para este documento.', 'Your demo role cannot request extraction for this document.'],
    ['La extracción requiere un documento interno, disponible y escaneado limpio.', 'Extraction requires an internal, available document that has passed a clean scan.'],
    ['¿Solicitar la extracción del documento de póliza? El API local solo acepta el job si hay un worker y una política aprobada; este demo mantiene el proveedor apagado y no envía nada a servicios externos.', 'Request extraction of the policy document? The local API accepts the job only when a worker and approved policy are available; this demo keeps the provider off and sends nothing to external services.'],
    ['La cola de extracción local está apagada o no tiene una política aprobada; no se creó ningún job ni se envió el documento.', 'The local extraction queue is off or has no approved policy; no job was created and the document was not sent.'],
    ['Ya existe un job activo para esta póliza; actualiza el historial antes de solicitar otro.', 'An active job already exists for this policy; refresh the history before requesting another.'],
    ['¿Cancelar este job local que aún está en cola?', 'Cancel this local job that is still queued?'],
    ['Cancelando job de extracción…', 'Canceling extraction job…'],
    ['Demo local. Upload Policy guarda archivos en cuarentena privada en este servidor local; nada se envía a Claim Wizard, Gmail, IA ni otros servicios. El escaneo queda pendiente; OCR y extracción automática están desactivados.', 'Local demo. Upload Policy stores files in private quarantine on this local server; nothing is sent to Claim Wizard, Gmail, AI, or other services. Scanning remains pending; OCR and automatic extraction are disabled.'],
    ['Upload Policy requiere Admin o visibilidad Mortgage para este rol. documents.write no basta; no se habilita el intake.', 'Upload Policy requires Admin or Mortgage visibility for this role. documents.write alone is not enough; intake is disabled.'],
    ['＋ Upload Policy · cuarentena local', '＋ Upload Policy · local quarantine'],
    ['Las pólizas están disponibles para este rol. Los documentos de póliza están ocultos porque el rol no tiene permiso para leer documentos.', 'Policies are available to this role. Policy documents are hidden because the role does not have permission to read documents.'],
    ['Selecciona PDF, JPEG o PNG · máximo 10 MB', 'Select PDF, JPEG, or PNG · 10 MB maximum'],
    ['Los archivos se guardan en cuarentena privada en este servidor local. No se envían a Claim Wizard, Gmail, IA ni otros servicios. Deben completar un escaneo antes de revisión; OCR y extracción automática permanecen desactivados.', 'Files are stored in private quarantine on this local server. They are not sent to Claim Wizard, Gmail, AI, or other services. They must pass a scan before review; OCR and automatic extraction remain disabled.'],
    ['Usa un PDF, JPEG o PNG de hasta 10 MB con nombre de archivo válido.', 'Use a PDF, JPEG, or PNG up to 10 MB with a valid file name.'],
    ['Selecciona un archivo de póliza o usa el PDF sintético de demo.', 'Select a policy file or use the synthetic demo PDF.'],
    ['Cargar archivo a cuarentena', 'Upload file to quarantine'], ['Usar PDF sintético de demo', 'Use synthetic demo PDF'], ['Cargando…', 'Uploading…'], ['Cancelar', 'Cancel'],
    ['Asociar a póliza existente (opcional)', 'Link to existing policy (optional)'],
    ['Sin póliza · solo expediente del cliente', 'No policy · customer file only'],
    ['Todavía no hay documentos de póliza de demo para este cliente.', 'There are no demo policy documents for this customer yet.'],
    ['Cargando archivo a cuarentena privada local…', 'Uploading file to private local quarantine…'],
    ['Cargando PDF sintético a cuarentena privada local…', 'Uploading synthetic PDF to private local quarantine…'],
    ['PDF sintético guardado en cuarentena privada local. Escaneo pendiente; OCR/IA y servicios externos desactivados.', 'Synthetic PDF saved to private local quarantine. Scan pending; OCR/AI and external services are off.'],
    ['Archivo guardado en cuarentena privada local. Escaneo pendiente; OCR/IA y servicios externos desactivados.', 'File saved to private local quarantine. Scan pending; OCR/AI and external services are off.'],
    ['No se pudo cargar el documento: ', 'The document could not be uploaded: '],
    ['＋ Borrador manual de extracción', '＋ Manual extraction draft'],
    ['Extracción y revisión deshabilitadas hasta que el archivo esté interno, disponible y escaneado limpio.', 'Extraction and review are disabled until the file is internal, available, and has passed a clean scan.'],
    ['Enviar a revisión', 'Send for review'], ['Selecciona únicamente los campos que apruebas.', 'Select only the fields you approve.'],
    ['Nota de revisión interna (opcional)', 'Internal review note (optional)'], ['Aprobar selección', 'Approve selection'],
    ['Cargar más borradores', 'Load more drafts'], ['Cargar más documentos', 'Load more documents'],
    ['Editar metadata', 'Edit metadata'], ['Nombre del archivo', 'File name'], ['Guardar nombre', 'Save name'],
    ['Archivar archivo', 'Archive file'], ['Archivar metadata', 'Archive metadata'], ['Restaurar archivo', 'Restore file'], ['Restaurar metadata', 'Restore metadata'],
    ['Guardando…', 'Saving…'], ['Cargando documentos…', 'Loading documents…'], ['Reintentar documentos', 'Retry documents'], ['Reintentar borradores', 'Retry drafts'],
    ['＋ Añadir policyholder', '＋ Add policyholder'],
    ['Nombres sintéticos. No se exponen emails ni teléfonos. Los cambios son locales y se reflejan en los claims vinculados.', 'Synthetic names. Emails and phone numbers are not exposed. Changes are local and reflected in linked claims.'],
    ['La lista está oculta para este rol porque requiere lectura del cliente y permiso de claims.', 'This list is hidden for this role because it requires customer read and claims permissions.'],
    ['Acciones pausadas: vuelve a validar el archivo origen antes de continuar.', 'Actions paused: validate the source file again before continuing.'],
    ['Aprobado por revisor', 'Approved by reviewer'], ['campos. No se han aplicado al expediente.', 'fields. Nothing has been applied to the case file.'],
    ['Aplicado por actor local', 'Applied by local actor'], ['fecha registrada', 'recorded date'],
    ['Reintentar pestaña', 'Retry tab'], ['Solo se puede corregir metadata antes de cargar bytes.', 'Metadata can only be corrected before file bytes are uploaded.'],
    ['Editar borrador de extracción', 'Edit extraction draft'],
    ['Captura campos detectados usando datos ficticios. Completa confidence (0–1) y página de origen para cada valor. Este formulario no lee el archivo ni llama a un modelo.', 'Enter detected fields using fictional data. Complete confidence (0–1) and source page for every value. This form does not read the file or call a model.'],
    ['Cliente', 'Customer'], ['Nombre visible', 'Display name'], ['Dirección', 'Address'], ['Estado (2 letras)', 'State (2 letters)'],
    ['Aseguradora', 'Carrier'], ['Número de póliza', 'Policy number'], ['Vigencia desde', 'Effective date'], ['Vigencia hasta', 'Expiration date'],
    ['Prestamista', 'Lender'], ['Estado del préstamo', 'Loan status'], ['Estado de escrow', 'Escrow status'], ['Tipo de pérdida', 'Loss type'], ['Fecha de pérdida', 'Loss date'],
    ['Confianza', 'Confidence'], ['Página', 'Page'], ['No especificado', 'Not specified'], ['Guardar cambios', 'Save changes'], ['Crear borrador', 'Create draft'], ['Cancelar', 'Cancel'],
    ['Precargar ejemplo sintético', 'Load synthetic example'],
    ['Elige registros existentes o marca explícitamente un alta nueva. Los registros se validan y guardan juntos en una transacción; aprobar el borrador nunca crea entidades.', 'Choose existing records or explicitly mark a new record. Records are validated and saved together in one transaction; approving the draft never creates entities.'],
    ['Propiedad del cliente', 'Customer property'],
    ['Póliza existente o nueva', 'Existing or new policy'],
    ['Póliza activa vinculada al nuevo claim', 'Active policy linked to the new claim'],
    ['Crear nueva póliza con los campos aprobados', 'Create a new policy with the approved fields'],
    ['Confirmo la creación de una póliza nueva', 'I confirm creation of a new policy'],
    ['Hipoteca existente', 'Existing mortgage'],
    ['Claim abierto', 'Open claim'],
    ['Policyholders vinculados al claim', 'Policyholders linked to the claim'],
    ['Faltan relaciones activas o permisos para aplicar todos los campos aprobados. Crea o vincula los registros requeridos y vuelve a cargar el borrador.', 'Active relationships or permissions are missing to apply all approved fields. Create or link the required records, then reload the draft.'],
    ['Aplicar campos aprobados', 'Apply approved fields'],
    ['Hay metadata técnica de un flujo anterior de carga. Esta demo ya no envía archivos; puedes borrar esa clave local pendiente.', 'Technical metadata remains from an earlier upload flow. This demo no longer sends files; you can clear the pending local key.'],
    ['Borrar clave local anterior', 'Clear previous local key'],
    ['¿Borrar la clave técnica anterior de carga de esta demo? No se eliminarán documentos ya registrados.', 'Clear this demo’s previous technical upload key? Documents already registered will not be deleted.'],
    ['Ejemplo cargado · estos valores son ficticios; no se leyeron bytes del PDF ni se llamó a IA. Puedes editar cada campo antes de guardar.', 'Example loaded · these values are fictional; no PDF bytes were read and no AI was called. You can edit every field before saving.'],
    ['No se pudo cargar el ejemplo en este formulario.', 'Could not load the example into this form.'],
    ['¿Enviar este borrador a revisión humana? No se aplicarán cambios al cliente.', 'Send this draft for human review? No changes will be applied to the customer.'],
    ['Selecciona al menos un campo para aprobar.', 'Select at least one field to approve.'],
    ['¿Aprobar este borrador? La decisión no actualiza entidades.', 'Approve this draft? The decision does not update entities.'],
    ['¿Rechazar este borrador? La decisión no actualiza entidades.', 'Reject this draft? The decision does not update entities.'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translateCustomerPolicyIntakeText(spanish, 'en'), english, `English copy for ${spanish}`);
    assert.equal(translateCustomerPolicyIntakeText(english, 'es'), spanish, `Spanish copy for ${english}`);
  }
  for (const [key, spanish, english] of [['active', 'Activo', 'Active'], ['paid_off', 'Pagado', 'Paid off'], ['water', 'Agua', 'Water'], ['hurricane', 'Huracán', 'Hurricane']]) {
    assert.equal(translateCustomerPolicyIntakeText(key, 'es'), spanish);
    assert.equal(translateCustomerPolicyIntakeText(key, 'en'), english);
  }
  assert.equal(translateCustomerPolicyIntakeText('Póliza · application/pdf · available_internal · escaneo clean · interno · asociada a póliza', 'en'), 'Policy · application/pdf · Available internally · scan Clean · Internal · linked to policy');
  assert.equal(translateCustomerPolicyIntakeText('Policy · application/pdf · Available internally · scan Clean · Internal · linked to policy', 'es'), 'Póliza · application/pdf · Disponible internamente · escaneo Limpio · interno · asociada a póliza');
  assert.equal(translateCustomerPolicyIntakeText('En cola · 2 intento(s)', 'en'), 'Queued · 2 attempt(s)');
  assert.equal(translateCustomerPolicyIntakeText('Borrador · pending_review · v3', 'en'), 'Draft · Pending review · v3');
  assert.equal(translateCustomerPolicyIntakeText('Source: automated extraction · DemoVendor / model-x · v1 · Created 11/3/2026 · fields 4', 'es'), 'Origen: extracción automatizada · DemoVendor / model-x · v1 · Creado 11/3/2026 · campos 4');
  assert.equal(translateCustomerPolicyIntakeText('Applied by local actor · 11/3/2026 · version 4.', 'es'), 'Aplicado por actor local · 11/3/2026 · versión 4.');
  assert.equal(translateCustomerPolicyIntakeText('No se pudieron consultar los documentos de póliza: demo error 429', 'en'), 'Policy documents could not be loaded: demo error 429');
  assert.equal(translateCustomerPolicyIntakeText('Policy documents could not be loaded: demo error 429', 'es'), 'No se pudieron consultar los documentos de póliza: demo error 429');
});

test('Customer 360 directory search, empty, loading, pagination, and retry copy is bilingual', () => {
  const pairs = [
    ['Buscar en el directorio', 'Search the directory'],
    ['Nombre o referencia del cliente', 'Customer name or reference'],
    ['Buscando…', 'Searching…'], ['Buscar', 'Search'], ['Limpiar búsqueda', 'Clear search'],
    ['Cliente activo', 'Active client'], ['Buscando clientes…', 'Searching clients…'],
    ['No se pudo cargar el directorio', 'Could not load the directory'], ['Sin resultados', 'No results'],
    ['No hay clientes visibles', 'No visible clients'], ['Reintentar directorio', 'Retry directory'],
    ['Actualizar directorio', 'Refresh directory'], ['Cargando clientes…', 'Loading clients…'],
    ['Cargar más clientes', 'Load more clients'],
    ['No se pudo verificar el directorio autorizado. Reintenta antes de consultar el expediente.', 'Could not verify the authorized directory. Retry before opening a customer record.'],
    ['No se encontraron clientes para esta búsqueda en los registros visibles para este rol.', 'No clients matching this search are visible to this role.'],
    ['Este rol no tiene clientes visibles. Crea un cliente si tu permiso lo permite o cambia de perspectiva demo.', 'This role has no visible clients. Create one if permitted, or switch the demo role.'],
    ['No se pudo cargar la siguiente página de clientes. Inténtalo de nuevo.', 'Could not load the next page of clients. Try again.'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translateCustomerPolicyIntakeText(spanish, 'en'), english);
    assert.equal(translateCustomerPolicyIntakeText(english, 'es'), spanish);
  }
});

test('Customer 360 API shell, role-gated tabs, and refresh controls are bilingual', async () => {
  const pairs = [
    ['Clientes · API local', 'Customers · Local API'],
    ['Directorio y expediente conectado a datos sintéticos persistidos localmente.', 'Directory and customer record connected to synthetic data stored locally.'],
    ['Perfil conectado · API local', 'Connected profile · Local API'],
    ['API local con datos sintéticos aislados del mock visual · no consulta cuentas externas.', 'Local API with synthetic data isolated from the visual mock · no external accounts are queried.'],
    ['Entorno local de desarrollo: el rol se representa con un actor fijo de prueba. Esto no es autenticación y no debe exponerse fuera de 127.0.0.1.', 'Local development environment: the role is represented by a fixed test actor. This is not authentication and must not be exposed outside 127.0.0.1.'],
    ['Consultando…', 'Loading…'], ['Actualizar', 'Refresh'], ['＋ Nuevo cliente', '＋ New client'],
    ['Resuelve primero el intento de alta anterior antes de iniciar otro.', 'Resolve the previous creation attempt before starting another.'],
    ['Datos API del cliente sintético', 'Synthetic customer API data'],
    ['Verificando clientes visibles para este rol.', 'Checking clients visible to this role.'],
    ['No se pudo verificar el directorio autorizado.', 'Could not verify the authorized directory.'],
    ['No hay un cliente visible seleccionado para este rol.', 'No visible customer is selected for this role.'],
    ['Esta pestaña no está disponible.', 'This tab is unavailable.'],
    ['No se pudo verificar la política de visibilidad de hipotecas.', 'Could not verify the mortgage visibility policy.'],
    ['Hipotecas ocultas por la política de acceso de la agencia.', 'Mortgages are hidden by the agency access policy.'],
    ['Reintentar pestaña', 'Retry tab'], ['Cliente', 'Customer'], ['Claims', 'Claims'],
    ['Documentos', 'Documents'], ['Propiedades', 'Properties'], ['Pólizas', 'Policies'],
    ['Hipotecas', 'Mortgages'], ['Actividad', 'Activity'], ['Notas internas', 'Internal notes'],
    ['Reintentar la carga de', 'Retry loading'], ['la pestaña actual', 'the current tab'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translateCustomerPolicyIntakeText(spanish, 'en'), english);
    assert.equal(translateCustomerPolicyIntakeText(english, 'es'), spanish);
  }
  assert.equal(translateCustomerPolicyIntakeText('Sin permiso: claims.read + activity.read', 'en'), 'Missing permission: claims.read + activity.read');
  const source = (await Promise.all([readFile(new URL('./full-demo.js', import.meta.url), 'utf8'),readFile(new URL('./customer-workspace-view.js', import.meta.url), 'utf8')])).join('\n');
  const renderer = source.match(/function renderLocalCustomerWorkspace\(\)\{([\s\S]*?)\nfunction renderLocalCustomFields/)?.[1] || '';
  for (const text of ['Clientes · API local', 'Directorio y expediente conectado a datos sintéticos persistidos localmente.', 'Perfil conectado · API local', 'Datos API del cliente sintético']) {
    assert.ok(renderer.includes(`translateCustomerPolicyIntakeText('${text}'`), `renderer must translate: ${text}`);
  }
  assert.match(renderer, /warning\.textContent=translateCustomerPolicyIntakeText\(/);
  assert.match(renderer, /b\.textContent=translateCustomerPolicyIntakeText\(label,state\.uiLanguage\)/);
});

test('Customer 360 client profile and linked policyholder controls localize without translating entered names or values', async () => {
  const pairs = [
    ['Nombre', 'Name'], ['Email', 'Email'], ['Teléfono', 'Phone'], ['Estado', 'Status'], ['Versión', 'Version'],
    ['Guardar perfil', 'Save profile'], ['Cancelar', 'Cancel'], ['Oculto por policy', 'Hidden by policy'],
    ['Editar perfil local', 'Edit local profile'], ['Eliminar cliente', 'Delete customer'],
    ['Policyholders vinculados', 'Linked policyholders'],
    ['Nombres sintéticos. No se exponen emails ni teléfonos. Los cambios son locales y se reflejan en los claims vinculados.', 'Synthetic names. Emails and phone numbers are not exposed. Changes are local and reflected in linked claims.'],
    ['La lista está oculta para este rol porque requiere lectura del cliente y permiso de claims.', 'This list is hidden for this role because it requires customer read and claims permissions.'],
    ['No hay policyholders archivados.', 'There are no archived policyholders.'], ['No hay policyholders activos.', 'There are no active policyholders.'],
    ['Editar', 'Edit'], ['Archivar', 'Archive'], ['Restaurar', 'Restore'], ['Eliminar', 'Delete'],
    ['Archivar propiedad', 'Archive property'], ['Archivar póliza', 'Archive policy'],
    ['Restaurar propiedad', 'Restore property'], ['Restaurar póliza', 'Restore policy'],
    ['Nombre del policyholder', 'Policyholder name'], ['Crear policyholder', 'Create policyholder'],
    ['No se pudieron cargar los policyholders. Reintenta.', 'Could not load policyholders. Try again.'],
    ['Reintentar', 'Retry'], ['Guardar cambios', 'Save changes'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translateCustomerPolicyIntakeText(spanish, 'en'), english);
    assert.equal(translateCustomerPolicyIntakeText(english, 'es'), spanish);
  }
  assert.equal(translateCustomerPolicyIntakeText('Activo · versión 3', 'en'), 'Active · version 3');
  assert.equal(translateCustomerPolicyIntakeText('Archived · version 3', 'es'), 'Archivado · versión 3');
  const source = (await Promise.all([readFile(new URL('./full-demo.js', import.meta.url), 'utf8'),readFile(new URL('./customer-workspace-view.js', import.meta.url), 'utf8')])).join('\n');
  const renderer = source.match(/function renderLocalCustomerWorkspace\(\)\{([\s\S]*?)\nfunction renderLocalCustomFields/)?.[1] || '';
  const holderForm = source.match(/function renderLocalPolicyholderForm\(item=null\)\{([\s\S]*?)\n\}/)?.[0] || '';
  assert.match(renderer, /localizeCustomerPolicyTree\(rows,state\.uiLanguage\)/);
  assert.match(renderer, /localizeCustomerPolicyTree\(policyholderPanel,state\.uiLanguage\)/);
  assert.match(renderer, /val\.setAttribute\('data-ocs-locale-preserve',''\)/);
  assert.match(renderer, /name\.setAttribute\('data-ocs-locale-preserve',''\);name\.textContent=item\.displayName/);
  assert.match(holderForm, /localizeCustomerPolicyTree\(form,state\.uiLanguage\)/);
});

test('Customer 360 policy and directory workflows use the policy-intake bilingual translator', async () => {
  const source = (await Promise.all([readFile(new URL('./full-demo.js', import.meta.url), 'utf8'),readFile(new URL('./customer-workspace-view.js', import.meta.url), 'utf8')])).join('\n');
  assert.match(source, /import\('\.\/customer-policy-intake-i18n\.js'\)/);
  assert.match(source, /import\('\.\/customer-mortgage-i18n\.js'\)/);
  assert.match(source, /function loadCustomerPolicyIntakeI18n\(\)/);
  assert.match(source, /local-customer-i18n-loading/);
  assert.match(source, /customerPolicyIntakeI18nError/);
  const draftEditor = source.match(/function renderLocalPolicyDraftEditor\(documentId,draft=null\)[\s\S]*?\n\}/)?.[0] || '';
  assert.match(draftEditor, /policyIntakeText\(groupLabel\)/);
  assert.match(draftEditor, /policyIntakeText\(labelText\)/);
  assert.match(draftEditor, /policyIntakeText\('Confianza'\)/);
  const applyEditor = source.match(/function renderLocalPolicyApplyEditor\(editor\)[\s\S]*?\nfunction filterLocalPolicyApplyTargets/)?.[0] || '';
  assert.match(applyEditor, /policyIntakeText\('Elige registros existentes o marca explícitamente/);
  assert.match(applyEditor, /policyIntakeText\(labelText\)/);
  assert.match(applyEditor, /policyIntakeText\(editor\.policyholderMoreBusy\?/);
  const retry = source.match(/function renderLocalPolicyUploadRetry\(container\)[\s\S]*?\nfunction renderLocalPolicyholderForm/)?.[0] || '';
  assert.match(retry, /policyIntakeText\('Hay metadata técnica/);
  assert.match(retry, /policyIntakeText\('Borrar clave local anterior'\)/);
  assert.match(source, /translateCustomerPolicyIntakeText\(`\$\{decision==='approve'\?/);
  assert.match(source, /function localizeCustomerPolicyTree\(root, locale\)/);
  assert.match(source, /localizeCustomerPolicyTree\(content,state\.uiLanguage\)/);
  assert.match(source, /name\.setAttribute\('data-ocs-locale-preserve',''\)/);
  const scanGuidance = source.match(/function renderLocalPolicyScanGuidance\(item\)[\s\S]*?\nfunction localPolicyExtractionJobPage/)?.[0] || '';
  assert.match(scanGuidance, /refresh\.dataset\.policyScanRefresh=item\.id/);
  assert.match(scanGuidance, /item\.scanStatus==='pending'\|\|\(item\.status==='quarantined'&&item\.scanStatus!=='rejected'\)/);
  assert.match(scanGuidance, /item\.scanStatus==='rejected'/);
  assert.match(scanGuidance, /item\.scanStatus==='clean'&&item\.status==='available_internal'/);
  assert.match(source, /data-policy-scan-refresh/);
});
