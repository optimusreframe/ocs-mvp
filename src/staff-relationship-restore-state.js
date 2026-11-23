export function relationshipRestorePending(context) {return Boolean(context.staffRelationshipRestoreBusy || context.staffRelationshipRestoreConfirmation);}
export function visibleRelationshipRestoreIntent(context) {
  const pending = context.staffRelationshipRestoreConfirmation;
  return pending?.scope?.current() && context.staffCapabilitiesVerified && context.staffCanReadActivity ? pending : null;
}
export function visibleRelationshipRestoreResult(context) {
  const proof = context.staffRelationshipRestoreResult;
  return proof?.scope.current() && context.staffCapabilitiesVerified && context.staffCanReadActivity ? proof.result : null;
}
