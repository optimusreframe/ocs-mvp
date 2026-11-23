import {closedAssetObject,clientAssetId} from './staff-client-asset-sdk.js';
const sha=/^[a-f0-9]{64}$/;
const positive=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647;
const revision=v=>Number.isSafeInteger(v)&&v>=0;
const bad=()=>{throw Object.assign(Error('The agency logo reference or response could not be verified.'),{code:'STAFF_AGENCY_LOGO_INVALID'});};
export const logoRecord=(v,keys)=>closedAssetObject(v,keys)&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.getOwnPropertyDescriptor(v,k).enumerable);
const exact=(v,keys)=>{if(!logoRecord(v,keys))bad();};
const id=v=>clientAssetId(v)?v.toLowerCase():bad();
const hash=v=>typeof v==='string'&&sha.test(v)?v:bad();
const version=v=>positive(v)?v:bad();
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=262144?v:bad();
const scopeKeys=['agencyId','actorId','membershipId'];
export function logoScope(raw){exact(raw,scopeKeys);return Object.freeze(Object.fromEntries(scopeKeys.map(k=>[k,id(raw[k])])));}
function scoped(raw,scope,keys){exact(raw,[...scopeKeys,...keys]);const actual=logoScope(Object.fromEntries(scopeKeys.map(k=>[k,raw[k]])));if(scopeKeys.some(k=>actual[k]!==scope[k]))bad();return actual;}
export function logoCreationReference(raw,scope){const actual=scoped(raw,scope,['key','settingsVersion','sourceSha256','sourceByteSize']);return Object.freeze({...actual,key:id(raw.key),settingsVersion:version(raw.settingsVersion),sourceSha256:hash(raw.sourceSha256),sourceByteSize:size(raw.sourceByteSize)});}
export function logoCommandFields(raw){exact(raw,['kind','key','settingsVersion','assetId','assetVersion','sha256']);if(!['publish','retire'].includes(raw.kind))bad();return Object.freeze({kind:raw.kind,key:id(raw.key),settingsVersion:version(raw.settingsVersion),assetId:id(raw.assetId),assetVersion:version(raw.assetVersion),sha256:hash(raw.sha256)});}
export function logoCommandReference(raw,scope,kind=null){const actual=scoped(raw,scope,['kind','key','settingsVersion','assetId','assetVersion','sha256']);const fields=logoCommandFields(Object.fromEntries(['kind','key','settingsVersion','assetId','assetVersion','sha256'].map(k=>[k,raw[k]])));if(kind!==null&&fields.kind!==kind)bad();return Object.freeze({...actual,...fields});}
export function logoAssetReference(raw){exact(raw,['assetId','assetVersion','sha256']);return Object.freeze({assetId:id(raw.assetId),assetVersion:version(raw.assetVersion),sha256:hash(raw.sha256)});}
export function projectAgencyLogoAsset(raw,reference){
 exact(raw,['id','version','settingsVersion','sha256','byteSize','width','height','mediaType','profile','status','scanStatus','createdAt']);
 if(raw.settingsVersion!==reference.settingsVersion||!Number.isSafeInteger(raw.width)||raw.width<1||raw.width>1024||!Number.isSafeInteger(raw.height)||raw.height<1||raw.height>1024||raw.mediaType!=='image/png'||raw.profile!=='ocs-agency-logo-static-png-v1'||raw.status!=='quarantined'||raw.scanStatus!=='pending'||typeof raw.createdAt!=='string'||raw.createdAt.length!==24||!Number.isFinite(Date.parse(raw.createdAt))||new Date(raw.createdAt).toISOString()!==raw.createdAt)bad();
 return Object.freeze({id:id(raw.id),version:version(raw.version),settingsVersion:version(raw.settingsVersion),sha256:hash(raw.sha256),byteSize:size(raw.byteSize),width:raw.width,height:raw.height,mediaType:raw.mediaType,profile:raw.profile,status:raw.status,scanStatus:raw.scanStatus,createdAt:raw.createdAt});
}
export function projectAgencyLogoCreation(raw,reference,cancel=false){exact(raw,['state','asset']);if(!['unknown','committed','committed_unavailable','cancelled'].includes(raw.state)||cancel&&raw.state==='unknown'||raw.state!=='committed'&&raw.asset!==null)bad();return Object.freeze({state:raw.state,asset:raw.state==='committed'?projectAgencyLogoAsset(raw.asset,reference):null});}
export function projectAgencyLogoLifecycle(raw,reference){
 exact(raw,['reference','metadataOnly','publicationAllowed','reviewEligible','scan']);const ref=logoAssetReference(raw.reference);if(Object.keys(ref).some(k=>ref[k]!==reference[k])||raw.metadataOnly!==true||raw.publicationAllowed!==false||typeof raw.reviewEligible!=='boolean')bad();const scan=raw.scan;exact(scan,['state','attempts','retryAfterSeconds','leaseExpired']);
 if(!['queued','leased','clean','rejected','failed','inconsistent'].includes(scan.state)||!Number.isSafeInteger(scan.attempts)||scan.attempts<0||scan.attempts>5||typeof scan.leaseExpired!=='boolean'||scan.leaseExpired&&scan.state!=='leased'||raw.reviewEligible&&scan.state!=='clean'||scan.retryAfterSeconds!==null&&(scan.state!=='queued'||!Number.isSafeInteger(scan.retryAfterSeconds)||scan.retryAfterSeconds<0||scan.retryAfterSeconds>3600))bad();
 return Object.freeze({reference:ref,metadataOnly:true,publicationAllowed:false,reviewEligible:raw.reviewEligible,scan:Object.freeze({...scan})});
}
export function projectAgencyLogoCurrent(raw){
 exact(raw,['settingsVersion','revision','state','asset','metadataOnly','availabilityVerified']);if(!revision(raw.revision)||!['none','published','retired'].includes(raw.state)||raw.metadataOnly!==true||raw.availabilityVerified!==false||raw.state==='none'&&raw.revision!==0||raw.state!=='none'&&raw.revision<1||raw.state!=='published'&&raw.asset!==null)bad();let asset=null;if(raw.state==='published'){exact(raw.asset,['id','version','sha256']);asset=Object.freeze({id:id(raw.asset.id),version:version(raw.asset.version),sha256:hash(raw.asset.sha256)});}
 return Object.freeze({settingsVersion:version(raw.settingsVersion),revision:raw.revision,state:raw.state,asset,metadataOnly:true,availabilityVerified:false});
}
export function projectAgencyLogoCommand(raw,reference,mode){
 exact(raw,['reference','outcome','current']);const visibleKeys=['kind','settingsVersion','assetId','assetVersion','sha256'];exact(raw.reference,visibleKeys);const visible=Object.freeze({kind:raw.reference.kind,settingsVersion:version(raw.reference.settingsVersion),assetId:id(raw.reference.assetId),assetVersion:version(raw.reference.assetVersion),sha256:hash(raw.reference.sha256)});if(visibleKeys.some(k=>visible[k]!==reference[k]))bad();
 const o=raw.outcome;exact(o,['state','effectApplied','resultRevision','resultSettingsVersion']);if(!['unknown','committed','cancelled'].includes(o.state)||['publish','retire'].includes(mode)&&o.state!=='committed'||mode==='cancel'&&o.state==='unknown')bad();
 if(o.state==='committed'){if(typeof o.effectApplied!=='boolean'||!revision(o.resultRevision)||o.effectApplied&&o.resultRevision<1||!positive(o.resultSettingsVersion)||o.resultSettingsVersion!==reference.settingsVersion+(o.effectApplied?1:0))bad();}else if(o.effectApplied!==(o.state==='unknown'?null:false)||o.resultRevision!==null||o.resultSettingsVersion!==null)bad();
 const current=projectAgencyLogoCurrent(raw.current);if(o.state==='committed'&&(current.settingsVersion<o.resultSettingsVersion||current.revision<o.resultRevision))bad();return Object.freeze({reference:visible,outcome:Object.freeze({...o}),current});
}
