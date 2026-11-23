export function policySourceDocumentAction(item, canWrite) {
  if (!canWrite || !item || item.documentType !== 'policy_source') return '';
  if (!Number.isSafeInteger(item.version) || item.version < 1 || !Number.isSafeInteger(item.visibilityRevision) || item.visibilityRevision < 1) return '';
  if (item.scanStatus === 'not_uploaded' && (!item.status || ['metadata_only', 'archived'].includes(item.status))) {
    if (item.status === 'metadata_only') return 'archive';
    if (item.status === 'archived') return 'restore';
  }
  if (item.scanStatus === 'clean' && Number.isSafeInteger(item.byteSize) && item.byteSize > 0 && ['available_internal', 'archived'].includes(item.status)) {
    return item.status === 'available_internal' ? 'archive' : 'restore';
  }
  return '';
}
