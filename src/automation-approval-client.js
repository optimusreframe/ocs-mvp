export function buildAutomationApprovalDraftRequest({ rule, proposal, event, idempotencyKey } = {}) {
  if (!rule || typeof rule.id !== 'string' || !rule.id.trim()
      || !Number.isSafeInteger(rule.version) || rule.version < 1
      || !proposal || typeof proposal.deduplicationKey !== 'string' || !proposal.deduplicationKey.trim()
      || !event || typeof event !== 'object' || Array.isArray(event)
      || typeof event.eventId !== 'string' || !event.eventId.trim()
      || typeof event.eventType !== 'string' || !event.eventType.trim()
      || !event.data || typeof event.data !== 'object' || Array.isArray(event.data)
      || typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
    throw new TypeError('La propuesta necesita regla, evento e identificador de idempotencia válidos.');
  }
  return Object.freeze({
    url: `/v1/agency/automation-rules/${encodeURIComponent(rule.id)}/proposals`,
    init: Object.freeze({
      method: 'POST',
      headers: Object.freeze({
        'content-type': 'application/json',
        'if-match': `"${rule.version}"`,
        'idempotency-key': idempotencyKey,
      }),
      body: JSON.stringify({ ...event, proposalKey: proposal.deduplicationKey }),
    }),
  });
}

export async function createAutomationApprovalDraft({ request, actor, rule, proposal, event, idempotencyKey } = {}) {
  if (typeof request !== 'function') throw new TypeError('La propuesta requiere un transporte API local.');
  const { url, init } = buildAutomationApprovalDraftRequest({ rule, proposal, event, idempotencyKey });
  const response = await request(url, init, actor);
  let body = {};
  try { body = await response.json(); } catch {}
  return { response, body };
}
