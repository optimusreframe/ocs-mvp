const safeErrorCodes = new Set([
  // Node.js process/filesystem/network errors used by local maintenance tasks.
  'ABORT_ERR', 'EACCES', 'EADDRINUSE', 'EAGAIN', 'EBUSY', 'ECONNREFUSED', 'ECONNRESET',
  'EFBIG', 'EHOSTUNREACH', 'EIO', 'ELOCALCOMMAND', 'EMFILE', 'ENETUNREACH', 'ENFILE', 'ENOENT', 'ENOSPC',
  'ENOTEMPTY', 'EPERM', 'EPIPE', 'ETIMEDOUT',
  'OCS_MIGRATION_DRIFT', 'OCS_MIGRATION_SOURCE_MISSING', 'OCS_QA_DATABASE_REQUIRED',
  'OCS_MIGRATION_ROLE_SOURCE_DRIFT', 'OCS_MIGRATION_ROLE_INCOMPATIBLE', 'OCS_MIGRATION_ROLE_UNATTESTED',
  // PostgreSQL SQLSTATEs observed or expected from these database operations.
  '08000', '08001', '08003', '08004', '08006', '08007', '08P01',
  '22001', '22003', '22023', '22P02', '23502', '23503', '23505', '23514', '23P01',
  '28P01', '3D000', '40001', '40P01', '42501', '42703', '42P01', '42P07', '42883',
  '53300', '57014', '55P03', '57P01', '57P03',
]);

const databaseUnavailableCodes = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT',
  '08000', '08001', '08003', '08004', '08006', '08007',
  '53300', '57P01', '57P02', '57P03',
]);

/** Identify transient database connection/service failures without reading error text. */
export function isDatabaseUnavailableError(error) {
  return Boolean(error && typeof error.code === 'string' && databaseUnavailableCodes.has(error.code));
}

/** Return a bounded machine error code without exposing the error message. */
export function safeOperationalErrorCode(error) {
  const code = error && typeof error.code === 'string' ? error.code : '';
  return safeErrorCodes.has(code) ? code : 'UNSPECIFIED';
}

const safeTaskLabelPattern = /^[A-Za-z][A-Za-z0-9 -]{0,47}$/;

/** Format local maintenance failures without exposing exception messages or stacks. */
export function formatSafeOperationalFailure(label, error) {
  const safeLabel = typeof label === 'string' && safeTaskLabelPattern.test(label) ? label : 'Local operation';
  return `${safeLabel} failed [code=${safeOperationalErrorCode(error)}].\n`;
}

/** Run a local CLI task with a bounded stderr message and nonzero process status on failure. */
export async function runLocalOperationSafely(label, operation, processObject = process) {
  if (typeof operation !== 'function' || !processObject?.stderr || typeof processObject.stderr.write !== 'function') {
    throw new TypeError('Safe local operation requires a callback and writable stderr.');
  }
  try {
    await operation();
    return true;
  } catch (error) {
    processObject.stderr.write(formatSafeOperationalFailure(label, error));
    processObject.exitCode = 1;
    return false;
  }
}
