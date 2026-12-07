export function hasStaffWorkflowManagement(snapshot,role){
  return Boolean(snapshot&&snapshot.role===role&&Array.isArray(snapshot.capabilities)
    &&snapshot.capabilities.includes('workflows.manage'));
}
