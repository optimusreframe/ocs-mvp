// Older regressions explicitly confirm the new review and model legacy outcomes.
// Current durable behavior uses separate C/H fixtures with real outcome methods.
import{confirmStaffTaskCommand}from'./staff-task-command-recovery.js';
export const legacyTaskCommandClient=(context,client)=>({...client,capabilities:async()=>[...(context.staffTasksRead?['tasks.read']:[]),...(context.staffTasksWrite?['tasks.write']:[])],readTaskWriteIntent:async(taskId,input)=>({taskId,...input,state:'legacy',recordId:null})});
export async function reviewTaskCommandForTests(context,action,autoConfirm=true){await action();if(autoConfirm)await confirmStaffTaskCommand(context)}
