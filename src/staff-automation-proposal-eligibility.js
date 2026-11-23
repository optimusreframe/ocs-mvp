import {captureStaffAutomationProposal} from './staff-automation-proposal-sdk.js';
export function staffAutomationProposalEligibility(agencyId,input,capabilities=[]){
 if(!input)return 'source';const {rule,source,proposal}=input;
 if(proposal?.action?.delayMinutes)return 'delay';
 if(rule?.trigger?.startsWith('task.')&&(rule.trigger!=='task.created'||source?.version!==1))return 'creation';
 if(rule?.trigger?.startsWith('task.')&&!source?.claimId&&proposal?.action?.type!=='create_task_draft')return 'parent';
 const required=['automations.manage','approvals.read','approvals.write',rule?.trigger?.startsWith('task.')?'tasks.read':'claims.read'];
 if(rule?.trigger?.startsWith('task.'))required.push('tasks.write',...(source?.claimId?['claims.read']:source?.clientId?['clients.read']:[]));
 if(!Array.isArray(capabilities)||!required.every(k=>capabilities.includes(k)))return 'permission';
 try{captureStaffAutomationProposal(agencyId,input);return '';}catch{return 'source';}
}
