import { resolvePortalRequestCategoryState } from './portal-request-category-policy.js';
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const text = (v, max, min = 0) => typeof v === 'string' && v.length >= min && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v);
const instant = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v));
const requireValid = valid => { if (!valid) throw new Error('Invalid Portal claim response.'); };
export function validatePortalWelcome(value) {
  requireValid(exact(value, ['welcome', 'externalServices']) && value.externalServices === false);
  if (value.welcome === null) return value;
  const w = value.welcome;
  requireValid(exact(w, ['subject', 'content', 'language', 'languageFallback', 'ctaLabel', 'ctaPath', 'availableAt', 'deliveryState', 'externalServices'])
    && text(w.subject, 200, 1) && text(w.content, 4000, 1) && ['es', 'en'].includes(w.language) && typeof w.languageFallback === 'boolean'
    && w.ctaLabel === 'VER CLAIMS' && w.ctaPath === '/#portal' && instant(w.availableAt) && w.deliveryState === 'available_in_portal' && w.externalServices === false);
  return value;
}
export function validatePortalRequest(value, claimId, visibility) {
  requireValid(exact(value, ['id', 'claimId', 'policyholderId', 'category', 'title', 'body', 'status', 'response', 'version', 'createdAt', 'updatedAt'])
    && uuid(value.id) && value.claimId === claimId && uuid(value.claimId) && uuid(value.policyholderId)
    && resolvePortalRequestCategoryState(visibility).enabledCategories.includes(value.category)
    && text(value.title, 160, 1) && text(value.body, 3000, 1) && text(value.response, 2000)
    && ['new', 'in_review', 'answered', 'closed'].includes(value.status) && Number.isSafeInteger(value.version) && value.version >= 1
    && instant(value.createdAt) && instant(value.updatedAt));
  const { policyholderId, ...publicItem } = value;
  return publicItem;
}
export function validatePortalClaimCollection(value, kind, claimId, visibility) {
  const appointments = kind === 'appointments';
  requireValid(exact(value, ['items', 'nextCursor', ...(appointments ? ['externalServices'] : [])]) && (!appointments || value.externalServices === false)
    && Array.isArray(value.items) && value.items.length <= (appointments ? 50 : 100) && (value.nextCursor === null || text(value.nextCursor, 500, 1)));
  const seen = new Set();
  const items = value.items.map(item => {
    requireValid(uuid(item.id) && !seen.has(item.id)); seen.add(item.id);
    if (!appointments) return validatePortalRequest(item, claimId, visibility);
    requireValid(exact(item, ['id', 'claimId', 'title', 'eventType', 'startsAt', 'endsAt', 'location', 'status', 'version', 'createdAt', 'updatedAt'])
      && item.claimId === claimId && text(item.title, 200, 1) && item.eventType === 'appointment' && text(item.location, 300)
      && ['scheduled', 'completed', 'cancelled'].includes(item.status) && Number.isSafeInteger(item.version) && item.version >= 1
      && [item.startsAt, item.endsAt, item.createdAt, item.updatedAt].every(instant) && Date.parse(item.endsAt) > Date.parse(item.startsAt));
    return item;
  });
  return { ...value, items };
}
export function validatePortalRequestInput(value, visibility) {
  requireValid(exact(value, ['category', 'title', 'body']) && resolvePortalRequestCategoryState(visibility).enabledCategories.includes(value.category)
    && text(value.title, 160, 1) && value.title.trim().length > 0 && text(value.body, 3000, 1) && value.body.trim().length > 0);
  return Object.freeze({ category: value.category, title: value.title.trim(), body: value.body.trim() });
}
