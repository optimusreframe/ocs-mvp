const callNoteLeadIns = [
  /^\s*(?:please\s+)?(?:create|write|prepare|draft)\s+(?:a\s+)?(?:call\s+note|call\s+summary|phone\s+call\s+note)\s*(?:(?:about|regarding|for)\s*)?/i,
  /^\s*(?:por favor\s+)?(?:crea|crear|redacta|prepara)\s+(?:una?\s+)?(?:nota de llamada|resumen de llamada)\s*(?:(?:sobre|acerca de|para)\s*)?/i,
];

function callNoteTopic(prompt, isSpanish) {
  let topic = typeof prompt === 'string' ? prompt.trim() : '';
  for (const pattern of callNoteLeadIns) topic = topic.replace(pattern, '');
  topic = topic.replace(/^[\s:;,.!?–—-]+|[\s:;,.!?–—-]+$/g, '').replace(/\s+/g, ' ').slice(0, 140);
  return topic || (isSpanish ? 'seguimiento del claim' : 'claim follow-up');
}

/** Build a fictional internal note; it does not represent a call or import call history. */
export function buildAssistantCallNoteProposal(prompt, language = 'es') {
  const isSpanish = String(language || '').toLowerCase().startsWith('es');
  const topic = callNoteTopic(prompt, isSpanish);
  const content = isSpanish
    ? `Tema: ${topic}\n\nResumen interno: [Completar con información ficticia revisada por el equipo.]\n\nPróximo paso: [Definir manualmente.]\n\nNota sintética de OCS Demo. No proviene de una llamada real ni de un historial importado.`
    : `Topic: ${topic}\n\nInternal summary: [Complete with fictional information reviewed by the team.]\n\nNext step: [Set manually.]\n\nSynthetic OCS Demo note. It does not come from a real call or imported call history.`;
  return {
    actionType: 'call_note',
    title: `${isSpanish ? 'Nota de llamada' : 'Call note'} · ${topic}`.slice(0, 200),
    summary: isSpanish
      ? 'Nota interna ficticia para editar y revisar. No inicia una llamada ni importa historial.'
      : 'Fictional internal note for editing and review. It does not place a call or import history.',
    claimId: null,
    preview: {
      recipientLabel: isSpanish ? 'Contacto ficticio · nota interna' : 'Synthetic contact · internal note',
      content,
      details: isSpanish
        ? 'Borrador local; sin audio, transcripción, número, proveedor ni llamada real.'
        : 'Local draft; no audio, transcript, phone number, provider, or real call.',
    },
  };
}
