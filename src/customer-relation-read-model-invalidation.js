import { invalidateClaimRelationshipProjections } from './claim-detail-relation-invalidation.js';

export function invalidateCustomerRelationReadModels({
  context,
  workspace,
  tabs,
  tabRequestVersions,
  invalidateIntakeProgress,
}) {
  if (typeof context?.isWorkspaceCurrent !== 'function' || !context.isWorkspaceCurrent()) return false;

  invalidateIntakeProgress?.();
  invalidateClaimRelationshipProjections(workspace.claimDetail);
  for (const [tab] of tabs) {
    const key = `${context.actor}:${context.clientId}:${tab}`;
    tabRequestVersions.set(key, (tabRequestVersions.get(key) || 0) + 1);
  }
  workspace.data = {};
  return true;
}
