const emailLeadIns = [
  /^\s*(?:please\s+)?(?:draft|write|prepare|compose)\s+(?:an?\s+)?(?:email|reply|message)\s*(?:(?:about|regarding|to|for)\s*)?/i,
  /^\s*(?:por favor\s+)?(?:borrador|redacta|prepara|escribe)\s+(?:un[oa]?\s+)?(?:correo|email|respuesta|mensaje)\s*(?:(?:sobre|acerca de|para|respecto a)\s*)?/i,
];

function emailTopic(prompt, isSpanish) {
  let topic = typeof prompt === 'string' ? prompt.trim() : '';
  for (const pattern of emailLeadIns) topic = topic.replace(pattern, '');
  topic = topic.replace(/^[\s:;,.!?–—-]+|[\s:;,.!?–—-]+$/g, '').replace(/\s+/g, ' ').slice(0, 140);
  return topic || (isSpanish ? 'la actualización del claim' : 'the claim update');
}

/** Build an editable email_draft preview. It contains no recipient address and never sends. */
export function buildAssistantEmailProposal(prompt, language = 'es') {
  const isSpanish = String(language || '').toLowerCase().startsWith('es');
  const topic = emailTopic(prompt, isSpanish);
  const subject = `${isSpanish ? 'Seguimiento' : 'Follow-up'} · ${topic}`.slice(0, 200);
  const content = isSpanish
    ? `Hola,\n\nDamos seguimiento a: ${topic}.\n\n[Completa y revisa los datos del claim y el destinatario antes de aprobar.]\n\nBorrador ficticio de OCS Demo. No se ha enviado a ninguna dirección.\n\nSaludos,\nEquipo de la agencia demo`
    : `Hello,\n\nWe are following up about: ${topic}.\n\n[Complete and review the claim details and recipient before approval.]\n\nSynthetic OCS Demo draft. Nothing has been sent to any address.\n\nRegards,\nDemo agency team`;
  return {
    actionType: 'email_draft',
    title: `Email · ${topic}`.slice(0, 200),
    summary: isSpanish
      ? 'Borrador ficticio creado por OCS Assistant. Edita destinatario, asunto y contenido antes de someterlo a revisión; no se envía.'
      : 'Synthetic draft created by OCS Assistant. Edit the recipient, subject and content before submitting for review; nothing is sent.',
    claimId: null,
    preview: {
      recipientLabel: isSpanish ? 'Destinatario ficticio · por seleccionar' : 'Synthetic recipient · not selected',
      subject,
      content,
      details: isSpanish
        ? 'Borrador local creado con reglas de demo. No contiene una dirección de correo y no contacta Gmail ni otro servicio.'
        : 'Local draft created with demo rules. It contains no email address and does not contact Gmail or another service.',
    },
  };
}

