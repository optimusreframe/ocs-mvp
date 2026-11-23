import vm from'node:vm';import{readFileSync}from'node:fs';import{sectionReadFixture}from'./staff-section-read-test-fixture.js';import{loadStaffActivityWithContext,refreshStaffActivityWithContext}from'./staff-activity-reader.js';import{loadStaffRelationshipHistoryWithContext}from'./staff-relationship-history-reader.js';
const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
export function installHistoryRetirementHost(c){
 const code=source.match(/function redactStaffActivityAfterDeniedRead\(message\)[^\n]*/)[0];
 for(const key of code.match(/\bstaff[A-Z]\w*/g)??[])if(!(key in c))c[key]=null;
 vm.runInContext(code,vm.isContext(c)?c:vm.createContext(c));
 c.loadStaffActivity=cursor=>loadStaffActivityWithContext(c,cursor);c.refreshStaffActivity=()=>refreshStaffActivityWithContext(c);c.loadStaffRelationshipHistory=cursor=>loadStaffRelationshipHistoryWithContext(c,cursor);
}
export function populateHistory(c,{activity,history}){Object.assign(c,{staffCanReadActivity:true,staffActivityGeneration:1,staffActivityPage:activity,staffActivityLoading:false,staffActivityError:'',staffActivityRetryCursor:null,staffRelationshipHistoryGeneration:1,staffRelationshipHistoryPage:history,staffRelationshipHistoryLoading:false,staffRelationshipHistoryError:'',staffRelationshipHistoryRetryCursor:null,staffRelationshipHistoryMessage:'',staffRelationshipRestoreConfirmation:null,staffRelationshipRestoreBusy:false,staffRelationshipRestoreResult:null,staffRelationshipRestoreReadBlocked:false,staffRelationshipRestoreToken:null})}
export async function historyRetirementFixture(options){
 const f=await sectionReadFixture(options),c=f.ctx,claimId=f.core.claimId,allCaps=[...f.allCaps,'activity.read'];f.setCaps(allCaps);await f.coreObserve();installHistoryRetirementHost(c);
 const activity={claimId,items:[{id:'a1111111-1111-4111-8111-111111111111',eventType:'claim_note.created',objectType:'claim_note',objectId:f.sourceId,result:'success',occurredAt:'2026-11-14T12:00:00Z'}],nextCursor:'private-activity-cursor'},history={claimId,items:[{id:'b1111111-1111-4111-8111-111111111111',relationType:'claim_policyholder',sourceKey:'c1111111-1111-4111-8111-111111111111',previousPolicyId:null,nextPolicyId:null,changeKind:'linked',changedAt:'2026-11-14T12:00:00Z'}],nextCursor:'private-history-cursor'};
 populateHistory(c,{activity,history});const reads=[];f.api.readActivity=async(...args)=>{reads.push('activity');return f.hooks.activity?f.hooks.activity(...args):activity};f.api.readRelationshipHistory=async(...args)=>{reads.push('history');return f.hooks.history?f.hooks.history(...args):history};f.metadata.length=0;
 return{...f,c,allCaps,activity,history,historyReads:reads};
}
