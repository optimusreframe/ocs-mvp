const MAX_MESSAGES = 40;
const MAX_PROMPT_LENGTH = 500;

export function normalizePortalAssistantHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((item) => item && ['user', 'assistant'].includes(item.role) && typeof item.text === 'string')
    .slice(-MAX_MESSAGES)
    .map(({ role, text }) => ({ role, text: text.slice(0, MAX_PROMPT_LENGTH) }));
}

export function validatePortalAssistantPrompt(value) {
  const prompt = String(value || '').trim();
  if (!prompt) return { ok: false, error: 'Escribe una pregunta para continuar.' };
  if (prompt.length > MAX_PROMPT_LENGTH) return { ok: false, error: `La pregunta debe tener ${MAX_PROMPT_LENGTH} caracteres o menos.` };
  return { ok: true, prompt };
}

export function answerPortalAssistantDemo(value, language = 'en') {
  const checked = validatePortalAssistantPrompt(value);
  if (!checked.ok) return checked;
  const prompt = checked.prompt;
  const lower = prompt.toLocaleLowerCase();
  const spanish = String(language || '').toLowerCase().startsWith('es');
  let text = spanish
    ? 'Puedo orientarte sobre el progreso, los documentos publicados y cómo contactar a tu equipo. Esta demo no consulta otros datos del expediente.'
    : 'I can help with published documents, claim progress, and contacting your team. This demo does not look up other claim details.';
  if (/document|file|archivo|documento/.test(lower)) {
    text = spanish
      ? 'En Files puedes revisar los documentos que la agencia haya aprobado para este portal. Si no aparece un archivo, solicita ayuda al equipo desde Support.'
      : 'In Files, you can review documents the agency approved for this portal. If a file is missing, ask the team for help from Support.';
  } else if (/progress|status|estado|avance|claim|reclamo/.test(lower)) {
    text = spanish
      ? 'El portal muestra el estado y las actualizaciones que la agencia haya publicado. Para confirmar un detalle de tu expediente, usa “Ask a question” para dejar una solicitud de demo.'
      : 'The portal shows the status and updates the agency has published. To confirm a claim detail, use “Ask a question” to leave a demo request.';
  } else if (/appointment|cita|schedule|horario/.test(lower)) {
    text = spanish
      ? 'Puedes confirmar la cita mostrada o enviar una solicitud de otro horario. En esta demo la solicitud queda pendiente y no modifica un calendario real.'
      : 'You can confirm the appointment shown or request a different time. In this demo, a request stays pending and does not change a real calendar.';
  } else if (/person|agent|human|persona|agente|llamar|contact/.test(lower)) {
    text = spanish
      ? 'Usa “Request an agent” para crear una solicitud local pendiente. No se envía ningún mensaje ni se inicia una llamada.'
      : 'Use “Request an agent” to create a local pending request. No message is sent and no call is placed.';
  }
  return { ok: true, prompt, response: text };
}

export function appendPortalAssistantExchange(history, prompt, response) {
  const valid = validatePortalAssistantPrompt(prompt);
  if (!valid.ok) return normalizePortalAssistantHistory(history);
  const current = normalizePortalAssistantHistory(history);
  return [...current, { role: 'user', text: valid.prompt }, { role: 'assistant', text: String(response || '').slice(0, MAX_PROMPT_LENGTH) }].slice(-MAX_MESSAGES);
}
