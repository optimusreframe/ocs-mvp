import {dashboardPriorityViewScope} from './dashboard-priority-views.js';
const MAP_FIELDS = Object.freeze(['moduleFilters', 'moduleSorts', 'moduleGroups']);
const EMAIL_FOLDERS = Object.freeze(['Inbox', 'Starred', 'Sent', 'Drafts', 'Needs matching', 'Unrelated emails', 'Archived']);

function safeEmailFolder(value) {
  return EMAIL_FOLDERS.includes(value) ? value : 'Inbox';
}

function safeMap(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value).filter(([key]) => key && key.length <= 128 && !/[\u0000-\u001f\u007f]/.test(key));
  return Object.fromEntries(entries.filter(([, item]) => {
    if (field === 'moduleFilters') return typeof item === 'string' && item.length <= 512;
    if (field === 'moduleSorts') return ['asc', 'desc', 'oldest'].includes(item);
    return Number.isInteger(item) && item >= 0 && item <= 100;
  }));
}

function capture(state) {
  return {
    moduleFilters: safeMap(state.moduleFilters, 'moduleFilters'),
    moduleSorts: safeMap(state.moduleSorts, 'moduleSorts'),
    moduleGroups: safeMap(state.moduleGroups, 'moduleGroups'),
    activeDataTable: typeof state.activeDataTable === 'string' && state.activeDataTable.length <= 128 ? state.activeDataTable : '',
    claimSort: ['asc', 'desc'].includes(state.claimSort) ? state.claimSort : '',
    phoneFilters: safePhoneFilters(state.phoneFilters),
    calendarOffset: Number.isInteger(state.calendarOffset) && Math.abs(state.calendarOffset) <= 120 ? state.calendarOffset : 0,
    signatureStatusFilter: ['all', 'needs_action', 'waiting', 'completed', 'closed'].includes(state.signatureStatusFilter) ? state.signatureStatusFilter : 'all',
    signatureProviderFilter: ['all', 'OCS', 'DocuSign'].includes(state.signatureProviderFilter) ? state.signatureProviderFilter : 'all',
    uiLanguage: ['en', 'es'].includes(state.uiLanguage) ? state.uiLanguage : '',
    activeEmail: typeof state.activeEmail === 'string' && state.activeEmail.length <= 256 ? state.activeEmail : '',
    emailFolder: safeEmailFolder(state.emailFolder),
    selectedMailbox: typeof state.selectedMailbox === 'string' && /^[A-Za-z0-9._%+-]+@example\.invalid$/.test(state.selectedMailbox) ? state.selectedMailbox : 'claims@example.invalid',
  };
}

function safePhoneFilters(value) {
  const filters = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    activity: ['all', 'inbound', 'outbound', 'calls', 'sms'].includes(filters.activity) ? filters.activity : 'all',
    owner: ['all', 'Jordan Rivera', 'Morgan Lee', 'unassigned'].includes(filters.owner) ? filters.owner : 'all',
    date: ['all', 'today', 'yesterday'].includes(filters.date) ? filters.date : 'all',
    query: typeof filters.query === 'string' ? filters.query.slice(0, 200) : '',
  };
}

export function synchronizeWorkspacePreferenceScope(state, nextScope, priorScope = '', { adoptLegacy = false, defaultLanguage = 'en' } = {}) {
  if (!state || !nextScope || typeof nextScope !== 'string' || nextScope.length > 512) {
    if (state) Object.assign(state, { moduleFilters: {}, moduleSorts: {}, moduleGroups: {}, activeDataTable: '', claimSort: '', phoneFilters: safePhoneFilters(), calendarOffset: 0, signatureStatusFilter: 'all', signatureProviderFilter: 'all', uiLanguage: '', activeEmail: '', emailFolder: 'Inbox', selectedMailbox: 'claims@example.invalid' });
    return '';
  }
  if (!state.workspacePreferencesByScope || typeof state.workspacePreferencesByScope !== 'object' || Array.isArray(state.workspacePreferencesByScope)) state.workspacePreferencesByScope = {};
  if (priorScope && priorScope !== nextScope) state.workspacePreferencesByScope[priorScope] = capture(state);
  else if (priorScope === nextScope) state.workspacePreferencesByScope[nextScope] = capture(state);
  let bucket = state.workspacePreferencesByScope[nextScope];
  if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) {
    bucket = adoptLegacy && !priorScope ? capture(state) : capture({});
    state.workspacePreferencesByScope[nextScope] = bucket;
  }
  const safe = {
    moduleFilters: safeMap(bucket.moduleFilters, 'moduleFilters'),
    moduleSorts: safeMap(bucket.moduleSorts, 'moduleSorts'),
    moduleGroups: safeMap(bucket.moduleGroups, 'moduleGroups'),
    activeDataTable: typeof bucket.activeDataTable === 'string' && bucket.activeDataTable.length <= 128 ? bucket.activeDataTable : '',
    claimSort: ['asc', 'desc'].includes(bucket.claimSort) ? bucket.claimSort : '',
    phoneFilters: safePhoneFilters(bucket.phoneFilters),
    calendarOffset: Number.isInteger(bucket.calendarOffset) && Math.abs(bucket.calendarOffset) <= 120 ? bucket.calendarOffset : 0,
    signatureStatusFilter: ['all', 'needs_action', 'waiting', 'completed', 'closed'].includes(bucket.signatureStatusFilter) ? bucket.signatureStatusFilter : 'all',
    signatureProviderFilter: ['all', 'OCS', 'DocuSign'].includes(bucket.signatureProviderFilter) ? bucket.signatureProviderFilter : 'all',
    uiLanguage: ['en', 'es'].includes(bucket.uiLanguage) ? bucket.uiLanguage : (['en', 'es'].includes(defaultLanguage) ? defaultLanguage : 'en'),
    activeEmail: typeof bucket.activeEmail === 'string' && bucket.activeEmail.length <= 256 ? bucket.activeEmail : '',
    emailFolder: safeEmailFolder(bucket.emailFolder),
    selectedMailbox: typeof bucket.selectedMailbox === 'string' && /^[A-Za-z0-9._%+-]+@example\.invalid$/.test(bucket.selectedMailbox) ? bucket.selectedMailbox : 'claims@example.invalid',
  };
  Object.assign(state, safe);
  return nextScope;
}

// Preference identity is independent from the development demo actor used for API fixtures.
export function workspacePreferenceScopeForSession(auth,{actor,role,agencyId}={}){
  if(auth?.mode==='workspace-unavailable'){
    const selected=auth.selectedAgency;
    return dashboardPriorityViewScope({actor:selected?.membershipId?`staff:${selected.membershipId}`:'',role:selected?.role,agencyId:selected?.agencyId});
  }
  return auth?.mode==='demo'?dashboardPriorityViewScope({actor,role,agencyId}):'';
}
