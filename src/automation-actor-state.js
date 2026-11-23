const ACTOR_SCOPED_KEYS = Object.freeze({
  actor: '',
  items: [],
  cursor: null,
  error: '',
  loaded: false,
  editing: null,
  preview: null,
  taskSourcePicker: null,
  proposalAttempts: {},
  proposalAttemptContext: '',
  proposalAttemptError: '',
  previewRuns: [],
  previewRunsActor: '',
  previewRunCursor: null,
  previewRunsError: '',
  scheduledActions: [],
  scheduledCursor: null,
  scheduledActor: '',
  scheduledError: '',
  scheduledErrorAppend: false,
  scheduledBusy: '',
  scheduledCancelRetries: {},
  scheduledCancelErrors: {},
  scheduledHistoryById: {},
  scheduledHistoryLoadedById: {},
  scheduledHistoryCursorById: {},
  scheduledHistoryErrorById: {},
  scheduledHistoryActor: '',
  scheduledHistoryActionId: '',
  scheduledHistoryBusy: '',
  scheduledMetrics: null,
  scheduledMetricsActor: '',
  scheduledMetricsError: '',
  versionsByRule: {},
  versionLoading: '',
  loading: false,
  previewRunsLoading: false,
  scheduledLoading: false,
  scheduledLoadingStatus: '',
  scheduledMetricsLoading: false,
});

function clearAutomationApiSnapshot(workspace) {
  for (const [key, emptyValue] of Object.entries(ACTOR_SCOPED_KEYS)) {
    workspace[key] = Array.isArray(emptyValue) ? [] : typeof emptyValue === 'object' && emptyValue !== null ? {} : emptyValue;
  }
  workspace.previewRunsRequest = (Number(workspace.previewRunsRequest) || 0) + 1;
  workspace.scheduledRequest = (Number(workspace.scheduledRequest) || 0) + 1;
  workspace.metricsRequest = (Number(workspace.metricsRequest) || 0) + 1;
  workspace.historyRequest = (Number(workspace.historyRequest) || 0) + 1;
  workspace.versionsRequest = (Number(workspace.versionsRequest) || 0) + 1;
}

/** Drop API-backed automation snapshots before a new actor can render them. */
export function clearAutomationActorState(workspace, activeActor) {
  if (!workspace || !workspace.actor || workspace.actor === activeActor) return false;
  clearAutomationApiSnapshot(workspace);
  workspace.scopeReloadPending = Boolean(activeActor);
  return true;
}

/** Drop API-backed automation snapshots and fence requests after an agency/capability switch. */
export function clearAutomationContextState(workspace, context) {
  if (!workspace || typeof context !== 'string' || !context || !workspace.context || workspace.context === context) return false;
  clearAutomationApiSnapshot(workspace);
  workspace.context = context;
  workspace.scopeReloadPending = true;
  return true;
}

/** A current server denial clears volatile views without discarding durable receipt journals. */
export function denyAutomationWorkspaceAccess(workspace, owner, status) {
  if (!workspace || !owner || ![401, 403].includes(status)) return false;
  clearAutomationApiSnapshot(workspace);
  workspace.accessEpoch = (Number(workspace.accessEpoch) || 0) + 1;
  workspace.accessDeniedOwner = owner;
  workspace.accessDeniedStatus = status;
  workspace.accessChecking = false;
  workspace.scopeReloadPending = false;
  workspace.browserDemo = false;
  workspace.browserItems = [];
  workspace.browserVersions = [];
  workspace.browserRuns = [];
  workspace.browserProposals = [];
  workspace.browserDraft = null;
  workspace.browserReviewDraft = null;
  workspace.browserReviewEditing = '';
  workspace.browserQuery = '';
  workspace.browserDetailId = '';
  workspace.starterCatalogOpen = false;
  return true;
}
