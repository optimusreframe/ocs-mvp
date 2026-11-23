const CALENDAR_DEMO_SORTS = new Set(['starts_asc', 'starts_desc', 'title_asc', 'recently_updated']);

export function filterCalendarDemoEvents(items, { query = '', status = '', sort = 'starts_asc' } = {}) {
  if (!Array.isArray(items)) throw new TypeError('Demo calendar events must be an array');
  if (!CALENDAR_DEMO_SORTS.has(sort)) throw new TypeError('Unsupported demo calendar sort');
  const needle = String(query).trim().toLocaleLowerCase();
  return items
    .filter((item) => (!status || item.status === status)
      && (!needle || `${item.title || ''} ${item.claimRef || ''} ${item.location || ''}`.toLocaleLowerCase().includes(needle)))
    .sort((left, right) => {
      if (sort === 'starts_desc') return String(right.startsAt).localeCompare(String(left.startsAt));
      if (sort === 'title_asc') return String(left.title).localeCompare(String(right.title));
      if (sort === 'recently_updated') return Number(right.updatedAt || 0) - Number(left.updatedAt || 0);
      return String(left.startsAt).localeCompare(String(right.startsAt));
    });
}
