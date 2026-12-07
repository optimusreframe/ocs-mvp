import {createStaffImportCenterSdk} from './staff-import-center-sdk.js';
import {createStaffImportCenterController} from './staff-import-center-controller.js';
export const agencyId='11111111-1111-4111-8111-111111111111',membershipId='21111111-1111-4111-8111-111111111111',batchId='31111111-1111-4111-8111-111111111111',claimId='41111111-1111-4111-8111-111111111111',reviewerId='51111111-1111-4111-8111-111111111111';
export const capabilities=()=>['agency.access.manage','clients.read','claims.read'];
export const summary=(patch={})=>({id:batchId,source:'ClaimWizard',sourceMode:'csv_upload',status:'applied',version:3,itemCount:1,createdBy:membershipId,decidedBy:reviewerId,createdAt:'2026-11-20T12:00:00.000000Z',updatedAt:'2026-11-20T12:02:00.000000Z',decidedAt:'2026-11-20T12:02:00.000000Z',...patch});
export const record=(patch={})=>({batchId,source:'ClaimWizard',sourceRecordId:'CW-SYNTHETIC-1',sourceVersion:'v1',claimId,claimNumber:'OCS-SYNTHETIC-1',claimStatus:'review',clientName:'PRIVATE <b>synthetic client</b>',importedAt:'2026-11-20T12:02:00.000000Z',approvedAt:'2026-11-20T12:02:00.000Z',reversed:false,...patch});
export const eligibility=(patch={})=>({batchId,version:3,status:'applied',itemCount:1,canReverse:true,cancelledApprovalCount:0,items:[{sourceRecordId:'CW-SYNTHETIC-1',clientCreated:true,propertyCreated:true,createdMortgage:false,createdPolicyholderCount:1,cancelledApprovalCount:0,eligible:true,blockers:[]}],blockers:[],...patch});
export const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
export function fixture(){
 let auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'agency_admin'}},active=true,caps=capabilities(),batchPage={items:[summary()],nextCursor:null},recordPage={items:[record()],nextCursor:null};const calls=[],hooks={};
 const read=async(path,signal)=>{calls.push(['read',path,signal]);if(hooks.read)return hooks.read(path,signal);return path.includes('reversal-preview')?eligibility():path.includes('batch-summaries')?batchPage:recordPage;};
 const sdk=createStaffImportCenterSdk({read,restartGeneration:(...args)=>hooks.restartGeneration(...args),timeoutMs:100}),client={importCenter:()=>sdk,async readCapabilitiesSnapshot(){calls.push(['caps']);return hooks.caps?hooks.caps():{role:auth.selectedAgency.role,capabilities:[...caps]};}},options={client,getContext:()=>auth,isActive:()=>active};
 return{client,sdk,calls,hooks,read,options,create:extra=>createStaffImportCenterController({...options,...extra}),setCaps:value=>caps=value,setAuth:value=>auth=value,setActive:value=>active=value,setBatches:value=>batchPage=value,setRecords:value=>recordPage=value,get auth(){return auth;}};
}
