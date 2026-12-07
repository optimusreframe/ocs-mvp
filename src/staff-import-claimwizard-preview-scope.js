// Check work from any page in the current snapshot. A later checkpoint in the
// same generation does not invalidate an earlier page's own reviewed version.
export function claimWizardProposalPreviewable(row,source) {
  return source?.source==='ClaimWizard' && source.status==='ready' && row?.source==='ClaimWizard'
    && row.status==='pending_review' && row.conversion===null && row.snapshotGeneration===source.snapshotGeneration;
}
