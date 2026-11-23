export function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = 8000) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch function is required.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw new TypeError('The request timeout must be between 1 and 120000 milliseconds.');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error('Request timed out.'));
      controller?.abort();
    }, timeoutMs);
  });
  let request;
  try {
    request = Promise.resolve(fetchImpl(url, controller ? { ...options, signal: controller.signal } : options));
  } catch (error) {
    clearTimeout(timeoutId);
    return Promise.reject(error);
  }
  return Promise.race([request, timeout]).finally(() => clearTimeout(timeoutId));
}
