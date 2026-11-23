const DEFAULT_FILTERS = Object.freeze({ period: '90', adjuster: 'all', type: 'all', state: 'all' });
const ALLOWED = Object.freeze({
  period: new Set(['90', '30', 'ytd']),
  adjuster: new Set(['all', 'Jordan Rivera', 'Alex Parker', 'Morgan Lee']),
  type: new Set(['all', 'Water', 'Wind', 'Fire']),
  state: new Set(['all', 'FL', 'GA']),
});

export function normalizeSavedReportFilters(value = {}) {
  return Object.freeze(Object.fromEntries(Object.entries(DEFAULT_FILTERS).map(([key, fallback]) => [
    key,
    ALLOWED[key].has(value?.[key]) ? value[key] : fallback,
  ])));
}

export function summarizeSavedReportFilters(value = {}) {
  const filters = normalizeSavedReportFilters(value);
  const period = filters.period === 'ytd' ? 'Year to date' : `Last ${filters.period} days`;
  const adjuster = filters.adjuster === 'all' ? 'All adjusters' : filters.adjuster;
  const type = filters.type === 'all' ? 'All claim types' : filters.type;
  const state = filters.state === 'all' ? 'Florida + Georgia' : filters.state === 'FL' ? 'Florida' : 'Georgia';
  return `${period} · ${adjuster} · ${type} · ${state}`;
}

function legacyFilterValues(summary) {
  const [periodLabel, adjusterLabel, typeLabel, stateLabel] = String(summary ?? '').split(' · ');
  const period = periodLabel === 'Year to date' ? 'ytd' : periodLabel === 'Last 30 days' ? '30' : periodLabel === 'Last 90 days' ? '90' : '90';
  const adjuster = adjusterLabel === 'All adjusters' ? 'all' : adjusterLabel;
  const type = typeLabel === 'All claim types' ? 'all' : typeLabel;
  const state = stateLabel === 'Florida' ? 'FL' : stateLabel === 'Georgia' ? 'GA' : 'all';
  return { period, adjuster, type, state };
}

export function savedReportFilters(record) {
  if (record?.filterValues && typeof record.filterValues === 'object' && !Array.isArray(record.filterValues)) {
    return normalizeSavedReportFilters(record.filterValues);
  }
  return normalizeSavedReportFilters(legacyFilterValues(record?.filters));
}

export function savedReportFormValues(record) {
  const filters = savedReportFilters(record);
  return {
    period: filters.period === 'ytd' ? 'Year to date' : `Last ${filters.period} days`,
    adjuster: filters.adjuster === 'all' ? 'All adjusters' : filters.adjuster,
    claimType: filters.type === 'all' ? 'All claim types' : filters.type,
    state: filters.state === 'all' ? 'Florida + Georgia' : filters.state === 'FL' ? 'Florida' : 'Georgia',
  };
}

export function savedReportFiltersFromForm(values = {}) {
  const period = values.period === 'Year to date' ? 'ytd' : values.period === 'Last 30 days' ? '30' : '90';
  const adjuster = values.adjuster === 'All adjusters' ? 'all' : values.adjuster;
  const type = values.claimType === 'All claim types' ? 'all' : values.claimType;
  const state = values.state === 'Florida' ? 'FL' : values.state === 'Georgia' ? 'GA' : 'all';
  return normalizeSavedReportFilters({ period, adjuster, type, state });
}
