const smsLeadIns = [
  /^\s*(?:please\s+)?(?:draft|write|prepare|compose)\s+(?:an?\s+)?(?:sms|text\s+message)\s*(?:(?:about|regarding|to|for)\s*)?/i,
  /^\s*(?:por favor\s+)?(?:borrador|redacta|prepara|escribe)\s+(?:un[oa]?\s+)?(?:sms|mensaje de texto)\s*(?:(?:sobre|acerca de|para|respecto a)\s*)?/i,
];

function smsTopic(prompt, isSpanish) {
  let topic = typeof prompt === 'string' ? prompt.trim() : '';
  for (const pattern of smsLeadIns) topic = topic.replace(pattern, '');
  topic = topic.replace(/^[\s:;,.!?–—-]+|[\s:;,.!?–—-]+$/g, '').replace(/\s+/g, ' ').slice(0, 120);
  return topic || (isSpanish ? 'la actualización del claim' : 'the claim update');
}

/** Build an editable SMS draft with no phone number and no delivery side effect. */
export function buildAssistantSmsProposal(prompt, language = 'es') {
  const isSpanish = String(language || '').toLowerCase().startsWith('es');
  const topic = smsTopic(prompt, isSpanish);
  const content = isSpanish
    ? `Hola, damos seguimiento a: ${topic}.\n\n[Revisa el mensaje y el contacto ficticio antes de cualquier uso.]\n\nBorrador OCS Demo · sin número y no enviado.`
    : `Hello, we are following up about: ${topic}.\n\n[Review the message and synthetic contact before any use.]\n\nOCS Demo draft · no phone number and not sent.`;
  return {
    actionType: 'sms_draft',
    title: `SMS · ${topic}`.slice(0, 200),
    summary: isSpanish
      ? 'Borrador ficticio de SMS. El contacto no tiene número y no se ha enviado.'
      : 'Synthetic SMS draft. No phone number is set and nothing has been sent.',
    claimId: null,
    preview: {
      recipientLabel: isSpanish ? 'Contacto SMS ficticio · sin número' : 'Synthetic SMS contact · no number',
      content,
      details: isSpanish
        ? 'Borrador local para editar en Aprobaciones. No contiene teléfono y no contacta Vonage ni otro servicio.'
        : 'Local draft for editing in Approvals. It contains no phone number and does not contact Vonage or another service.',
    },
  };
}
