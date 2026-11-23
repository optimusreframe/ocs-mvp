import {closedAssetObject} from './staff-client-asset-sdk.js';
import {createTaskWriteJournal} from './task-write-journal.js';
import {readAutomationProposalAttempts,saveAutomationProposalAttempts} from './automation-proposal-attempt.js';
import {automationProposalReference} from './staff-automation-proposal-sdk.js';
const key='ocs.automation-proposal-attempts.v1',fields=['actor','owner','context','ruleId','ruleVersion','idempotencyKey','requestFingerprint'];
const failure=()=>Object.assign(Error('Automation proposal references could not be verified.'),{code:'AUTOMATION_PROPOSAL_STORAGE'});
export function createStaffAutomationProposalJournal(options){
 const base=createTaskWriteJournal(options),initial=base.scope(),auth=options.getContext(),a=auth?.selectedAgency,identity={agencyId:a?.agencyId,membershipId:a?.membershipId,role:a?.role},owner='ocs.staff.automation-proposals.v1:'+JSON.stringify(identity),actor='membership:'+identity.membershipId;
 const reference=value=>{if(!closedAssetObject(value,fields,['busy','error','result'])||!Reflect.ownKeys(value).every(k=>Object.getOwnPropertyDescriptor(value,k).enumerable))throw failure();return automationProposalReference(Object.fromEntries(fields.map(k=>[k,value[k]])));};
 function scope(){try{const s=base.scope();if(s.error||initial.error||s.storage!==initial.storage||options.getContext()!==auth||auth.selectedAgency!==a||Object.entries(identity).some(([k,v])=>a[k]!==v))throw failure();return{...s,storageKey:key,actor,owner};}catch{return{error:'AUTOMATION_PROPOSAL_STORAGE'};}}
 function read(){try{const s=scope();if(s.error)throw failure();const entries=Object.fromEntries(Object.entries(readAutomationProposalAttempts(s.storage,owner,actor,owner)).map(([fp,v])=>[fp,reference(v)]));if(!s.current())throw failure();return{...s,entries,raw:s.storage.getItem(key)};}catch{return{error:'AUTOMATION_PROPOSAL_STORAGE',entries:{}};}}
 const matches=ref=>{try{const r=reference(ref),s=read(),v=s.entries[r.requestFingerprint];return!s.error&&Boolean(v)&&fields.every(k=>v[k]===r[k]);}catch{return false;}};
 function write(s,entries){if(s.error||!s.current()||s.storage.getItem(key)!==s.raw)throw failure();saveAutomationProposalAttempts(s.storage,entries,{actor,owner});if(!s.current())throw failure();const after=read();if(after.error||JSON.stringify(after.entries)!==JSON.stringify(entries))throw failure();}
 return Object.freeze({scope,read,matches,retain(input){const ref=reference(input),s=read();if(s.error||ref.owner!==owner||ref.context!==owner||ref.actor!==actor)throw failure();if(s.entries[ref.requestFingerprint]){if(!matches(ref))throw failure();return s.entries[ref.requestFingerprint];}write(s,{...s.entries,[ref.requestFingerprint]:ref});if(!matches(ref))throw failure();return ref;},forget(ref){const s=read();if(s.error||!matches(ref))throw failure();const next={...s.entries};delete next[ref.requestFingerprint];write(s,next);}});
}
