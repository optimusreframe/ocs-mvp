import {canonicalClaimHolderIds} from './claim-holder-set.js';
import {createClaimJournal} from './claim-journal-storage.js';
import {calendarCivilDate} from './calendar-date-range.js';
import {claimUpdateWriteIdentity} from '../packages/ocs-domain/src/claim-update-write-identity.js';
import {closedAssetObject as closed,clientAssetId as uuid} from './staff-client-asset-sdk.js';
import {createClaimWriteLease} from './claim-write-lease.js';

const roles=['agency_admin','adjuster','assistant','accounting'];
const identityKeys=['claimId','clientId','version'];
const inputKeys=['key',...identityKeys,'digest'];
const markerKeys=['v',...inputKeys,'role','createdAt'];
const failure=()=>Object.assign(Error('The pending Claim update could not be verified.'),{code:'CLAIM_UPDATE_STORAGE_UNAVAILABLE',status:409});
const ref=m=>claimUpdateWriteIdentity(m.claimId,{clientId:m.clientId,version:m.version});
function valid(m,now){
 if(!closed(m,markerKeys)||m.v!==1||!uuid(m.key)||!roles.includes(m.role)||typeof m.digest!=='string'||!/^[a-f0-9]{64}$/.test(m.digest)||!Number.isSafeInteger(m.createdAt)||m.createdAt<=0||m.createdAt>now()+300000)return false;
 try{return Object.entries(ref(m)).every(([k,v])=>m[k]===v)}catch{return false}
}

export function createClaimUpdateJournal(options={}){
 return createClaimJournal(options,{family:'update',valid,ref,inputKeys,markerKeys,failure});
}
export const createClaimUpdateLease=createClaimWriteLease;

export function prepareClaimUpdate(input){
 if(!closed(input,[...identityKeys,'fields']))throw TypeError('A fixed Claim metadata review is required.');
 const identity=ref(input),fields=input.fields;
 if(closed(fields,['policyholderIds']))return Object.freeze({...identity,fields:Object.freeze({policyholderIds:canonicalClaimHolderIds(fields.policyholderIds)})});
 if(closed(fields,['policyId'])&&(fields.policyId===null||uuid(fields.policyId)))return Object.freeze({...identity,fields:Object.freeze({policyId:fields.policyId===null?null:fields.policyId.toLowerCase()})});
 if(!closed(fields,['lossType','lossDate','region'])||!['water','mold','wind','hurricane','fire','other'].includes(fields.lossType)||typeof fields.region!=='string'||!/^[A-Z]{2}$/.test(fields.region))throw TypeError('A fixed Claim metadata review is required.');
 calendarCivilDate(fields.lossDate);
 return Object.freeze({...identity,fields:Object.freeze({lossType:fields.lossType,lossDate:fields.lossDate,region:fields.region})});
}
export async function claimUpdateDigest(command,current=()=>true){
 const c=prepareClaimUpdate(command),check=()=>{if(!current())throw failure()};check();
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.claim-update.v1',...c})));check();
 return[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
