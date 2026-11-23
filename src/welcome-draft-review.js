export function welcomeDraftApprovalFilter(claimReference) {
  const query = String(claimReference ?? '').trim();
  if (!query || query.length > 100) return null;
  return { q: query, status: '' };
}

/** Resolve only the known local Client Portal destination for a Welcome preview. */
export function welcomeDraftPortalTarget(preview) {
  if (preview?.ctaLabel !== 'VER CLAIMS' || preview?.ctaPath !== '/#portal') return null;
  return 'portal';
}
