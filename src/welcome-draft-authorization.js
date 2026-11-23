/** Show the Customer 360 shortcut only while its claim is in the verified scope. */
export function canReviewWelcomeDraft({ claimReference, actor, agencyContext, directory, workspace, canReadApprovals, displayReference }) {
  const reference = String(claimReference ?? '').trim();
  const clientId = String(workspace?.clientId ?? '').trim();
  if (!reference || !clientId || !actor || !agencyContext || !canReadApprovals || typeof displayReference !== 'function') return false;
  if (directory?.busy || directory?.error || directory?.actor !== actor) return false;
  if (workspace?.actor !== actor || workspace?.agencyContext !== agencyContext || workspace?.busy || workspace?.editing) return false;
  if (!(directory?.items || []).some(client => client?.id === clientId)) return false;
  const claims = workspace?.data?.claims?.body?.items;
  if (!Array.isArray(claims)) return false;
  return claims.some(claim => claim?.clientId === clientId && displayReference(claim) === reference);
}
