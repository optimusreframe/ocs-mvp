const PRIVATE_DOCUMENT_STATES = /(?:archived|archivado|rejected|rechazado|quarantined|cuarentena|pending|pendiente|approval|aprobaci[oó]n|draft|borrador|interno)/i;
const PUBLIC_PORTAL_VISIBILITIES = new Set(['publicado al portal', 'cliente', 'customer']);
const PUBLIC_PORTAL_STATUSES = new Set(['visible · demo', 'visible · local', 'available_internal']);

export function visiblePortalDocuments(documents = [], claimId = '') {
  if (!claimId || !Array.isArray(documents)) return [];
  return documents.filter((document) =>
    document.relatedClaim === claimId &&
    // Policy source files are intake material and remain internal even if a
    // malformed or stale projection claims they were shared.
    (document.documentType || document.type) !== 'policy_source' &&
    String(document.classification || '').trim().toLowerCase() === 'customer_shareable' &&
    PUBLIC_PORTAL_VISIBILITIES.has(String(document.visibility || '').trim().toLowerCase()) &&
    PUBLIC_PORTAL_STATUSES.has(String(document.status || '').trim().toLowerCase()) &&
    (document.documentType || document.type) !== 'generated_template' &&
    (String(document.status || '').trim().toLowerCase() !== 'available_internal' || String(document.scanStatus || '').trim().toLowerCase() === 'clean') &&
    (!document.scanStatus || String(document.scanStatus).trim().toLowerCase() === 'clean') &&
    !PRIVATE_DOCUMENT_STATES.test(document.status || '')
  );
}
