const API_PREFIX = '/v1/';

export function assertLocalApiPath(path, origin) {
  if (typeof path !== 'string' || !path.startsWith(API_PREFIX) || /[\u0000-\u001f\u007f]/.test(path)) {
    throw new TypeError('Local API requests must use an absolute /v1/ path.');
  }

  let base;
  let target;
  try {
    base = new URL(origin);
    target = new URL(path, base);
  } catch {
    throw new TypeError('Local API request origin or path is invalid.');
  }

  if (!['http:', 'https:'].includes(base.protocol) || target.origin !== base.origin || !target.pathname.startsWith(API_PREFIX)) {
    throw new TypeError('Local API requests cannot leave the current origin or /v1/ boundary.');
  }

  return path;
}
