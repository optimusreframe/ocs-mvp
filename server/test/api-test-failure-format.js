const DEFAULT_MAX_CHARS = 12000;
const DEFAULT_MAX_LINES = 100;

const redactConnectionPasswords = output => output.replace(/((?:postgres(?:ql)?|https?):\/\/[^:\s/@]+:)[^@\s/]+@/gi, '$1[REDACTED]@');

export function formatApiTestFailure(output, { maxChars = DEFAULT_MAX_CHARS, maxLines = DEFAULT_MAX_LINES } = {}) {
  if (typeof output !== 'string' || !Number.isSafeInteger(maxChars) || maxChars < 1 || !Number.isSafeInteger(maxLines) || maxLines < 1) return '';
  const lines = output.split(/\r?\n/);
  const excerpt = lines.slice(-maxLines).join('\n');
  const redacted = redactConnectionPasswords(excerpt);
  if (redacted.length <= maxChars) return redacted;
  const marker = '[earlier output omitted]\n';
  return `${marker.slice(0, maxChars)}${redacted.slice(-Math.max(0, maxChars - marker.length))}`;
}

// Success is compact by default; explicit verbose evidence keeps the complete
// child transcript, with the same URI-password redaction as failure excerpts.
export function formatApiTestSuccess(output, { verbose = false } = {}) {
  if (typeof output !== 'string' || typeof verbose !== 'boolean') return '';
  if (verbose) return redactConnectionPasswords(output);
  const summary = output.split(/\r?\n/).filter(line => /^ℹ (?:tests|pass|fail|skipped) /.test(line)
    || /^AC14_(?:TIMING|PORTAL_TIMING)_DIAGNOSTIC /.test(line)
    || /^API test evidence: /.test(line));
  return `${redactConnectionPasswords(summary.join('\n'))}\n`;
}
