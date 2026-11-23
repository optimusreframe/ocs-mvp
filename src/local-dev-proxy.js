const STAFF_SESSION_PATH = '/v1/auth/session';
const LOCAL_API_PREFIX = '/v1/';
const LOCAL_API_HEALTH_PATH = '/healthz';

/** Convert failed local API connections into bounded, no-store availability responses. */
export function handleLocalApiProxyError(request, response) {
  const pathname = String(request?.url ?? '').split('?', 1)[0];
  if (response?.headersSent || response?.writableEnded) return false;

  if (pathname !== STAFF_SESSION_PATH
    && pathname !== '/v1'
    && pathname !== LOCAL_API_HEALTH_PATH
    && !pathname.startsWith(LOCAL_API_PREFIX)) return false;

  const isSessionProbe = pathname === STAFF_SESSION_PATH;

  response.writeHead(503, {
    'cache-control': 'no-store',
    'content-type': 'application/problem+json; charset=utf-8',
  });
  response.end(JSON.stringify({
    status: 503,
    title: isSessionProbe ? 'Local authentication unavailable' : 'Local API unavailable',
    detail: isSessionProbe
      ? 'Use the local demo fallback; no staff session was created.'
      : 'The local API could not be reached; retry after it is available.',
  }));
  return true;
}
