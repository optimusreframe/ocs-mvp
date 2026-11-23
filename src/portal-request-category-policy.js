const CATEGORIES = Object.freeze(['general', 'appointment', 'documents', 'other']);

export function resolvePortalRequestCategoryState(preferences, selectedCategory) {
  const visibility = preferences && typeof preferences === 'object' && !Array.isArray(preferences)
    ? preferences
    : {};
  const enabledCategories = CATEGORIES.filter((category) => {
    if (visibility.requests === false) return false;
    if (category === 'appointment') return visibility.appointments !== false;
    if (category === 'documents') return visibility.documents !== false;
    if (category === 'general' || category === 'other') return visibility.support !== false;
    return false;
  });
  const selected = enabledCategories.includes(selectedCategory)
    ? selectedCategory
    : enabledCategories[0] || '';
  return {
    enabledCategories,
    selectedCategory: selected,
    hasEnabledCategory: enabledCategories.length > 0,
  };
}
