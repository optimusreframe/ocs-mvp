const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Build a human-review proposal only. This function never renders or stores document bytes. */
export function buildAssistantDocumentProposal({ claimId, template } = {}) {
  if (!UUID.test(claimId || '') || !template || !UUID.test(template.id || '')
    || template.status !== 'draft' || !Number.isSafeInteger(template.version) || template.version < 1
    || typeof template.name !== 'string' || !template.name.trim() || template.name.length > 120) {
    throw new TypeError('Select an authorized claim and a current draft template.');
  }
  const templateName = template.name.trim();
  return Object.freeze({
    actionType: 'ai_proposal',
    title: `Documento · ${templateName}`.slice(0, 200),
    summary: 'Propuesta de documento de OCS Assistant. Requiere revisión humana; no se generó ni entregó ningún archivo.',
    claimId,
    preview: Object.freeze({
      actionScope: 'documentGeneration',
      modelLabel: 'OCS Demo · sin proveedor de IA',
      details: 'Revisar el claim y la plantilla seleccionados. La propuesta no genera, guarda, firma ni envía un documento.',
      documentTemplateDraftId: template.id,
      documentTemplateVersion: template.version,
    }),
  });
}
