export const staffClaimCustomValuesPending=context=>Boolean(context.staffClaimDetailReadIdentity?.customValuesRefresh||context.staffClaimDetailReadIdentity?.customValues?.controller?.blocked);
export function disposeStaffClaimCustomValues(context){const scope=context.staffClaimDetailReadIdentity;scope?.customValues?.controller?.dispose();if(scope)delete scope.customValues;}
