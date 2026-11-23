export function hasSelectedDocumentFile(file) {
  return Boolean(file && typeof file.name === 'string' && file.name.trim() && Number.isFinite(file.size) && file.size > 0);
}

export function documentUploadTypeMismatch(file, mediaType) {
  return hasSelectedDocumentFile(file) && Boolean(file.type) && file.type !== String(mediaType);
}
