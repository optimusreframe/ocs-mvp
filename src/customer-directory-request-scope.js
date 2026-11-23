export function customerDirectoryRequestIsCurrent({
  requestId,
  currentRequestId,
  actor,
  currentActor,
  directoryActor,
  agencyContext,
  currentWorkspaceAgencyContext,
  currentAgencyContext,
} = {}) {
  return Number.isSafeInteger(requestId)
    && requestId > 0
    && requestId === currentRequestId
    && typeof actor === 'string'
    && actor.length > 0
    && actor === currentActor
    && actor === directoryActor
    && typeof agencyContext === 'string'
    && agencyContext.length > 0
    && agencyContext === currentWorkspaceAgencyContext
    && agencyContext === currentAgencyContext;
}
