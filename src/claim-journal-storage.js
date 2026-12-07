import {closedAssetObject as closed,clientAssetId as uuid} from './staff-client-asset-sdk.js';

const roles=['agency_admin','adjuster','assistant','accounting'];

// Scoped readers consult the historical agency/member slot without moving it.
// Retirement always uses the exact physical slot from which the marker was read.
export function createClaimJournal({getContext,getStorage=()=>globalThis.sessionStorage,current=()=>true,now=Date.now,claimId=null},
  {family,valid,ref,inputKeys,markerKeys,failure}){
  if([getContext,getStorage,current,now].some(fn=>typeof fn!=='function')||claimId!==null&&!uuid(claimId))throw TypeError('A Claim journal context is required.');
  const selected=claimId?.toLowerCase(),error='CLAIM_'+family.toUpperCase()+'_STORAGE_UNAVAILABLE';
  function scope(){try{
    const auth=getContext(),a=auth?.selectedAgency,storage=getStorage();
    if(!current()||auth?.mode!=='workspace-unavailable'||!uuid(a?.agencyId)||!uuid(a?.membershipId)||!roles.includes(a.role)||!storage||
      !['getItem','setItem','removeItem'].every(k=>typeof storage[k]==='function'))throw failure();
    const identity={agencyId:a.agencyId,membershipId:a.membershipId,role:a.role};
    const active=()=>current()&&getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===a&&
      Object.entries(identity).every(([k,v])=>a[k]===v)&&getStorage()===storage;
    if(!active())throw failure();
    const owner=a.agencyId.toLowerCase()+':'+a.membershipId.toLowerCase(),prefix='ocs.claim-'+family;
    const legacyKey=prefix+'.v1:'+owner,storageKey=selected?prefix+'.v2:'+owner+':'+selected:legacyKey;
    return {error:null,storage,storageKey,legacyKey,leaseKey:'ocs.claim-write.v1:'+owner,current:active,role:a.role};
  }catch{return {error};}}
  function read(){try{
    const s=scope();if(s.error)throw failure();
    let marker=null;const storageKeys=[];
    for(const key of selected?[s.storageKey,s.legacyKey]:[s.storageKey]){
      const raw=s.storage.getItem(key);if(!s.current())throw failure();if(raw===null)continue;
      if(typeof raw!=='string'||raw.length>1536)throw failure();
      const m=JSON.parse(raw);if(!valid(m,now))throw failure();
      if(selected&&m.claimId!==selected){if(key===s.legacyKey)continue;throw failure();}
      if(m.role!==s.role)throw failure();
      if(marker&&!markerKeys.every(k=>marker[k]===m[k]))throw failure();
      marker=Object.freeze(m);storageKeys.push(key);
    }
    return {...s,storageKey:storageKeys[0]??s.storageKey,storageKeys,marker};
  }catch{return {marker:null,error};}}
  function matches(m){const s=read();return !s.error&&Boolean(s.marker)&&valid(m,now)&&markerKeys.every(k=>s.marker[k]===m[k]);}
  function retain(input){
    if(!closed(input,inputKeys))throw failure();const s=read();if(s.error)throw failure();
    const m={v:1,...input,...ref(input),role:s.role,createdAt:now()};
    if(!valid(m,now)||selected&&m.claimId!==selected)throw failure();
    if(s.marker){if(inputKeys.every(k=>s.marker[k]===m[k]))return s.marker;throw failure();}
    try{if(!s.current())throw failure();s.storage.setItem(s.storageKey,JSON.stringify(m));if(!s.current()||!matches(m))throw failure();return Object.freeze(m);}
    catch{throw failure();}
  }
  function retire(m){
    const s=read();if(s.error||!s.marker||!valid(m,now)||!markerKeys.every(k=>s.marker[k]===m[k]))throw failure();
    try{
      for(const key of s.storageKeys){
        if(!s.current())throw failure();s.storage.removeItem(key);
        if(!s.current()||s.storage.getItem(key)!==null||!s.current())throw failure();
      }
    }
    catch{throw failure();}
  }
  return Object.freeze({scope,read,matches,retain,retire,pending:()=>{const s=read();return Boolean(s.error||s.marker);}});
}
