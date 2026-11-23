export async function policyUploadContentFingerprint(source, subtle = globalThis.crypto?.subtle) {
  if (!ArrayBuffer.isView(source) && !(source instanceof ArrayBuffer)) throw new TypeError('Policy upload bytes must be an ArrayBuffer or view.');
  if (!subtle || typeof subtle.digest !== 'function') throw new Error('Secure hashing is unavailable for the policy upload.');
  const bytes = source instanceof ArrayBuffer
    ? source
    : source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
  const digest = await subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
