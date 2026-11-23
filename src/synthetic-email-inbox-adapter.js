import { SYNTHETIC_EMAIL_SOURCE_IDS } from '../packages/ocs-domain/src/integration-inbox.js';
export { SYNTHETIC_EMAIL_SOURCE_IDS };

const allowedSources = new Set(SYNTHETIC_EMAIL_SOURCE_IDS);
const digest = async value => {
  if (!globalThis.crypto?.subtle) throw new Error('No se puede crear un fingerprint local en este navegador.');
  const bytes = new TextEncoder().encode(value);
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
};
const newKey = () => globalThis.crypto?.randomUUID?.() || `ocs-demo-${Date.now()}-${Math.random().toString(16).slice(2)}`;

async function request(fetchImpl, path, options) {
  const response = await fetchImpl(path, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || body.message || `La API local respondió ${response.status}.`);
  return body;
}

/**
 * Bridges a hardcoded synthetic email reference into the local integration inbox.
 * It intentionally has no input for subject, sender, body, attachments or contact data.
 */
export async function enqueueSyntheticEmailEnvelope({ fetchImpl, sourceMessageId, occurredAt = new Date().toISOString() } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A same-origin local API client is required.');
  if (!allowedSources.has(sourceMessageId)) throw new TypeError('Solo se aceptan referencias de mensajes sintéticos conocidos.');
  const connections = await request(fetchImpl, '/v1/agency/integration-connections');
  let connection = (connections.items || []).find(item => item.provider === 'gmail' && item.status === 'disconnected');
  if (!connection) {
    if ((connections.items || []).some(item => item.provider === 'gmail')) throw new Error('La propuesta Gmail existente no está desconectada; no se puede agregar un fixture.');
    connection = await request(fetchImpl, '/v1/agency/integration-connections', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': newKey() },
      body: JSON.stringify({ provider: 'gmail' }),
    });
  }
  const sourceEventKey = await digest(`ocs-synthetic-email-source-v1:${sourceMessageId}`);
  const payloadDigest = await digest(`ocs-synthetic-email-metadata-v1:${sourceMessageId}`);
  const event = await request(fetchImpl, `/v1/agency/integration-connections/${encodeURIComponent(connection.id)}/demo-events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': newKey() },
    body: JSON.stringify({ sourceEventKey, eventType: 'gmail.message.received', payloadDigest, occurredAt, demoSourceMessageId: sourceMessageId }),
  });
  return Object.freeze({ connection, event, externalServices: false, synthetic: true });
}
