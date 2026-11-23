export function beginCustomerTabRequest(requestVersions, { actor, clientId, tab, requestContextVersion }) {
  if (!(requestVersions instanceof Map)) throw new TypeError('A request version map is required.');
  const key = `${actor}:${clientId}:${tab}`;
  const requestId = (requestVersions.get(key) || 0) + 1;
  requestVersions.set(key, requestId);
  return Object.freeze({ key, requestId, actor, clientId, tab, requestContextVersion });
}

export function isCurrentCustomerTabRequest(request, requestVersions, current, { requireVisibleTab = false } = {}) {
  if (!request || !(requestVersions instanceof Map) || !current) return false;
  return requestVersions.get(request.key) === request.requestId
    && current.requestContextVersion === request.requestContextVersion
    && current.actor === request.actor
    && current.clientId === request.clientId
    && (!requireVisibleTab || current.tab === request.tab);
}

export function customerPageReadFailureState({ items = [], cursor = null, append = false, status = 0, message = '' } = {}) {
  if (!Array.isArray(items) || !(cursor === null || typeof cursor === 'string') || typeof append !== 'boolean'
    || !Number.isInteger(status) || typeof message !== 'string') throw new TypeError('Customer page failure state is invalid.');
  const accessDenied = [401, 403, 404].includes(status);
  return Object.freeze({
    items: append && !accessDenied ? items : Object.freeze([]),
    cursor: append && !accessDenied ? cursor : null,
    error: message,
    accessDenied,
  });
}
