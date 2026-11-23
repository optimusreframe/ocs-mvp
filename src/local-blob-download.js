/** Download an already-created local blob and release its temporary URL safely. */
export function downloadLocalBlob(blob, filename, {
  documentRef = globalThis.document,
  urlApi = globalThis.URL,
  setTimeoutFn = globalThis.setTimeout,
} = {}) {
  if (!blob || typeof blob !== 'object' || typeof blob.size !== 'number') {
    throw new TypeError('Download content must be a Blob');
  }
  if (typeof filename !== 'string' || !filename || /[\\/\u0000-\u001f\u007f]/.test(filename)) {
    throw new TypeError('Download filename must be a plain filename');
  }
  if (!documentRef?.body || typeof urlApi?.createObjectURL !== 'function') {
    throw new Error('Local download is unavailable in this environment');
  }

  const objectUrl = urlApi.createObjectURL(blob);
  let link;
  let clicked = false;
  try {
    link = documentRef.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.hidden = true;
    documentRef.body.append(link);
    link.click();
    clicked = true;
    return true;
  } finally {
    try { link?.remove(); } catch { /* Always release the temporary URL below. */ }
    if (clicked) {
      try {
        setTimeoutFn(() => urlApi.revokeObjectURL(objectUrl), 1000);
      } catch {
        urlApi.revokeObjectURL(objectUrl);
      }
    } else {
      urlApi.revokeObjectURL(objectUrl);
    }
  }
}
