import {createClaimJournal} from './claim-journal-storage.js';
import {claimCommandWriteIdentity} from '../packages/ocs-domain/src/claim-command-write-identity.js';
import {closedAssetObject as closed,clientAssetId as uuid} from './staff-client-asset-sdk.js';
import {createClaimWriteLease} from './claim-write-lease.js';

const roles=['agency_admin','adjuster','assistant','accounting'];
const identityKeys=['kind','claimId','clientId','version','reopen'];
const inputKeys=['key',...identityKeys,'digest'];
const markerKeys=['v',...inputKeys,'role','createdAt'];
const failure=()=>Object.assign(Error('The pending Claim command could not be verified.'),{code:'CLAIM_COMMAND_STORAGE_UNAVAILABLE',status:409});
const ref=m=>claimCommandWriteIdentity(m.kind,m.claimId,{clientId:m.clientId,version:m.version,reopen:m.reopen});
function valid(m,now){
 if(!closed(m,markerKeys)||m.v!==1||!uuid(m.key)||!roles.includes(m.role)||typeof m.digest!=='string'||!/^[a-f0-9]{64}$/.test(m.digest)||!Number.isSafeInteger(m.createdAt)||m.createdAt<=0||m.createdAt>now()+300000)return false;
 try{return Object.entries(ref(m)).every(([k,v])=>m[k]===v)}catch{return false}
}

export function createClaimCommandJournal(options={}){
 return createClaimJournal(options,{family:'command',valid,ref,inputKeys,markerKeys,failure});
}
export const createClaimCommandLease=createClaimWriteLease;

export function prepareClaimCommand(input){
 if(!closed(input,[...identityKeys,'fields']))throw TypeError('A fixed Claim review is required.');
 const identity=ref(input),fields=input.fields;
 if(identity.kind==='assign'){
  if(!closed(fields,['assigneeMembershipId'])||!uuid(fields.assigneeMembershipId))throw TypeError('A Claim assignee is required.');
  return Object.freeze({...identity,fields:Object.freeze({assigneeMembershipId:fields.assigneeMembershipId.toLowerCase()})});
 }
 if(!closed(fields,['transitionKey'],['reason'])||typeof fields.transitionKey!=='string'||!fields.transitionKey.trim()||fields.transitionKey.length>80||identity.reopen!==Object.hasOwn(fields,'reason')||identity.reopen&&(typeof fields.reason!=='string'||!fields.reason.trim()||fields.reason.length>500))throw TypeError('A fixed Claim transition and reopening reason are required.');
 return Object.freeze({...identity,fields:Object.freeze({transitionKey:fields.transitionKey,...(identity.reopen?{reason:fields.reason}:{})})});
}
export async function claimCommandDigest(command,current=()=>true){
 const c=prepareClaimCommand(command),check=()=>{if(!current())throw failure()};check();
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.claim-command.v1',...c})));check();
 return[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
