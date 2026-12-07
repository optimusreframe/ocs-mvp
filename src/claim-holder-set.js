import {clientAssetId} from './staff-client-asset-sdk.js';

export function canonicalClaimHolderIds(ids,allowEmpty=false){
  if(!Array.isArray(ids)||ids.length<(allowEmpty?0:1)||ids.length>10)throw TypeError('Invalid claim policyholder set.');
  const normalized=[];
  for(let i=0;i<ids.length;i++){
    const item=Object.getOwnPropertyDescriptor(ids,i);
    if(!item||!clientAssetId(item.value))throw TypeError('Invalid claim policyholder ID.');
    normalized.push(item.value.toLowerCase());
  }
  if(new Set(normalized).size!==normalized.length)throw TypeError('Duplicate claim policyholder.');
  return Object.freeze(normalized.sort());
}
