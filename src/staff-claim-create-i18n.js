import{registerStaffClaimCreateLocale}from'./staff-claim-create-locale-binding.js';
const ENGLISH = new Map([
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
  ['Revisar propiedad', 'Review property'],
  ['Revisar Mortgage', 'Review Mortgage'],
  ['Revisar Claim', 'Review Claim'],
  ['Cerrar alta de Claim', 'Close Claim creation'],
  ['Crear claim', 'Create claim'],
  ['El claim se guardará en la agencia seleccionada y comenzará en la etapa inicial del workflow publicado.', 'The claim will be saved in the selected agency and start at the first stage of its published workflow.'],
  ['Plantilla Welcome del cliente · ES/EN', 'Client Welcome template · ES/EN'],
  ['Se usará para crear un borrador con ambas variantes, que revisa una persona antes de aprobar. Ningún email se envía. Variables: {{agency_name}}, {{claim_number}}, {{policyholder_name}}.', 'This creates a draft in both languages for a person to review before approval. No email is sent. Variables: {{agency_name}}, {{claim_number}}, {{policyholder_name}}.'],
  ['Asunto · inglés', 'Subject · English'],
  ['Contenido · inglés', 'Body · English'],
  ['Asunto · español', 'Subject · Spanish'],
  ['Contenido · español', 'Body · Spanish'],
  ['Esta agencia aún no tiene texto español guardado. Configúralo para activar el Welcome bilingüe; no se traducirá automáticamente.', 'This agency has no saved Spanish copy yet. Add it to enable bilingual Welcome drafts; text will not be translated automatically.'],
  ['Cargando plantilla guardada…', 'Loading saved template…'],
  ['No se pudo guardar/cargar la plantilla: ', 'Could not save/load the template: '],
  ['Guardando plantilla…', 'Saving template…'],
  ['Guardar plantilla ES/EN', 'Save ES/EN template'],
  ['Buscar cliente', 'Search clients'],
  ['Buscar', 'Search'],
  ['Cliente', 'Client'],
  ['Cargando clientes…', 'Loading clients…'],
  ['Selecciona un cliente', 'Select a client'],
  ['＋ Crear cliente', '＋ Create client'],
  ['Cerrar alta de cliente', 'Close client form'],
  ['Perfil manual del cliente', 'Enter client profile manually'],
  ['Nombre completo', 'Full name'],
  ['Email', 'Email'],
  ['Teléfono', 'Phone'],
  ['Crear cliente', 'Create client'],
  ['Creando cliente…', 'Creating client…'],
  ['Cancelar', 'Cancel'],
  ['Cargando datos permitidos de la agencia…', 'Loading agency-authorized data…'],
  ['Actualizando policyholders activos del cliente…', 'Refreshing the client’s active policyholders…'],
  ['Añadir propiedad', 'Add property'],
  ['El claim necesita una propiedad activa. Se guardará en la agencia seleccionada.', 'The claim needs an active property. It will be saved in the selected agency.'],
  ['Tu rol puede crear claims, pero no tiene clients.write para añadir propiedades.', 'Your role can create claims but does not have clients.write to add properties.'],
  ['Dirección', 'Street address'],
  ['Ciudad', 'City'],
  ['Estado (2 letras)', 'State (2 letters)'],
  ['Código postal', 'ZIP code'],
  ['Mortgage · opcional', 'Mortgage · optional'],
  ['Entidad hipotecaria', 'Mortgage lender'],
  ['Estado del préstamo', 'Loan status'],
  ['Estado escrow', 'Escrow status'],
  ['No confirmado', 'Unconfirmed'],
  ['Activo', 'Active'],
  ['Pagado', 'Paid off'],
  ['Con escrow', 'Escrowed'],
  ['No incluido', 'Not escrowed'],
  ['Última verificación hipotecaria', 'Last mortgage verification'],
  ['Si indicas una entidad, OCS guardará la información hipotecaria junto a esta propiedad. Datos de demo/locales.', 'If you enter a lender, OCS will save mortgage information with this property. Demo/local data only.'],
  ['Mortgage está oculto por la política de acceso de la agencia; no se muestran ni solicitan sus datos.', 'Mortgage is hidden by the agency access policy; its data is neither shown nor requested.'],
  ['Añadir titular de póliza', 'Add policyholder'],
  ['El claim necesita al menos un titular activo vinculado al cliente. Se guardará en la agencia seleccionada.', 'The claim needs at least one active policyholder linked to the client. It will be saved in the selected agency.'],
  ['Tu rol no tiene clients.write para añadir titulares de póliza.', 'Your role does not have clients.write to add policyholders.'],
  ['Nombre del titular', 'Policyholder name'],
  ['Guardando…', 'Saving…'],
  ['Policyholders vinculados al claim', 'Policyholders linked to this claim'],
  ['Propiedad', 'Property'],
  ['Selecciona…', 'Select…'],
  ['Sin vincular', 'Not linked'],
  ['Cargar más propiedades', 'Load more properties'],
  ['Cargando propiedades…', 'Loading properties…'],
  ['Póliza (opcional)', 'Policy (optional)'],
  ['Cargar más pólizas', 'Load more policies'],
  ['Cargando pólizas…', 'Loading policies…'],
  ['Cargar más policyholders', 'Load more policyholders'],
  ['Actualizando policyholders…', 'Refreshing policyholders…'],
  ['Tipo de pérdida', 'Loss type'],
  ['Agua', 'Water'],
  ['Moho', 'Mold'],
  ['Viento', 'Wind'],
  ['Huracán', 'Hurricane'],
  ['Incendio', 'Fire'],
  ['Otro', 'Other'],
  ['Fecha de pérdida', 'Date of loss'],
  ['Estado / región', 'State / region'],
  ['Responsable inicial · opcional', 'Initial assignee · optional'],
  ['Crear sin asignar', 'Create unassigned'],
  ['Verificando membresías activas y licencias vigentes para esta región…', 'Checking active memberships and current licenses for this region…'],
  ['No se pudieron cargar responsables elegibles; el claim aún se puede crear sin asignación.', 'Eligible assignees could not be loaded; the claim can still be created unassigned.'],
  ['Reintentar responsables', 'Retry assignees'],
  ['Cargar más responsables', 'Load more assignees'],
  [' · requerido', ' · required'],
  ['Este rol no puede editar el campo.', 'This role cannot edit this field.'],
  ['Sí', 'Yes'],
  ['No', 'No'],
  ['Creando…', 'Creating…'],
  ['Actualizando policyholders activos…', 'Refreshing active policyholders…'],
  ['Plantillas Welcome ES/EN guardadas para esta agencia; ningún email fue enviado.', 'ES/EN Welcome templates saved for this agency; no email was sent.'],
  ['Cliente preseleccionado desde Customer 360. Completa la propiedad, el titular y los datos del claim.', 'Client selected from Customer 360. Complete the property, policyholder, and claim details.'],
  ['Completa las relaciones que faltan para habilitar el alta del claim.', 'Complete the missing relationships to enable claim creation.'],
  ['Mortgage añadido a la propiedad seleccionada.', 'Mortgage added to the selected property.'],
  ['Propiedad e información hipotecaria añadidas a la agencia.', 'Property and mortgage information added to the agency.'],
  ['Propiedad añadida a la agencia.', 'Property added to the agency.'],
  ['Titular añadido a la agencia.', 'Policyholder added to the agency.'],
  ['Cliente creado en la agencia. Completa la propiedad para continuar con el claim.', 'Client created in the agency. Complete the property to continue creating the claim.'],
  ['Completa asunto y contenido en inglés y español.', 'Complete the subject and body in English and Spanish.'],
  ['Tu rol no tiene permiso para crear esta relación en la agencia.', 'Your role cannot create this relationship in the agency.'],
  ['Tu rol no tiene clients.write para crear clientes.', 'Your role does not have clients.write to create clients.'],
  ['No se puede crear el cliente: hay campos obligatorios que tu rol no puede editar.', 'The client cannot be created because your role cannot edit required fields.'],
  ['Selecciona al menos un policyholder para vincularlo al claim.', 'Select at least one policyholder to link to this claim.'],
  ['No se puede crear: revisa los permisos y los campos obligatorios configurados por la agencia.', 'The claim cannot be created. Check your permissions and the required fields configured by the agency.'],
  ['Tu rol necesita claims.write y clients.read para crear un claim.', 'Your role needs claims.write and clients.read to create a claim.'],
  ['Los permisos para crear claims o consultar clientes cambiaron. Actualiza la vista antes de continuar.', 'Your claim creation or client read permissions changed. Refresh the view before continuing.'],
  ['Tu rol no puede registrar Mortgage con la política actual de la agencia.', 'Your role cannot record mortgage information under the agency’s current policy.'],
  ['Escribe la entidad hipotecaria para guardar esta relación.', 'Enter the mortgage lender to save this relationship.'],
  ['No se pudo guardar/cargar la plantilla: ', 'Could not save/load the template: '],
  ['Mortgage de la propiedad · opcional', 'Property mortgage · optional'],
  ['Mortgage está oculto por la política de acceso de la agencia.', 'Mortgage is hidden by the agency access policy.'],
  ['Puedes revisar y añadir información hipotecaria de la propiedad seleccionada. Solo se guarda en la agencia actual.', 'You can review and add mortgage information for the selected property. It is saved only in the current agency.'],
  ['Cargando o guardando Mortgage…', 'Loading or saving mortgage…'],
  ['Incluido', 'Included'],
  ['no confirmado', 'unconfirmed'],
  ['incluido', 'included'],
  ['no incluido', 'not included'],
  ['No hay Mortgage activo registrado para esta propiedad.', 'No active mortgage is recorded for this property.'],
  ['Procesando…', 'Processing…'],
  ['Añadir Mortgage', 'Add mortgage'],
  ['La solicitud no es válida. Revisa los campos e inténtalo de nuevo.', 'The request is invalid. Check the fields and try again.'],
  ['La sesión local no está disponible. Vuelve a identificarte en la demo.', 'The local session is unavailable. Sign in to the demo again.'],
  ['Este rol demo no tiene permiso para completar esta acción.', 'This demo role cannot complete this action.'],
  ['Sin acceso o registro fuera del scope del rol demo.', 'Access denied or record outside this demo role’s scope.'],
  ['La información cambió o existe un conflicto. Actualiza la vista e inténtalo de nuevo.', 'The information changed or a conflict occurred. Refresh the view and try again.'],
  ['La información cambió en otra vista. Actualiza antes de volver a intentarlo.', 'The information changed in another view. Refresh before trying again.'],
  ['La solicitud no pasó la validación. Revisa los campos e inténtalo de nuevo.', 'The request did not pass validation. Check the fields and try again.'],
  ['Se alcanzó el límite temporal de la demo. Espera un momento e inténtalo de nuevo.', 'The demo rate limit was reached. Wait a moment and try again.'],
  ['La función local no está disponible en este momento.', 'This local feature is currently unavailable.'],
  ['El servicio local no pudo completar la solicitud. Revisa la conexión e inténtalo de nuevo.', 'The local service could not complete the request. Check the connection and try again.'],
  ['No se pudo guardar la hipoteca. Inténtalo de nuevo.', 'The mortgage could not be saved. Try again.'],
  ['La operación de relación necesita agencia, cliente, tipo y valores válidos.', 'The relationship operation needs a valid agency, client, type, and values.'],
  ['La creación del claim necesita agencia y valores válidos.', 'Claim creation needs a valid agency and values.'],
  ['Indica la entidad hipotecaria o deja en blanco los datos de la hipoteca.', 'Enter the mortgage lender or leave the mortgage fields blank.'],
  ['La entidad hipotecaria debe tener hasta 160 caracteres válidos.', 'The mortgage lender must contain at most 160 valid characters.'],
  ['Selecciona un estado hipotecario válido.', 'Select a valid mortgage status.'],
  ['La fecha de verificación hipotecaria no es válida.', 'The mortgage verification date is invalid.'],
  ['La agencia o el cliente cambió. Vuelve a cargar las opciones.', 'The agency or client changed. Reload the options.'],
  ['Upload Policy · cuarentena interna', 'Upload Policy · internal quarantine'],
  ['Carga la póliza asociada al cliente seleccionado. El archivo queda privado e interno en cuarentena; requiere escaneo. OCR e IA están desactivados y nada se envía a servicios externos.', 'Upload a policy for the selected client. The file stays private and internal in quarantine and requires scanning. OCR and AI are off; nothing is sent to external services.'],
  ['Póliza · PDF, JPEG o PNG (máx. 10 MiB)', 'Policy · PDF, JPEG, or PNG (up to 10 MiB)'],
  ['Usar PDF sintético de demo', 'Use synthetic demo PDF'],
  ['Cargando a cuarentena…', 'Uploading to quarantine…'],
  ['Upload Policy', 'Upload Policy'],
  ['Selecciona o crea un cliente abajo para habilitar la carga.', 'Select or create a client below to enable upload.'],
  ['Upload Policy requiere documents.write y Admin o visibilidad Mortgage para este rol.', 'Upload Policy requires documents.write and Admin or Mortgage visibility for this role.'],
  ['Upload Policy requiere documents.write y permiso de visibilidad Mortgage para esta agencia.', 'Upload Policy requires documents.write and Mortgage visibility for this agency.'],
  ['El permiso de escritura o la visibilidad Mortgage cambió. La selección local se borró; vuelve a verificar permisos antes de cargar.', 'Write permission or Mortgage visibility changed. The local selection was cleared; recheck permissions before uploading.'],
  ['La sesión o el rol cambiaron. La selección local se borró; vuelve a verificar permisos antes de cargar.', 'The session or role changed. The local selection was cleared; recheck permissions before uploading.'],
  ['La sesión o el rol cambió. No se envió la solicitud; verifica de nuevo el permiso Mortgage.', 'The session or role changed. The request was not sent; verify Mortgage permission again.'],
  ['El permiso para escribir o ver Mortgage cambió. No se envió la solicitud.', 'Permission to write or view Mortgage changed. The request was not sent.'],
  ['El permiso cambió durante el guardado. Actualiza permisos y vuelve a consultar Mortgage.', 'Permission changed while saving. Refresh permissions and reload Mortgage.'],
  ['La sesión, el rol o la agencia cambiaron. Recarga las opciones antes de crear la relación.', 'The session, role, or agency changed. Reload the options before creating the relationship.'],
  ['El permiso de escritura cambió. No se creó la relación; verifica permisos y vuelve a intentarlo.', 'Write permission changed. The relationship was not created; verify access and retry.'],
  ['La sesión, el rol o la agencia cambiaron. No se envió la relación; verifica el expediente antes de reintentar.', 'The session, role, or agency changed. The relationship was not submitted; verify the claim before retrying.'],
  ['El permiso de escritura cambió. No se envió la relación; verifica permisos y vuelve a intentarlo.', 'Write permission changed. The relationship was not submitted; verify access and retry.'],
  ['El contexto cambió durante el guardado. Verifica la propiedad antes de reintentar.', 'The context changed while saving. Verify the property before retrying.'],
  ['La propiedad se guardó, pero el permiso Mortgage cambió y no se envió la información hipotecaria. Actualiza la lista antes de reintentar.', 'The property was saved, but Mortgage permission changed and mortgage information was not submitted. Refresh the list before retrying.'],
  ['El contexto cambió durante el guardado. Verifica la lista antes de reintentar.', 'The context changed while saving. Check the list before retrying.'],
  ['La sesión, el rol o la agencia cambiaron durante el guardado. Verifica la lista antes de reintentar.', 'The session, role, or agency changed while saving. Check the list before retrying.'],
  ['La sesión, el rol o la agencia cambiaron. Recarga el formulario antes de crear el claim.', 'The session, role, or agency changed. Reload the form before creating the claim.'],
  ['El permiso para crear claims cambió. No se envió la solicitud.', 'Permission to create claims changed. The request was not submitted.'],
  ['La respuesta llegó después de un cambio de sesión, rol o agencia. Revisa la lista de claims antes de reintentar.', 'The response arrived after the session, role, or agency changed. Check the claims list before retrying.'],
  ['La respuesta llegó después de un cambio de sesión, rol, permiso o agencia. Revisa la lista de claims antes de reintentar.', 'The response arrived after the session, role, permission, or agency changed. Check the claims list before retrying.'],
  ['Selecciona un archivo de póliza o usa el PDF sintético de demo.', 'Select a policy file or use the synthetic demo PDF.'],
  ['La póliza quedó en cuarentena interna con escaneo pendiente. No se envió a IA ni a servicios externos; la creación del claim conserva sus campos.', 'The policy is in internal quarantine with scanning pending. It was not sent to AI or an external service; your claim fields were preserved.'],
  ['PDF sintético seleccionado · solo valores ficticios; aún no se cargó.', 'Synthetic PDF selected · fictional data only; it has not been uploaded.'],
  ['No se pudo preparar el PDF sintético en este navegador.', 'The synthetic PDF could not be prepared in this browser.'],
  ['No se pudo cargar el documento. Revisa el formato e inténtalo de nuevo.', 'The document could not be uploaded. Check the file format and try again.'],
  ['scan', 'scan'],
  ['quarantined', 'quarantined'],
  ['internal', 'internal'],
  ['pending', 'pending'],
]);

export function translateStaffClaimCreateText(value, locale = 'es') {
  if (typeof value !== 'string' || !/^en(?:-|$)/i.test(String(locale))) return value;
  const direct = ENGLISH.get(value);
  if (direct) return direct;
  const claimCreated = value.match(/^Claim ([A-Z0-9]+) creado en (.+)\. El borrador Welcome quedó en estado Borrador dentro de Propuestas; ningún email fue enviado\.$/);
  if (claimCreated) return `Claim ${claimCreated[1]} created in ${claimCreated[2]}. The Welcome draft is in Draft status under Proposals; no email was sent.`;
  const mortgageRecord = value.match(/^(.+) · (Activo|Pagado|No confirmado) · escrow (incluido|no incluido|no confirmado)$/);
  if (mortgageRecord) return `${mortgageRecord[1]} · ${translateStaffClaimCreateText(mortgageRecord[2], locale)} · escrow ${translateStaffClaimCreateText(mortgageRecord[3], locale)}`;
  const mortgagePartial = value.match(/^La propiedad se guardó, pero no se pudo guardar la hipoteca\. (.+) Los valores se conservaron para reintentar sin duplicar la propiedad\.$/);
  if (mortgagePartial) return `The property was saved, but the mortgage could not be saved. ${translateStaffClaimCreateText(mortgagePartial[1], locale)} The values were kept so you can retry without duplicating the property.`;
  const welcomeFailure = value.match(/^No se pudo guardar\/cargar la plantilla: (.+)$/);
  if (welcomeFailure) return `Could not save/load the template: ${translateStaffClaimCreateText(welcomeFailure[1], locale)}`;
  const localApiStatus = value.match(/^La API local respondió con estado (\d{3}|desconocido)\.$/);
  if (localApiStatus) return `The local API returned status ${localApiStatus[1] === 'desconocido' ? 'unknown' : localApiStatus[1]}.`;
  if (/no pasó la validación del cliente\.$/.test(value)) return 'The local response could not be validated. Retry the action; contact support if the problem continues.';
  if (value.endsWith(' · requerido')) return `${value.slice(0, -' · requerido'.length)} · required`;
  return value;
}

const textBindings=new WeakMap(),attributeBindings=new WeakMap();
const spanishByEnglish=new Map([...ENGLISH].map(([es,en])=>[en,es]));
const canonical=value=>spanishByEnglish.get(value)??value;
const excluded=node=>(node?.nodeType===1?node:node?.parentElement)?.closest?.('[data-portal-translate="off"]');
export function localizeStaffClaimCreateTextNode(node,locale='es'){
 if(!node||excluded(node)||node.parentElement?.closest?.('input,textarea'))return false;
 const value=node.nodeValue??node.textContent??'';
 let binding=textBindings.get(node);if(!binding||binding.last!==value)binding={source:canonical(value),last:value};
 const translated=translateStaffClaimCreateText(binding.source,locale),changed=value!==translated;
 if(changed){if('nodeValue'in node)node.nodeValue=translated;else node.textContent=translated}
 textBindings.set(node,{source:binding.source,last:translated});return changed;
}
export function localizeStaffClaimCreateAttributes(element,locale='es'){
 if(!element||excluded(element))return false;let changed=false,bindings=attributeBindings.get(element)??{};
 for(const key of ['aria-label','aria-description','placeholder','title','alt']){
  if(!element.hasAttribute?.(key))continue;const value=element.getAttribute(key);let binding=bindings[key];if(!binding||binding.last!==value)binding={source:canonical(value),last:value};
  const translated=translateStaffClaimCreateText(binding.source,locale);if(translated!==value){element.setAttribute(key,translated);changed=true}bindings[key]={source:binding.source,last:translated};
 }attributeBindings.set(element,bindings);return changed;
}
export function localizeStaffClaimCreateSection(section,locale='es',{document:doc=section?.ownerDocument??globalThis.document}={}){
 if(!section)return section;if(section.dataset&&section.dataset.staffClaimPreparationLocale===undefined)section.dataset.staffClaimPreparationLocale='';
 registerStaffClaimCreateLocale(section,{section:localizeStaffClaimCreateSection,text:localizeStaffClaimCreateTextNode,attributes:localizeStaffClaimCreateAttributes});
 if(doc?.createTreeWalker){const walker=doc.createTreeWalker(section,4);let node;while((node=walker.nextNode()))localizeStaffClaimCreateTextNode(node,locale)}
 else{const walk=node=>{if(excluded(node))return;const children=[...(node.children??[])];if(children.length)for(const child of children)walk(child);else localizeStaffClaimCreateTextNode(node,locale)};walk(section)}
 for(const element of [section,...(section.querySelectorAll?.('[aria-label], [aria-description], [placeholder], [title], [alt]')??[])])localizeStaffClaimCreateAttributes(element,locale);
 return section;
}
