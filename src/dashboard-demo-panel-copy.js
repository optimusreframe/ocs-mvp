const COPY = Object.freeze({
  es: Object.freeze({
    journeyTitle: 'Recorrido guiado del claim',
    journeyDescription: 'Cinco pasos conectados para explorar un reclamo de muestra. No se envían datos.',
    journeyClaimDescription: (claim) => `${claim.ocsId} · ${claim.customer} · registros ficticios guardados en este navegador`,
    journeySteps: Object.freeze(['Crear un claim', 'Asignar una tarea', 'Agregar un documento', 'Preparar una comunicación', 'Revisar el borrador']),
    doneLocal: 'Listo · local', next: 'Siguiente', pending: 'Pendiente', steps: 'pasos', openStep: 'Abrir paso', complete: 'Recorrido completado',
    journeyPrivacy: 'Demo local · sin email, SMS, firma ni publicación reales',
    stepDescription: (id) => `Paso ${{ claim: 1, task: 2, document: 3, communication: 4, approval: 5 }[id] || 1} del recorrido guiado · datos ficticios guardados solo en este navegador. Nada se envía.`,
    seedLossType: 'Agua', seedAddress: 'Propiedad de demostración · Orlando', seedCarrier: 'Carrier de prueba', seedNextAction: 'Revisar evidencia demo',
    clientLabel: 'Cliente demo', contactLabel: 'contacto ficticio',
    seedTaskTitle: 'Revisar fotos de daños · demo', seedPriority: 'Alta', seedChecklist: 'Confirmar archivo de ejemplo',
    seedDocumentTitle: 'Evidencia inicial · demo', seedVisibility: 'Requiere aprobación',
    seedCommunicationTitle: 'Seguimiento inicial · demo', seedFollowUpTag: 'Seguimiento',
    seedCommunicationContent: 'Hola Sofia, estamos revisando la información de tu reclamo de demostración. Este borrador no se enviará.',
    scenariosTitle: 'Escenarios de demostración',
    scenariosDescription: 'Agrega un recorrido sintético completo a este workspace local. No reemplaza tus cambios.',
    fictionalData: 'Datos ficticios', addScenario: 'Agregar escenario',
    scenarios: Object.freeze([
      Object.freeze(['Daño por agua · nuevo claim', 'Cliente, claim, tarea, documento y borrador ligado.']),
      Object.freeze(['Portal · solicitud de cliente', 'Claim, cita local, solicitud y documento visible.']),
      Object.freeze(['Conciliación · Sheets read-only', 'Claim sintético y anotación OCS asociada a una fila de muestra.']),
    ]),
    changeAudit: 'Auditoría de cambios · demo local', recentActivity: 'Actividad reciente · demo local',
    eventOne: 'evento', eventMany: 'eventos',
    emptyActivity: 'Las acciones de esta sesión aparecerán aquí.', defaultAdmin: 'Admin demo',
    taskHistory: 'Historial de movimientos · Demo', movementOne: 'movimiento', movementMany: 'movimientos',
    emptyTaskHistory: 'Al mover una tarea de columna se registrará aquí el cambio, el rol demo y la hora.',
  }),
  en: Object.freeze({
    journeyTitle: 'Guided claim journey',
    journeyDescription: 'Five connected steps to explore a sample claim. No data is sent.',
    journeyClaimDescription: (claim) => `${claim.ocsId} · ${claim.customer} · fictional records saved in this browser`,
    journeySteps: Object.freeze(['Create a claim', 'Assign a task', 'Add a document', 'Prepare a message', 'Review the draft']),
    doneLocal: 'Done · local', next: 'Next', pending: 'Pending', steps: 'steps', openStep: 'Open step', complete: 'Journey complete',
    journeyPrivacy: 'Local demo · no real email, SMS, signature, or publication',
    stepDescription: (id) => `Step ${{ claim: 1, task: 2, document: 3, communication: 4, approval: 5 }[id] || 1} of the guided journey · fictional data saved only in this browser. Nothing is sent.`,
    seedLossType: 'Water', seedAddress: 'Sample property · Orlando', seedCarrier: 'Sample carrier', seedNextAction: 'Review demo evidence',
    clientLabel: 'Demo client', contactLabel: 'fictional contact',
    seedTaskTitle: 'Review damage photos · demo', seedPriority: 'High', seedChecklist: 'Confirm sample file',
    seedDocumentTitle: 'Initial evidence · demo', seedVisibility: 'Approval required',
    seedCommunicationTitle: 'Initial follow-up · demo', seedFollowUpTag: 'Follow-up',
    seedCommunicationContent: 'Hi Sofia, we are reviewing the information for your demo claim. This draft will not be sent.',
    scenariosTitle: 'Demo scenarios',
    scenariosDescription: 'Add a complete synthetic workflow to this local workspace. Existing changes stay intact.',
    fictionalData: 'Fictional data', addScenario: 'Add scenario',
    scenarios: Object.freeze([
      Object.freeze(['Water damage · new claim', 'Customer, claim, task, document, and linked draft.']),
      Object.freeze(['Portal · customer request', 'Claim, local appointment, request, and visible document.']),
      Object.freeze(['Reconciliation · Sheets read-only', 'Synthetic claim and OCS annotation linked to a sample row.']),
    ]),
    changeAudit: 'Change audit · local demo', recentActivity: 'Recent activity · local demo',
    eventOne: 'event', eventMany: 'events',
    emptyActivity: 'Actions from this session will appear here.', defaultAdmin: 'Demo admin',
    taskHistory: 'Movement history · Demo', movementOne: 'movement', movementMany: 'movements',
    emptyTaskHistory: 'Moving a task between columns records the change, demo role, and time here.',
  }),
});

export function dashboardDemoPanelCopy(language = 'es') {
  return COPY[String(language).toLowerCase().startsWith('en') ? 'en' : 'es'];
}

export function dashboardDemoPanelCopyKeys() {
  return Object.freeze(Object.keys(COPY.es));
}
