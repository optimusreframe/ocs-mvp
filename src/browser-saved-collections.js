const COLLECTIONS = new Set(['savedViews', 'savedReports', 'savedDataViews']);

export function browserSavedCollection(state, scope, collection, { legacy = false } = {}) {
  if (!state || typeof scope !== 'string' || !scope || scope.length > 512 || !COLLECTIONS.has(collection)) return [];
  if (!state.savedCollectionsByScope || typeof state.savedCollectionsByScope !== 'object' || Array.isArray(state.savedCollectionsByScope)) state.savedCollectionsByScope = {};
  let bucket = state.savedCollectionsByScope[scope];
  if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) bucket = state.savedCollectionsByScope[scope] = {};
  if (!Array.isArray(bucket[collection])) {
    const prior = legacy && Array.isArray(state[collection]) ? state[collection] : [];
    bucket[collection] = prior.filter((item) => item && typeof item === 'object' && !Array.isArray(item))
      .map((item) => ({ ...item, ...(item.filterValues && typeof item.filterValues === 'object' ? { filterValues: { ...item.filterValues } } : {}) }));
  }
  return bucket[collection];
}
