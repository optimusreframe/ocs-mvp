const localPairs = Object.freeze([
  ['Descarga local iniciada.', 'Local download started.'],
  ['Recibir nueva versión','Receive new version'],
  ['Consultar estado del registro confirmado','Check confirmed record status'],
  ['Dejar para después no cancela peticiones de bytes que ya se hayan enviado. El registro y su contenido pueden cambiar; revisa la lista antes de iniciar otra carga. ¿Dejarlo para después?','Leaving this for later does not cancel byte requests already sent. The record and its content may change; check the list before another upload. Leave it for later?'],
  ['El registro sigue sin contenido confirmado. Esta consulta no cancela una petición de bytes que aún pueda llegar.','The record still has no confirmed content. This check does not cancel any byte request that may still arrive.'],
  ['No se pudo confirmar el estado actual. No se reenviaron bytes.','The current status could not be confirmed. No bytes were resent.'],
  ['Metadatos confirmados. La carga de contenido requiere permiso documental vigente.','Metadata confirmed. Content upload requires current document write access.'],
  ['El permiso documental cambió. Se conservó el intento guardado.','Document access changed. The saved attempt was retained.'],
  ['No se pudo verificar el resultado documental. Se ocultaron los datos hasta volver a comprobar el acceso.','The document outcome could not be verified. Data was hidden until access is checked again.'],
  ['El permiso para modificar documentos cambió. No se iniciará otra alta.','Document write access changed. Another creation will not be started.'],
  ['El archivo y sus metadatos deben coincidir con el registro confirmado.','The file and its metadata must match the confirmed record.'],
  ['Revisar carga de documento','Review document upload'], ['Subir contenido al registro confirmado','Upload content to confirmed record'], ['Cargar contenido en este registro','Upload content to this record'],
  ['Metadatos confirmados. Selecciona el archivo para cargar contenido en este mismo registro.','Metadata confirmed. Select the file to upload content to this same record.'],
  ['El registro ya tiene contenido o cambió de estado. Se releyó sin enviar bytes.','The record already has content or changed state. It was reread without sending bytes.'],
  ['No se pudo verificar el contexto de recuperación documental. Vuelve a abrir el expediente.','The document recovery context could not be verified. Open the claim again.'],
  ['No se pudo confirmar la carga. Actualiza el estado del registro antes de continuar.','The upload could not be confirmed. Refresh the record status before continuing.'],
  ['No se pudo verificar el registro para cargar contenido.','The record could not be verified for content upload.'],
  ['Editar metadatos', 'Edit metadata'], ['Adjuntar archivo', 'Attach file'], ['Historial de eventos del documento', 'Document event history'], ['Cargar historial', 'Load history'], ['tamaño desconocido', 'unknown size'],
  ['Documento fuente', 'Source document'], ['Leyendo documento fuente…', 'Reading source document…'], ['Actualizar documento fuente', 'Refresh source document'], ['El acceso documental cambió. Verifica los permisos.', 'Document access changed. Verify permissions.'], ['El documento fuente ya no está disponible.', 'The source document is no longer available.'], ['No se pudo leer el documento fuente. Reintenta.', 'The source document could not be read. Retry.'],
  ['Escaneo', 'Scan'], ['escaneo', 'scan'], ['Visible al cliente', 'Visible to customer'],
  ['Estimado', 'Estimate'], ['Fotografía', 'Photograph'], ['Factura', 'Invoice'],
  ['Inicio de vigencia', 'Effective date'], ['Fin de vigencia', 'Expiration date'],
  ['Dirección', 'Address'], ['Prestamista', 'Lender'], ['Estado de la propiedad', 'Property state'],
  ['El permiso para revisar borradores ya no está disponible; se conserva la vista autorizada.', 'Permission to review drafts is no longer available; the authorized view remains available.'],
  ['El permiso para aplicar campos ya no está disponible; se conserva la vista autorizada.', 'Permission to apply fields is no longer available; the authorized view remains available.'],
  ['El permiso para descargar documentos ya no está disponible; se ocultó la vista documental.', 'Permission to download documents is no longer available; the document view was hidden.'],
  ['El permiso para consultar el historial ya no está disponible; se conserva la lectura documental autorizada.', 'Permission to view document history is no longer available; authorized document reads remain available.'],
]);

export function translateStaffClaimDocumentText(value, language, translate = text => text) {
  const text = String(value ?? '');
  const english = String(language() ?? '').toLowerCase().startsWith('en');
  for (const [spanish, sourceEnglish] of localPairs) {
    if (text === spanish) return english ? sourceEnglish : spanish;
    if (text === sourceEnglish) return english ? sourceEnglish : spanish;
  }
  return translate(text);
}
