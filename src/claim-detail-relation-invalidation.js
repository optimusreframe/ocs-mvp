const RELATIONSHIP_TABS = Object.freeze(['propertyPolicy', 'mortgages']);

export function invalidateClaimRelationshipProjections(detail) {
  if (!detail || typeof detail !== 'object') return { changed: false, tabs: [] };

  detail.data ||= {};
  detail.pageErrors ||= {};
  detail.requestVersions ||= {};

  for (const tab of RELATIONSHIP_TABS) {
    detail.requestVersions[tab] = (detail.requestVersions[tab] || 0) + 1;
    delete detail.data[tab];
    delete detail.pageErrors[tab];
  }

  if (RELATIONSHIP_TABS.includes(detail.busy)) detail.busy = '';
  detail.publicationPolicyholders = undefined;
  detail.publicationPolicyholdersError = '';

  return { changed: true, tabs: [...RELATIONSHIP_TABS] };
}
