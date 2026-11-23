const policyIntakeTextPairs = [
  ['Tareas de cliente', 'Client tasks'],
  ['Solo tareas vinculadas directamente a este cliente. Las tareas de sus claims se consultan dentro de cada expediente.', 'Only tasks linked directly to this client. Tasks linked to claims are available within each case file.'],
  ['Este cliente no tiene tareas directas visibles.', 'This client has no visible direct tasks.'],
  ['＋ Nueva tarea de cliente', '＋ New client task'],
  ['Abrir tarea', 'Open task'], ['Sin fecha', 'No date'],
  ['Reintentar página siguiente', 'Retry next page'], ['Cargar siguientes', 'Load next'],
  ['Resuelve primero el guardado pendiente de la tarea.', 'Resolve the pending task save first.'],
  ['Clientes · API local', 'Customers · Local API'],
  ['Nombre', 'Name'], ['Email', 'Email'], ['Teléfono', 'Phone'], ['Estado', 'Status'], ['Versión', 'Version'],
  ['Activo', 'Active'], ['Archivado', 'Archived'],
  ['Guardar perfil', 'Save profile'], ['Cancelar', 'Cancel'], ['Oculto por policy', 'Hidden by policy'],
  ['Editar perfil local', 'Edit local profile'], ['Eliminar cliente', 'Delete customer'],
  ['Policyholders vinculados', 'Linked policyholders'],
  ['No hay policyholders archivados.', 'There are no archived policyholders.'],
  ['No hay policyholders activos.', 'There are no active policyholders.'],
  ['Editar', 'Edit'], ['Archivar', 'Archive'], ['Restaurar', 'Restore'], ['Eliminar', 'Delete'],
  ['Archivar propiedad', 'Archive property'], ['Archivar póliza', 'Archive policy'],
  ['Restaurar propiedad', 'Restore property'], ['Restaurar póliza', 'Restore policy'],
  ['Nombre del policyholder', 'Policyholder name'], ['Crear policyholder', 'Create policyholder'],
  ['No se pudieron cargar los policyholders. Reintenta.', 'Could not load policyholders. Try again.'],
  ['Directorio y expediente conectado a datos sintéticos persistidos localmente.', 'Directory and customer record connected to synthetic data stored locally.'],
  ['Perfil conectado · API local', 'Connected profile · Local API'],
  ['API local con datos sintéticos aislados del mock visual · no consulta cuentas externas.', 'Local API with synthetic data isolated from the visual mock · no external accounts are queried.'],
  ['Entorno local de desarrollo: el rol se representa con un actor fijo de prueba. Esto no es autenticación y no debe exponerse fuera de 127.0.0.1.', 'Local development environment: the role is represented by a fixed test actor. This is not authentication and must not be exposed outside 127.0.0.1.'],
  ['Consultando…', 'Loading…'], ['Actualizar', 'Refresh'], ['＋ Nuevo cliente', '＋ New client'],
  ['Resuelve primero el intento de alta anterior antes de iniciar otro.', 'Resolve the previous creation attempt before starting another.'],
  ['Espera a que termine la consulta del directorio antes de crear un cliente.', 'Wait for the directory check to finish before creating a customer.'],
  ['Reintenta el directorio antes de crear un cliente.', 'Retry the directory before creating a customer.'],
  ['Datos API del cliente sintético', 'Synthetic customer API data'],
  ['Verificando clientes visibles para este rol.', 'Checking clients visible to this role.'],
  ['No se pudo verificar el directorio autorizado.', 'Could not verify the authorized directory.'],
  ['No hay un cliente visible seleccionado para este rol.', 'No visible customer is selected for this role.'],
  ['Esta pestaña no está disponible.', 'This tab is unavailable.'],
  ['No se pudo verificar la política de visibilidad de hipotecas.', 'Could not verify the mortgage visibility policy.'],
  ['Hipotecas ocultas por la política de acceso de la agencia.', 'Mortgages are hidden by the agency access policy.'],
  ['Reintentar pestaña', 'Retry tab'],
  ['Reintentar la carga de', 'Retry loading'], ['la pestaña actual', 'the current tab'],
  ['Cliente', 'Customer'], ['Claims', 'Claims'], ['Documentos', 'Documents'], ['Propiedades', 'Properties'],
  ['Pólizas', 'Policies'], ['Hipotecas', 'Mortgages'], ['Actividad', 'Activity'], ['Notas internas', 'Internal notes'],
  ['Buscar en el directorio', 'Search the directory'],
  ['Nombre o referencia del cliente', 'Customer name or reference'],
  ['Buscando…', 'Searching…'],
  ['Buscar', 'Search'],
  ['Limpiar búsqueda', 'Clear search'],
  ['Cliente activo', 'Active client'],
  ['Buscando clientes…', 'Searching clients…'],
  ['No se pudo cargar el directorio', 'Could not load the directory'],
  ['Sin resultados', 'No results'],
  ['No hay clientes visibles', 'No visible clients'],
  ['Reintentar directorio', 'Retry directory'],
  ['Actualizar directorio', 'Refresh directory'],
  ['Cargando clientes…', 'Loading clients…'],
  ['Cargar más clientes', 'Load more clients'],
  ['No se pudo verificar el directorio autorizado. Reintenta antes de consultar el expediente.', 'Could not verify the authorized directory. Retry before opening a customer record.'],
  ['No se encontraron clientes para esta búsqueda en los registros visibles para este rol.', 'No clients matching this search are visible to this role.'],
  ['Este rol no tiene clientes visibles. Crea un cliente si tu permiso lo permite o cambia de perspectiva demo.', 'This role has no visible clients. Create one if permitted, or switch the demo role.'],
  ['No se pudo cargar la siguiente página de clientes. Inténtalo de nuevo.', 'Could not load the next page of clients. Try again.'],
  ['Crear perfil de cliente · demo local', 'Create customer profile · local demo'],
  ['Opción de carga de póliza', 'Policy upload option'],
  ['Upload Policy · continuar a carga demo', 'Upload Policy · continue to demo upload'],
  ['Perfil creado. Siguiente paso: carga una póliza en cuarentena local; el escaneo debe completarse y OCR/IA permanece desactivado.', 'Profile created. Next, upload a policy to local quarantine; it must pass a scan and OCR/AI remains disabled.'],
  ['Completa el nombre del perfil; después puedes cargar una póliza a cuarentena local. No hay OCR ni IA conectados.', 'Enter the profile name; then you can upload a policy to local quarantine. OCR and AI are not connected.'],
  ['O escribe la información del cliente manualmente. Se guardan solo datos ficticios en la base local.', 'Or enter customer information manually. Only fictional data is saved in the local database.'],
  ['Nombre del cliente', 'Customer name'], ['Teléfono', 'Phone'],
  ['Creando perfil…', 'Creating profile…'],
  ['Reintentar misma alta', 'Retry the same submission'], ['Crear perfil manualmente', 'Create profile manually'],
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
  ['Estado desconocido', 'Unknown status'],
  ['Solo metadatos', 'Metadata only'], ['En cuarentena', 'Quarantined'], ['Disponible internamente', 'Available internally'], ['Archivado', 'Archived'],
  ['Sin cargar', 'Not uploaded'], ['Pendiente', 'Pending'], ['Limpio', 'Clean'], ['Rechazado', 'Rejected'],
  ['En cuarentena · escaneo pendiente', 'Quarantined · scan pending'],
  ['El archivo permanece en cuarentena. No se puede extraer, revisar ni aplicar hasta que el análisis configurado finalice.', 'The file remains in quarantine. It cannot be extracted, reviewed, or applied until the configured scan finishes.'],
  ['Actualizar estado del escaneo', 'Refresh scan status'], ['Actualizando…', 'Refreshing…'],
  ['Escaneo rechazado', 'Scan rejected'],
  ['No se habilitan extracción ni aplicación. Revisa el estado con Administración y carga una copia admitida si corresponde.', 'Extraction and application are disabled. Review the status with Administration and upload an accepted copy if appropriate.'],
  ['Escaneo limpio confirmado', 'Clean scan confirmed'],
  ['Siguientes pasos: crear o cargar un borrador, enviarlo a revisión humana y aplicar solo los campos aprobados.', 'Next steps: create or load a draft, submit it for human review, and apply only approved fields.'],
  ['Archivo aún no disponible', 'File not yet available'],
  ['La metadata por sí sola no habilita extracción, revisión ni aplicación.', 'Metadata alone does not enable extraction, review, or application.'],
  ['En cola', 'Queued'], ['Procesando', 'Processing'], ['Listo para revisión', 'Ready for review'], ['No se completó', 'Failed'], ['Cancelado', 'Canceled'],
  ['Extracción automática', 'Automatic extraction'],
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
  ['Cargar archivo a cuarentena', 'Upload file to quarantine'],
  ['Usar PDF sintético de demo', 'Use synthetic demo PDF'],
  ['Cargando…', 'Uploading…'],
  ['Cancelar', 'Cancel'],
  ['Cargando archivo a cuarentena privada local…', 'Uploading file to private local quarantine…'],
  ['Cargando PDF sintético a cuarentena privada local…', 'Uploading synthetic PDF to private local quarantine…'],
  ['PDF sintético guardado en cuarentena privada local. Escaneo pendiente; OCR/IA y servicios externos desactivados.', 'Synthetic PDF saved to private local quarantine. Scan pending; OCR/AI and external services are off.'],
  ['Archivo guardado en cuarentena privada local. Escaneo pendiente; OCR/IA y servicios externos desactivados.', 'File saved to private local quarantine. Scan pending; OCR/AI and external services are off.'],
  ['No se pudo cargar el documento: ', 'The document could not be uploaded: '],
  ['Asociar a póliza existente (opcional)', 'Link to existing policy (optional)'],
  ['Sin póliza · solo expediente del cliente', 'No policy · customer file only'],
  ['Cargar PDF sintético a cuarentena', 'Upload synthetic PDF to quarantine'],
  ['Todavía no hay documentos de póliza de demo para este cliente.', 'There are no demo policy documents for this customer yet.'],
  ['＋ Borrador manual de extracción', '＋ Manual extraction draft'],
  ['Extracción y revisión deshabilitadas hasta que el archivo esté interno, disponible y escaneado limpio.', 'Extraction and review are disabled until the file is internal, available, and has passed a clean scan.'],
  ['Enviar a revisión', 'Send for review'],
  ['Selecciona únicamente los campos que apruebas.', 'Select only the fields you approve.'],
  ['Nota de revisión interna (opcional)', 'Internal review note (optional)'],
  ['Aprobar selección', 'Approve selection'],
  ['Cargar más borradores', 'Load more drafts'],
  ['Cargar más documentos', 'Load more documents'],
  ['Editar metadata', 'Edit metadata'],
  ['Nombre del archivo', 'File name'],
  ['Guardar nombre', 'Save name'],
  ['Archivar archivo', 'Archive file'],
  ['Archivar metadata', 'Archive metadata'],
  ['Restaurar archivo', 'Restore file'],
  ['Restaurar metadata', 'Restore metadata'],
  ['Guardando…', 'Saving…'],
  ['Guardando borradores…', 'Saving drafts…'],
  ['Cargando documentos…', 'Loading documents…'],
  ['Reintentar documentos', 'Retry documents'],
  ['Reintentar borradores', 'Retry drafts'],
  ['＋ Añadir policyholder', '＋ Add policyholder'],
  ['Nombres sintéticos. No se exponen emails ni teléfonos. Los cambios son locales y se reflejan en los claims vinculados.', 'Synthetic names. Emails and phone numbers are not exposed. Changes are local and reflected in linked claims.'],
  ['La lista está oculta para este rol porque requiere lectura del cliente y permiso de claims.', 'This list is hidden for this role because it requires customer read and claims permissions.'],
  ['Acciones pausadas: vuelve a validar el archivo origen antes de continuar.', 'Actions paused: validate the source file again before continuing.'],
  ['Aprobado por revisor', 'Approved by reviewer'],
  ['campos. No se han aplicado al expediente.', 'fields. Nothing has been applied to the case file.'],
  ['Aplicado por actor local', 'Applied by local actor'],
  ['fecha registrada', 'recorded date'],
  ['Reintentar pestaña', 'Retry tab'],
  ['Solo se puede corregir metadata antes de cargar bytes.', 'Metadata can only be corrected before file bytes are uploaded.'],
  ['No se pudo cargar el ejemplo en este formulario.', 'Could not load the example into this form.'],
  ['＋ Cargar póliza · demo', '＋ Upload policy · demo'],
  ['Editar borrador de extracción', 'Edit extraction draft'],
  ['Captura campos detectados usando datos ficticios. Completa confidence (0–1) y página de origen para cada valor. Este formulario no lee el archivo ni llama a un modelo.', 'Enter detected fields using fictional data. Complete confidence (0–1) and source page for every value. This form does not read the file or call a model.'],
  ['Cliente', 'Customer'], ['Nombre visible', 'Display name'], ['Email', 'Email'], ['Teléfono', 'Phone'],
  ['Propiedad', 'Property'], ['Dirección', 'Address'], ['Estado (2 letras)', 'State (2 letters)'], ['ZIP', 'ZIP'],
  ['Póliza', 'Policy'], ['Aseguradora', 'Carrier'], ['Número de póliza', 'Policy number'], ['Vigencia desde', 'Effective date'], ['Vigencia hasta', 'Expiration date'],
  ['Hipoteca', 'Mortgage'], ['Prestamista', 'Lender'], ['Estado del préstamo', 'Loan status'], ['Estado de escrow', 'Escrow status'],
  ['Tipo de pérdida', 'Loss type'], ['Fecha de pérdida', 'Loss date'], ['Confianza', 'Confidence'], ['Página', 'Page'], ['No especificado', 'Not specified'],
  ['Guardar cambios', 'Save changes'], ['Crear borrador', 'Create draft'], ['Cancelar', 'Cancel'],
  ['Tu rol demo ya no puede crear o editar este borrador.', 'Your demo role can no longer create or edit this draft.'],
  ['Completa al menos un campo antes de guardar.', 'Complete at least one field before saving.'],
  ['Guardando borrador sintético en la base local…', 'Saving synthetic draft to the local database…'],
  ['Borrador guardado. No se ejecutó IA ni se modificó el perfil.', 'Draft saved. No AI was run and the profile was not changed.'],
  ['Tu rol demo ya no puede realizar esta acción sobre el borrador.', 'Your demo role can no longer perform this action on the draft.'],
  ['Guardando acción de revisión en la base local…', 'Saving review action to the local database…'],
  ['Enviado a revisión humana local.', 'Sent for local human review.'],
  ['Decisión guardada; no se aplicaron campos al cliente.', 'Decision saved; no fields were applied to the customer.'],
  ['Tu rol demo ya no puede revisar ni aplicar este borrador.', 'Your demo role can no longer review or apply this draft.'],
  ['Validando relaciones disponibles del expediente…', 'Checking available case relationships…'],
  ['Selecciona relaciones existentes o marca las altas nuevas que correspondan. La operación requiere confirmación y deja auditoría local.', 'Select existing relationships or mark the new records to create. The operation requires confirmation and records a local audit event.'],
  ['Tu rol demo ya no puede aplicar los campos aprobados.', 'Your demo role can no longer apply approved fields.'],
  ['También se creará', 'Also will create'], ['propiedad', 'property'], ['póliza', 'policy'], ['hipoteca', 'mortgage'], ['claim', 'claim'],
  ['¿Aplicar los campos aprobados a los registros seleccionados?', 'Apply approved fields to the selected records?'],
  ['La operación será local, versionada y auditable.', 'This operation will remain local, versioned, and auditable.'],
  ['Aplicando campos seleccionados en una transacción local…', 'Applying selected fields in a local transaction…'],
  ['Precargar ejemplo sintético', 'Load synthetic example'],
  ['Elige registros existentes o marca explícitamente un alta nueva. Los registros se validan y guardan juntos en una transacción; aprobar el borrador nunca crea entidades.', 'Choose existing records or explicitly mark a new record. Records are validated and saved together in one transaction; approving the draft never creates entities.'],
  ['Propiedad del cliente', 'Customer property'],
  ['Crear nueva propiedad con los campos aprobados', 'Create a new property with the approved fields'],
  ['Póliza existente o nueva', 'Existing or new policy'],
  ['Póliza activa vinculada al nuevo claim', 'Active policy linked to the new claim'],
  ['Crear nueva póliza con los campos aprobados', 'Create a new policy with the approved fields'],
  ['Confirmo la creación de una póliza nueva', 'I confirm creation of a new policy'],
  ['Hipoteca existente', 'Existing mortgage'],
  ['Crear hipoteca nueva con los campos aprobados', 'Create a new mortgage with the approved fields'],
  ['Claim abierto', 'Open claim'],
  ['Crear claim nuevo con los campos aprobados', 'Create a new claim with the approved fields'],
  ['Workflow publicado para el nuevo claim', 'Published workflow for the new claim'],
  ['Policyholders vinculados al claim', 'Policyholders linked to the claim'],
  ['Cargando policyholders…', 'Loading policyholders…'],
  ['Cargar más policyholders', 'Load more policyholders'],
  ['Faltan relaciones activas o permisos para aplicar todos los campos aprobados. Crea o vincula los registros requeridos y vuelve a cargar el borrador.', 'Active relationships or permissions are missing to apply all approved fields. Create or link the required records, then reload the draft.'],
  ['Aplicar campos aprobados', 'Apply approved fields'],
  ['Hay metadata técnica de un flujo anterior de carga. Esta demo ya no envía archivos; puedes borrar esa clave local pendiente.', 'Technical metadata remains from an earlier upload flow. This demo no longer sends files; you can clear the pending local key.'],
  ['Borrar clave local anterior', 'Clear previous local key'],
  ['¿Borrar la clave técnica anterior de carga de esta demo? No se eliminarán documentos ya registrados.', 'Clear this demo’s previous technical upload key? Documents already registered will not be deleted.'],
  ['Ejemplo cargado · estos valores son ficticios; no se leyeron bytes del PDF ni se llamó a IA. Puedes editar cada campo antes de guardar.', 'Example loaded · these values are fictional; no PDF bytes were read and no AI was called. You can edit every field before saving.'],
  ['No se pudo cargar el ejemplo en este formulario.', 'Could not load the example into this form.'],
  ['¿Enviar este borrador a revisión humana? No se aplicarán cambios al cliente.', 'Send this draft for human review? No changes will be applied to the customer.'],
  ['Selecciona al menos un campo para aprobar.', 'Select at least one field to approve.'],
  ['La decisión no actualiza entidades.', 'The decision does not update entities.'],
  ['Selecciona…', 'Select…'],
  ['Cliente actual', 'Current customer'],
];

const policyIntakeEnumLabels = {
  active: { es: 'Activo', en: 'Active' }, paid_off: { es: 'Pagado', en: 'Paid off' }, unknown: { es: 'Desconocido', en: 'Unknown' },
  metadata_only: { es: 'Solo metadatos', en: 'Metadata only' }, quarantined: { es: 'En cuarentena', en: 'Quarantined' }, available_internal: { es: 'Disponible internamente', en: 'Available internally' }, archived: { es: 'Archivado', en: 'Archived' },
  not_uploaded: { es: 'Sin cargar', en: 'Not uploaded' }, pending: { es: 'Pendiente', en: 'Pending' }, clean: { es: 'Limpio', en: 'Clean' }, rejected: { es: 'Rechazado', en: 'Rejected' },
  queued: { es: 'En cola', en: 'Queued' }, processing: { es: 'Procesando', en: 'Processing' }, succeeded: { es: 'Listo para revisión', en: 'Ready for review' }, failed: { es: 'No se completó', en: 'Failed' }, cancelled: { es: 'Cancelado', en: 'Canceled' },
  draft: { es: 'Borrador', en: 'Draft' }, pending_review: { es: 'Pendiente de revisión', en: 'Pending review' }, approved: { es: 'Aprobado', en: 'Approved' }, applied: { es: 'Aplicado', en: 'Applied' },
  internal: { es: 'Interno', en: 'Internal' },
  escrowed: { es: 'Con escrow', en: 'Escrowed' }, not_escrowed: { es: 'Sin escrow', en: 'Not escrowed' },
  water: { es: 'Agua', en: 'Water' }, mold: { es: 'Moho', en: 'Mold' }, wind: { es: 'Viento', en: 'Wind' },
  hurricane: { es: 'Huracán', en: 'Hurricane' }, fire: { es: 'Incendio', en: 'Fire' }, other: { es: 'Otro', en: 'Other' },
};

export function translateCustomerPolicyIntakeText(value, locale = 'es') {
  const text = String(value ?? '');
  const language = String(locale).toLowerCase().startsWith('en') ? 'en' : 'es';
  if (policyIntakeEnumLabels[text]) return policyIntakeEnumLabels[text][language];
  const pair = policyIntakeTextPairs.find(([spanish, english]) => text === (language === 'en' ? spanish : english));
  if (pair) return pair[language === 'en' ? 1 : 0];
  const permissionReason = /^(Sin permiso: |Missing permission: )(.+)$/.exec(text);
  if (permissionReason) return `${language === 'en' ? 'Missing permission: ' : 'Sin permiso: '}${permissionReason[2]}`;
  const profileVersion = /^(Activo|Archivado|Active|Archived) · (versión|version) (\d+)$/.exec(text);
  if (profileVersion) {
    const status = translateCustomerPolicyIntakeText(profileVersion[1], language);
    return language === 'en' ? `${status} · version ${profileVersion[3]}` : `${status} · versión ${profileVersion[3]}`;
  }

  const spanishDecision = /^(¿Aprobar|¿Rechazar) este borrador\? La decisión no actualiza entidades\.$/.exec(text);
  if (spanishDecision) return language === 'en'
    ? `${spanishDecision[1] === '¿Aprobar' ? 'Approve' : 'Reject'} this draft? The decision does not update entities.`
    : text;
  const englishDecision = /^(Approve|Reject) this draft\? The decision does not update entities\.$/.exec(text);
  if (englishDecision) return language === 'es'
    ? `¿${englishDecision[1] === 'Approve' ? 'Aprobar' : 'Rechazar'} este borrador? La decisión no actualiza entidades.`
    : text;
  const spanishApply = /^¿Aplicar los campos aprobados a los registros seleccionados\?(?: También se creará (.+)\.)? La operación será local, versionada y auditable\.$/.exec(text);
  if (spanishApply) return language === 'en'
    ? `Apply approved fields to the selected records?${spanishApply[1] ? ` Also will create ${spanishApply[1].split(' y ').map(value => translateCustomerPolicyIntakeText(value, 'en')).join(' and ')}.` : ''} This operation will remain local, versioned, and auditable.`
    : text;
  const englishApply = /^Apply approved fields to the selected records\?(?: Also will create (.+)\.)? This operation will remain local, versioned, and auditable\.$/.exec(text);
  if (englishApply) return language === 'es'
    ? `¿Aplicar los campos aprobados a los registros seleccionados?${englishApply[1] ? ` También se creará ${englishApply[1].split(' and ').map(value => translateCustomerPolicyIntakeText(value, 'es')).join(' y ')}.` : ''} La operación será local, versionada y auditable.`
    : text;
  const spanishDocument = /^Póliza · (.+?) · ([a-z_]+) · escaneo ([a-z_]+) · interno( · asociada a póliza)?$/.exec(text);
  if (spanishDocument) return language === 'en'
    ? `Policy · ${spanishDocument[1]} · ${translateCustomerPolicyIntakeText(spanishDocument[2], 'en')} · scan ${translateCustomerPolicyIntakeText(spanishDocument[3], 'en')} · Internal${spanishDocument[4] ? ' · linked to policy' : ''}`
    : text;
  const englishDocument = /^Policy · (.+?) · (.+?) · scan (.+?) · Internal( · linked to policy)?$/.exec(text);
  if (englishDocument) return language === 'es'
    ? `Póliza · ${englishDocument[1]} · ${translateCustomerPolicyIntakeText(englishDocument[2], 'es')} · escaneo ${translateCustomerPolicyIntakeText(englishDocument[3], 'es')} · interno${englishDocument[4] ? ' · asociada a póliza' : ''}`
    : text;
  const spanishJobCount = /^(En cola|Procesando|Listo para revisión|No se completó|Cancelado|Estado desconocido) · (\d+) intento\(s\)$/.exec(text);
  if (spanishJobCount && language === 'en') return `${translateCustomerPolicyIntakeText(spanishJobCount[1], 'en')} · ${spanishJobCount[2]} attempt(s)`;
  const englishJobCount = /^(Queued|Processing|Ready for review|Failed|Canceled|Unknown status) · (\d+) attempt\(s\)$/.exec(text);
  if (englishJobCount && language === 'es') return `${translateCustomerPolicyIntakeText(englishJobCount[1], 'es')} · ${englishJobCount[2]} intento(s)`;
  const spanishDraftHeading = /^Borrador · (draft|pending_review|approved|applied|rejected) · v(\d+)$/.exec(text);
  if (spanishDraftHeading && language === 'en') return `Draft · ${translateCustomerPolicyIntakeText(spanishDraftHeading[1], 'en')} · v${spanishDraftHeading[2]}`;
  const englishDraftHeading = /^Draft · (Draft|Pending review|Approved|Applied|Rejected) · v(\d+)$/.exec(text);
  if (englishDraftHeading && language === 'es') return `Borrador · ${translateCustomerPolicyIntakeText(englishDraftHeading[1], 'es')} · v${englishDraftHeading[2]}`;
  const spanishDraftLink = /^Abrir borrador · (draft|pending_review|approved|applied|rejected)$/.exec(text);
  if (spanishDraftLink && language === 'en') return `Open draft · ${translateCustomerPolicyIntakeText(spanishDraftLink[1], 'en')}`;
  const englishDraftLink = /^Open draft · (Draft|Pending review|Approved|Applied|Rejected)$/.exec(text);
  if (englishDraftLink && language === 'es') return `Abrir borrador · ${translateCustomerPolicyIntakeText(englishDraftLink[1], 'es')}`;
  const spanishDraftOrigin = /^Origen: extracción automatizada · (.+) \/ (.+) · (.+) · Creado (.+) · campos (\d+)$/.exec(text);
  if (spanishDraftOrigin && language === 'en') return `Source: automated extraction · ${spanishDraftOrigin[1]} / ${spanishDraftOrigin[2]} · ${spanishDraftOrigin[3]} · Created ${spanishDraftOrigin[4]} · fields ${spanishDraftOrigin[5]}`;
  const spanishManualOrigin = /^Origen: entrada manual · Creado (.+) · campos (\d+)$/.exec(text);
  if (spanishManualOrigin && language === 'en') return `Source: manual entry · Created ${spanishManualOrigin[1]} · fields ${spanishManualOrigin[2]}`;
  const englishDraftOrigin = /^Source: automated extraction · (.+) \/ (.+) · (.+) · Created (.+) · fields (\d+)$/.exec(text);
  if (englishDraftOrigin && language === 'es') return `Origen: extracción automatizada · ${englishDraftOrigin[1]} / ${englishDraftOrigin[2]} · ${englishDraftOrigin[3]} · Creado ${englishDraftOrigin[4]} · campos ${englishDraftOrigin[5]}`;
  const englishManualOrigin = /^Source: manual entry · Created (.+) · fields (\d+)$/.exec(text);
  if (englishManualOrigin && language === 'es') return `Origen: entrada manual · Creado ${englishManualOrigin[1]} · campos ${englishManualOrigin[2]}`;
  const spanishReviewState = /^Aprobado por revisor · (\d+) campos\. No se han aplicado al expediente\.$/.exec(text);
  if (spanishReviewState && language === 'en') return `Approved by reviewer · ${spanishReviewState[1]} fields. Nothing has been applied to the case file.`;
  const englishReviewState = /^Approved by reviewer · (\d+) fields\. Nothing has been applied to the case file\.$/.exec(text);
  if (englishReviewState && language === 'es') return `Aprobado por revisor · ${englishReviewState[1]} campos. No se han aplicado al expediente.`;
  const spanishAppliedState = /^Aplicado por actor local · (.+) · versión (\d+)\.$/.exec(text);
  if (spanishAppliedState && language === 'en') return `Applied by local actor · ${spanishAppliedState[1]} · version ${spanishAppliedState[2]}.`;
  const englishAppliedState = /^Applied by local actor · (.+) · version (\d+)\.$/.exec(text);
  if (englishAppliedState && language === 'es') return `Aplicado por actor local · ${englishAppliedState[1]} · versión ${englishAppliedState[2]}.`;
  const spanishPrefixedError = /^(No se pudieron consultar los documentos de póliza: |No se cargó el historial: |No se cargó la siguiente página de borradores: |No se cargó la siguiente página de documentos: |No se pudieron consultar borradores: |No se pudo cargar el historial exacto: |No se creó el job de extracción: |No se canceló el job: |No se pudo corregir el nombre: |No se completó la acción: |No se pudieron cargar relaciones para aplicar: |No se aplicaron cambios: |No se guardó el borrador: |No se pudo cargar el documento: )(.*)$/.exec(text);
  if (spanishPrefixedError && language === 'en') {
    const prefixes = ['Policy documents could not be loaded: ', 'History could not be loaded: ', 'The next drafts page could not be loaded: ', 'The next documents page could not be loaded: ', 'Drafts could not be loaded: ', 'The exact history could not be loaded: ', 'The extraction job was not created: ', 'The job was not canceled: ', 'The file name could not be corrected: ', 'The action could not be completed: ', 'Relationships could not be loaded for applying: ', 'No changes were applied: ', 'The draft was not saved: ', 'The document could not be uploaded: '];
    return `${prefixes[['No se pudieron consultar los documentos de póliza: ', 'No se cargó el historial: ', 'No se cargó la siguiente página de borradores: ', 'No se cargó la siguiente página de documentos: ', 'No se pudieron consultar borradores: ', 'No se pudo cargar el historial exacto: ', 'No se creó el job de extracción: ', 'No se canceló el job: ', 'No se pudo corregir el nombre: ', 'No se completó la acción: ', 'No se pudieron cargar relaciones para aplicar: ', 'No se aplicaron cambios: ', 'No se guardó el borrador: '].indexOf(spanishPrefixedError[1])]}${spanishPrefixedError[2]}`;
  }
  const englishPrefixedError = /^(Policy documents could not be loaded: |History could not be loaded: |The next drafts page could not be loaded: |The next documents page could not be loaded: |Drafts could not be loaded: |The exact history could not be loaded: |The extraction job was not created: |The job was not canceled: |The file name could not be corrected: |The action could not be completed: |Relationships could not be loaded for applying: |No changes were applied: |The draft was not saved: )(.*)$/.exec(text);
  if (englishPrefixedError && language === 'es') {
    const prefixes = ['No se pudieron consultar los documentos de póliza: ', 'No se cargó el historial: ', 'No se cargó la siguiente página de borradores: ', 'No se cargó la siguiente página de documentos: ', 'No se pudieron consultar borradores: ', 'No se pudo cargar el historial exacto: ', 'No se creó el job de extracción: ', 'No se canceló el job: ', 'No se pudo corregir el nombre: ', 'No se completó la acción: ', 'No se pudieron cargar relaciones para aplicar: ', 'No se aplicaron cambios: ', 'No se guardó el borrador: ', 'No se pudo cargar el documento: '];
    return `${prefixes[['Policy documents could not be loaded: ', 'History could not be loaded: ', 'The next drafts page could not be loaded: ', 'The next documents page could not be loaded: ', 'Drafts could not be loaded: ', 'The exact history could not be loaded: ', 'The extraction job was not created: ', 'The job was not canceled: ', 'The file name could not be corrected: ', 'The action could not be completed: ', 'Relationships could not be loaded for applying: ', 'No changes were applied: ', 'The draft was not saved: '].indexOf(englishPrefixedError[1])]}${englishPrefixedError[2]}`;
  }
  return text;
}
