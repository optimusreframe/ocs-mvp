const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const methodAllowlist = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const failureCodeAllowlist = new Set(['database_unavailable', 'rate_limit_unavailable', 'internal_error']);
const accessEventType = 'api.response_completed';

/** Rebuild the sole supported telemetry event from a server-generated correlation ID and method. */
export function sanitizeInternalErrorEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event) || event.eventType !== 'api.request_failed') return null;
  if (typeof event.requestId !== 'string' || !requestIdPattern.test(event.requestId)) return null;
  if (typeof event.failureCode !== 'string' || !failureCodeAllowlist.has(event.failureCode)) return null;
  const method = typeof event.method === 'string' ? event.method.toUpperCase() : '';
  return Object.freeze({
    eventType: 'api.request_failed',
    requestId: event.requestId,
    method: methodAllowlist.has(method) ? method : 'UNKNOWN',
    failureCode: event.failureCode,
  });
}

/** Send only reconstructed, caller-independent metadata to an optional sync or async reporter. */
export function reportInternalErrorSafely(reporter, event) {
  const safeEvent = sanitizeInternalErrorEvent(event);
  if (!safeEvent || typeof reporter !== 'function') return;
  try {
    Promise.resolve(reporter(safeEvent)).catch(() => {});
  } catch {
    // Telemetry failure must never escape into the request lifecycle.
  }
}

/** Build a process-local reporter that emits only the sanitized event as one JSON line. */
export function createSafeStderrReporter(writeLine = (line) => process.stderr.write(line)) {
  if (typeof writeLine !== 'function') throw new TypeError('A line writer is required.');
  return (event) => {
    const safeEvent = sanitizeInternalErrorEvent(event);
    if (!safeEvent) return;
    try {
      // Request IDs are retained for explicitly injected, policy-controlled
      // reporters, but must not enter the process-wide default log stream:
      // audit_events stores the same ID and could be joined to a case/object.
      const { requestId: _requestId, ...processEvent } = safeEvent;
      writeLine(`${JSON.stringify(processEvent)}\n`);
    } catch {
      // Logging failure must not affect API error handling.
    }
  };
}

/** Rebuild a minimal access event; URLs, query strings, identities, and payloads are never accepted. */
export function sanitizeAccessEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event) || event.eventType !== accessEventType) return null;
  if (typeof event.requestId !== 'string' || !requestIdPattern.test(event.requestId)) return null;
  const method = typeof event.method === 'string' ? event.method.toUpperCase() : '';
  if (!methodAllowlist.has(method) || !Number.isInteger(event.statusCode) || event.statusCode < 100 || event.statusCode > 599
    || typeof event.durationMs !== 'number' || !Number.isFinite(event.durationMs) || event.durationMs < 0 || event.durationMs > 3_600_000) return null;
  return Object.freeze({
    eventType: accessEventType,
    requestId: event.requestId,
    method,
    statusCode: event.statusCode,
    durationMs: Math.round(event.durationMs * 100) / 100,
  });
}

/** Send only reconstructed response metadata to an optional operational sink. */
export function reportAccessEventSafely(reporter, event) {
  const safeEvent = sanitizeAccessEvent(event);
  if (!safeEvent || typeof reporter !== 'function') return;
  try {
    Promise.resolve(reporter(safeEvent)).catch(() => {});
  } catch {
    // Access telemetry must never alter a completed response.
  }
}

/** Build a process-local stdout reporter for minimized access events. */
export function createSafeStdoutAccessReporter(writeLine = (line) => process.stdout.write(line)) {
  if (typeof writeLine !== 'function') throw new TypeError('A line writer is required.');
  return (event) => {
    const safeEvent = sanitizeAccessEvent(event);
    if (!safeEvent) return;
    try {
      // Keep cross-record correlation out of the default process sink.
      const { requestId: _requestId, ...processEvent } = safeEvent;
      writeLine(`${JSON.stringify(processEvent)}\n`);
    } catch {
      // Logging failure must not affect a completed response.
    }
  };
}
