const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ROLES = new Set(['agency_admin', 'adjuster', 'assistant', 'accounting']);

export function validateClaimAssigneePage(body, expectedRegion, limit = 100) {
  if (!/^[A-Z]{2}$/.test(expectedRegion || '') || !Number.isSafeInteger(limit) || limit < 1 || limit > 100
    || !body || body.region !== expectedRegion || !Array.isArray(body.items) || body.items.length > limit
    || !(body.nextCursor === null || typeof body.nextCursor === 'string' && body.nextCursor.length > 0 && body.nextCursor.length <= 500)
    || !body.items.every((item) => item && UUID.test(item.membershipId || '') && ROLES.has(item.role))) {
    throw new TypeError('La lista de responsables elegibles no pasó la validación del cliente.');
  }
  const ids = new Set();
  for (const item of body.items) {
    if (ids.has(item.membershipId)) throw new TypeError('La lista de responsables elegibles contiene duplicados.');
    ids.add(item.membershipId);
  }
  return Object.freeze({
    region: body.region,
    items: Object.freeze(body.items.map((item) => Object.freeze({ membershipId: item.membershipId, role: item.role }))),
    nextCursor: body.nextCursor,
  });
}

export function mergeClaimAssigneePages(existing, incoming) {
  const seen = new Set();
  return Object.freeze([...existing, ...incoming].filter((item) => {
    if (seen.has(item.membershipId)) return false;
    seen.add(item.membershipId);
    return true;
  }));
}
