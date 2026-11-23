const promptLimit = 500;
const scopes = Object.freeze({
  financialChange: /\b(?:pay|refund|transfer)\s+(?:the\s+)?(?:client|claim|invoice|payment|funds)|\b(?:issue|approve)\s+(?:a\s+)?(?:payment|check|cheque)|\b(?:pagar|reembolsar|transferir)\s+(?:al\s+cliente|el\s+pago|fondos)|\b(?:emitir|aprobar)\s+(?:un\s+)?cheque\b/i,
  portalPublish: /\b(publish|post|update the portal|portal update|publicar|actualizar el portal)\b/i,
  smsDraft: /\b(draft|write|prepare|compose|send) (an? )?(sms|text message)|\b(borrador|redacta|prepara|escribe|envía|enviar) (un )?(sms|mensaje de texto)\b/i,
  emailDraft: /\b(draft|write|prepare|compose) (an? )?(email|reply|message)|\b(borrador|redacta|prepara|escribe) (un )?(correo|email|respuesta|mensaje)\b/i,
  callNote: /\b(create|write|prepare|draft) (a )?(call note|call summary|phone call note)|\b(crea|crear|redacta|prepara) (una? )?(nota de llamada|resumen de llamada)\b/i,
  documentGeneration: /\b(generate|create|draft|prepare) (a )?(document|claim letter|letter|form)|\b(genera|generar|crea|crear|prepara|redacta) (un )?(documento|carta|formulario)\b/i,
  signaturePacket: /\b(prepare|create|draft) (a )?(signature packet|signing packet|signature envelope)|\b(prepara|crear|crea) (un )?(paquete de firma|sobre de firma)\b/i,
  workflowChange: /\b(change|update|modify|edit) (the )?(claim )?(workflow|claim stages|workflow rules)|\b(cambia|cambiar|actualiza|modifica) (el )?(flujo de trabajo|etapas del claim|workflow)\b/i,
  internalTask: /\b(create|make|assign|schedule) (an? )?(internal )?(task|follow.?up)|\b(crea|crear|asigna|programa) (una? )?(tarea|seguimiento)\b/i,
});
const assistantCopy = Object.freeze({
  en: Object.freeze({
    empty: 'Enter a question to get a demo response.', tooLong: 'The prompt exceeds the 500-character limit.',
    roleUnavailable: 'The demo role could not be verified. The question was blocked.', readDenied: 'This demo role cannot read claims. No response was generated.',
    proposalDenied: 'Agency policy or this demo role does not allow preparing that action. No proposal was created.',
    persistenceFailed: 'The response was not saved locally. Check available browser storage and try again.',
    financeBlocked: 'Financial changes are blocked for OCS Assistant.', responseSaved: 'Synthetic response saved · no external AI provider.',
    question: 'Demo question', read: 'Read-only question', proposal: 'Proposal', task: 'internal task', email: 'email draft', sms: 'SMS draft', call: 'call note', document: 'document generation', portal: 'portal update', signature: 'signature packet', workflow: 'workflow change', finance: 'blocked financial change',
    openClaims: 'Open demo claims', openTasks: 'Open demo tasks', review: 'Send proposal for human review', prepareEmailDraft: 'Prepare email draft', prepareSmsDraft: 'Prepare SMS draft', prepareCallNote: 'Prepare call note', savedReview: 'View review', savedDraft: 'View draft', saving: 'Saving proposal…',
    openDocuments: 'Open documents', openCalendar: 'Open calendar', openApprovals: 'Open approvals',
    providerOff: 'Synthetic response · no external AI',
  }),
  es: Object.freeze({
    empty: 'Escribe una consulta para recibir una respuesta de demo.', tooLong: 'La consulta supera el límite de 500 caracteres.',
    roleUnavailable: 'No se pudo verificar el rol demo. La consulta queda bloqueada.', readDenied: 'Tu rol demo no tiene lectura autorizada de claims. No se generó una respuesta.',
    proposalDenied: 'La política de agencia o tu rol demo no permite preparar esta acción. No se generó una propuesta.',
    persistenceFailed: 'No se guardó en el almacenamiento local. Revisa el espacio disponible e inténtalo de nuevo.',
    financeBlocked: 'Los cambios financieros están bloqueados para OCS Assistant.', responseSaved: 'Respuesta sintética guardada · sin IA externa.',
    question: 'Pregunta demo', read: 'Consulta de lectura', proposal: 'Propuesta', task: 'tarea interna', email: 'borrador de email', sms: 'borrador de SMS', call: 'nota de llamada', document: 'generación de documento', portal: 'actualización del portal', signature: 'paquete de firma', workflow: 'cambio de workflow', finance: 'cambio financiero bloqueado',
    openClaims: 'Abrir claims demo', openTasks: 'Abrir tareas demo', review: 'Enviar propuesta a revisión humana', prepareEmailDraft: 'Preparar borrador de email', prepareSmsDraft: 'Preparar borrador de SMS', prepareCallNote: 'Preparar nota de llamada', savedReview: 'Ver revisión', savedDraft: 'Ver borrador', saving: 'Guardando propuesta…',
    openDocuments: 'Abrir documentos', openCalendar: 'Abrir calendario', openApprovals: 'Abrir aprobaciones',
    providerOff: 'Respuesta sintética · sin IA externa',
  }),
});

export function assistantDemoCopy(key, language = 'en') {
  const locale = String(language || '').toLowerCase().startsWith('es') ? 'es' : 'en';
  return assistantCopy[locale][key] || assistantCopy.en[key] || String(key);
}

export function validateAssistantDemoPrompt(value) {
  if (typeof value !== 'string') return { ok: false, reason: 'invalid' };
  const prompt = value.trim();
  if (!prompt) return { ok: false, reason: 'empty' };
  if (prompt.length > promptLimit) return { ok: false, reason: 'too_long' };
  return { ok: true, prompt };
}

/** Read-only questions stay read-only; explicit mutations become approval scopes. */
export function classifyAssistantDemoIntent(prompt) {
  const text = String(prompt || '');
  for (const scope of ['financialChange', 'workflowChange', 'signaturePacket', 'documentGeneration', 'callNote', 'smsDraft', 'portalPublish', 'emailDraft', 'internalTask']) {
    if (scopes[scope].test(text)) return scope;
  }
  return 'search';
}

export function classifyAssistantDemoQueryTarget(prompt) {
  const text = String(prompt || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/\b(approvals?|approval requests?|aprobaciones?|propuestas pendientes)\b/.test(text)) return 'approvals';
  if (/\b(calendar|events?|appointments?|agenda|calendario|citas?)\b/.test(text)) return 'calendar';
  if (/\b(documents?|files?|attachments?|documentos?|archivos?|adjuntos?)\b/.test(text)) return 'documents';
  if (/\b(tasks?|tareas?|follow.?ups?|seguimientos?)\b/.test(text)) return 'tasks';
  if (/\b(claims?|siniestros?|reclamos?)\b/.test(text)) return 'claims';
  if (/\b(clients?|customers?|clientes?)\b/.test(text)) return 'clients';
  return 'summary';
}

/** Extract only explicit, bounded local filters; never turn the full prompt into a record search. */
export function classifyAssistantDemoQueryFilters(prompt, target) {
  const text = String(prompt || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const original = String(prompt || '');
  const quoted = original.match(/["“]([^"”]+)["”]/)?.[1]?.trim();
  const filters = {};
  if (quoted) filters.q = quoted.slice(0, 100);
  if (target === 'tasks') {
    if (/\b(open|abiert[oa]s?|pending|pendientes?)\b/.test(text)) filters.status = 'open';
    else if (/\b(in progress|en curso|en progreso)\b/.test(text)) filters.status = 'in_progress';
    else if (/\b(blocked|bloquead[oa]s?)\b/.test(text)) filters.status = 'blocked';
    else if (/\b(done|completed|complete|completad[oa]s?|finalizad[oa]s?)\b/.test(text)) filters.status = 'done';
    else if (/\b(cancelled|canceled|cancelad[oa]s?)\b/.test(text)) filters.status = 'cancelled';
  } else if (target === 'claims') {
    if (/\b(open|abiert[oa]s?)\b/.test(text)) filters.status = 'open';
    else if (/\b(closed|cerrad[oa]s?|archived|archivad[oa]s?)\b/.test(text)) filters.status = 'closed';
  } else if (target === 'approvals') {
    if (/\b(pending|pendientes?|por revisar)\b/.test(text)) filters.status = 'pending';
    else if (/\b(approved|aprobadas?|aprobado)\b/.test(text)) filters.status = 'approved';
    else if (/\b(rejected|rechazadas?|rechazado)\b/.test(text)) filters.status = 'rejected';
    else if (/\b(cancelled|canceled|canceladas?|cancelados?)\b/.test(text)) filters.status = 'cancelled';
  } else if (target === 'calendar') {
    if (/\b(scheduled|programad[oa]s?|agendad[oa]s?)\b/.test(text)) filters.status = 'scheduled';
    else if (/\b(completed|completad[oa]s?|finalizad[oa]s?)\b/.test(text)) filters.status = 'completed';
    else if (/\b(cancelled|canceled|cancelad[oa]s?)\b/.test(text)) filters.status = 'cancelled';
  }
  return filters;
}

/** Summarize only one API-authorized synthetic page; never include contact or opaque ID fields. */
export function answerAssistantDemoReadQuery(prompt, { records = [], target = 'summary', capabilities = [], language = 'es' } = {}) {
  const es = String(language || '').toLowerCase().startsWith('es');
  const requiredCapability = { tasks: 'tasks.read', claims: 'claims.read', clients: 'clients.read', documents: 'documents.read', calendar: 'calendar.read', approvals: 'approvals.read' }[target];
  if (!requiredCapability || !Array.isArray(capabilities) || !capabilities.includes(requiredCapability)) {
    return es ? 'Tu rol no tiene permiso para leer estos registros. No se consultaron datos.' : 'Your role cannot read these records. No data was queried.';
  }
  if (!Array.isArray(records)) return es ? 'La página local de datos no está disponible.' : 'The local data page is unavailable.';
  const safe = records.slice(0, 25).map((record) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
    if (target === 'tasks') {
      const title = typeof record.title === 'string' ? record.title.trim().slice(0, 120) : '';
      const status = typeof record.status === 'string' ? record.status.slice(0, 40) : '';
      const priority = typeof record.priority === 'string' ? record.priority.slice(0, 20) : '';
      const dueAt = typeof record.dueAt === 'string' ? record.dueAt.slice(0, 30) : '';
      return title ? { title, status, priority, dueAt } : null;
    }
    if (target === 'claims') {
      const claimNumber = typeof record.claimNumber === 'string' ? record.claimNumber.trim().slice(0, 80) : '';
      const stage = typeof record.stage === 'string' ? record.stage.slice(0, 40) : '';
      const lossType = typeof record.lossType === 'string' ? record.lossType.slice(0, 40) : '';
      return claimNumber ? { claimNumber, stage, lossType } : null;
    }
    if (target === 'documents') {
      const documentType = typeof record.documentType === 'string' ? record.documentType.slice(0, 60) : '';
      const status = typeof record.status === 'string' ? record.status.slice(0, 40) : '';
      const classification = typeof record.classification === 'string' ? record.classification.slice(0, 30) : '';
      return documentType ? { documentType, status, classification } : null;
    }
    if (target === 'calendar') {
      const eventType = typeof record.eventType === 'string' ? record.eventType.slice(0, 40) : '';
      const status = typeof record.status === 'string' ? record.status.slice(0, 20) : '';
      const startsAt = typeof record.startsAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(record.startsAt) ? record.startsAt.slice(0, 16) : '';
      return eventType && startsAt ? { eventType, status, startsAt } : null;
    }
    if (target === 'approvals') {
      const actionType = typeof record.actionType === 'string' ? record.actionType.slice(0, 50) : '';
      const status = typeof record.status === 'string' ? record.status.slice(0, 20) : '';
      return actionType && status ? { actionType, status } : null;
    }
    const displayName = typeof record.displayName === 'string' ? record.displayName.trim().slice(0, 100) : '';
    const status = typeof record.status === 'string' ? record.status.slice(0, 40) : '';
    return displayName ? { displayName, status } : null;
  }).filter(Boolean);
  if (!safe.length) {
    const label = target === 'tasks' ? (es ? 'tareas' : 'tasks') : target === 'claims' ? (es ? 'claims' : 'claims') : target === 'documents' ? (es ? 'documentos' : 'documents') : target === 'calendar' ? (es ? 'eventos' : 'calendar events') : target === 'approvals' ? (es ? 'aprobaciones' : 'approvals') : (es ? 'clientes' : 'clients');
    return es ? `La página accesible de la API local no contiene ${label}. No se consultó ninguna fuente externa.` : `The accessible local API page contains no ${label}. No external source was queried.`;
  }
  if (target === 'documents') {
    const examples = safe.slice(0, 5).map((document) => [document.documentType, document.status, document.classification].filter(Boolean).join(' · ')).join(' | ');
    return es
      ? `Documentos sintéticos visibles en la página local: ${safe.length}. Tipos, estados y clasificación: ${examples}. Sin nombres de archivo, contenido ni IA externa.`
      : `Synthetic documents visible on the local page: ${safe.length}. Types, statuses and classification: ${examples}. No filenames, content or external AI.`;
  }
  if (target === 'calendar') {
    const examples = safe.slice(0, 5).map((event) => [event.startsAt, event.eventType, event.status].filter(Boolean).join(' · ')).join(' | ');
    return es
      ? `Eventos sintéticos visibles en la ventana local: ${safe.length}. Primeros eventos: ${examples}. Sin títulos, ubicación ni datos del claim.`
      : `Synthetic events visible in the local window: ${safe.length}. First events: ${examples}. No titles, locations or claim details.`;
  }
  if (target === 'approvals') {
    const counts = new Map();
    for (const item of safe) counts.set(`${item.status} · ${item.actionType}`, (counts.get(`${item.status} · ${item.actionType}`) || 0) + 1);
    const summary = [...counts.entries()].slice(0, 5).map(([label, count]) => `${label}: ${count}`).join(' | ');
    return es
      ? `Aprobaciones sintéticas visibles en la página local: ${safe.length}. Conteo por estado y tipo: ${summary}. Sin títulos, contenido ni datos de claims.`
      : `Synthetic approvals visible on the local page: ${safe.length}. Counts by status and type: ${summary}. No titles, content or claim details.`;
  }
  if (target === 'tasks') {
    const examples = safe.slice(0, 5).map((task) => {
      const details = [task.status, task.priority, task.dueAt].filter(Boolean).join(' · ');
      return `${task.title}${details ? ` · ${details}` : ''}`;
    }).join(' | ');
    return es
      ? `Tareas sintéticas visibles en la página local: ${safe.length}. Primeras tareas: ${examples}. Sin IA externa.`
      : `Synthetic tasks visible on the local page: ${safe.length}. First tasks: ${examples}. No external AI.`;
  }
  if (target === 'claims') {
    const examples = safe.slice(0, 5).map((claim) => {
      const details = [claim.stage, claim.lossType].filter(Boolean).join(' · ');
      return `${claim.claimNumber}${details ? ` · ${details}` : ''}`;
    }).join(' | ');
    return es
      ? `Claims sintéticos visibles en la página local: ${safe.length}. Primeros claims: ${examples}. Sin IA externa.`
      : `Synthetic claims visible on the local page: ${safe.length}. First claims: ${examples}. No external AI.`;
  }
  const examples = safe.slice(0, 5).map((client) => `${client.displayName}${client.status ? ` · ${client.status}` : ''}`).join(' | ');
  return es
    ? `Clientes sintéticos visibles en la página local: ${safe.length}. Primeros clientes: ${examples}. Sin IA externa.`
    : `Synthetic clients visible on the local page: ${safe.length}. First clients: ${examples}. No external AI.`;
}

export function answerAssistantDemoPrompt(prompt, scope, language = 'es') {
  const text = String(prompt || '');
  const es = String(language || '').toLowerCase().startsWith('es');
  if (scope === 'financialChange') return es ? 'OCS Assistant no ejecuta ni prepara cambios financieros. Revisa manualmente el registro autorizado.' : 'OCS Assistant does not execute or prepare financial changes. Review the authorized record manually.';
  if (scope === 'portalPublish') return es ? 'Puedo preparar una propuesta de actualización del portal para revisión humana. No se publica ni se notifica al cliente.' : 'I can prepare a portal update proposal for human review. Nothing is published or sent to the client.';
  if (scope === 'smsDraft') return es ? 'Puedo preparar un borrador de SMS para revisión humana. No se envía ni se contacta ningún servicio.' : 'I can prepare an SMS draft for human review. Nothing is sent and no service is contacted.';
  if (scope === 'emailDraft') return es ? 'Puedo preparar un borrador de correo para revisión humana. Nada se envía desde esta demo.' : 'I can prepare an email draft for human review. Nothing is sent from this demo.';
  if (scope === 'callNote') return es ? 'Puedo preparar una nota ficticia de llamada para revisión humana. No se inicia ninguna llamada.' : 'I can prepare a synthetic call note for human review. No call is placed.';
  if (scope === 'documentGeneration') return es ? 'Puedo preparar una propuesta de documento ficticio para revisión humana. No se genera ni publica un documento legal.' : 'I can prepare a synthetic document proposal for human review. No legal document is generated or published.';
  if (scope === 'signaturePacket') return es ? 'Puedo preparar una propuesta de paquete de firma para revisión humana. No se crea un sobre legal ni se solicita una firma.' : 'I can prepare a signature packet proposal for human review. No legal envelope is created and no signature is requested.';
  if (scope === 'workflowChange') return es ? 'Puedo preparar una propuesta de cambio de workflow para revisión humana. No se cambia ni publica la configuración.' : 'I can prepare a workflow change proposal for human review. Configuration is not changed or published.';
  if (scope === 'internalTask') return es ? 'Puedo preparar una tarea interna para que una persona la revise y apruebe. Todavía no se asigna ni ejecuta.' : 'I can prepare an internal task for a person to review and approve. It is not assigned or run yet.';
  if (/payment|pago|sheet|concili|transaction/i.test(text)) return es ? 'La hoja de referencia permanece en solo lectura. Revisa la coincidencia sugerida y registra una anotación local; OCS no escribirá en Google Sheets.' : 'The reference sheet remains read-only. Review the suggested match and record a local annotation; OCS will not write to Google Sheets.';
  if (/photo|document|evidence|foto|documento|evidencia/i.test(text)) return es ? 'Revisa los documentos asociados y comprueba qué evidencia falta. Para contactar al cliente, solicita un borrador sujeto a revisión humana; no se envía.' : 'Review the linked documents and check what evidence is missing. To contact the client, request a draft for human review; nothing is sent.';
  return es ? 'Puedo orientar sobre datos sintéticos autorizados de clientes y claims. Estas respuestas de demostración no consultan datos reales ni ejecutan acciones.' : 'I can guide you through authorized synthetic client and claim data. These demo responses do not look up real data or execute actions.';
}
