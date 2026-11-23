import {closedAssetObject,clientAssetId} from './staff-client-asset-sdk.js';
const invalid=()=>{throw Object.assign(Error('The document history response could not be verified.'),{code:'STAFF_DOCUMENT_HISTORY_INVALID'});};
const id=value=>clientAssetId(value)?value.toLowerCase():invalid();
const exact=(value,keys)=>{if(!closedAssetObject(value,keys)||Reflect.ownKeys(value).some(k=>!Object.getOwnPropertyDescriptor(value,k).enumerable))invalid();};
const text=(value,max)=>typeof value==='string'&&value.length>0&&value.length<=max?value:invalid();
const cursor=value=>value===null?null:typeof value==='string'&&value.length>0&&value.length<=500&&!/[\u0000-\u001f\u007f]/.test(value)?value:invalid();
const itemKeys=['id','documentRevisionAtObservation','fileName','mediaType','byteSize','documentType','classification','origin','observedAt','isCurrent'];
function observation(raw){
 exact(raw,itemKeys);
 if(!Number.isSafeInteger(raw.documentRevisionAtObservation)||raw.documentRevisionAtObservation<1||!Number.isSafeInteger(raw.byteSize)||raw.byteSize<1||raw.byteSize>52428800||!['internal','customer_shareable','restricted'].includes(raw.classification)||!['write_observation','migration_observation'].includes(raw.origin)||typeof raw.isCurrent!=='boolean')invalid();
 const stamp=text(raw.observedAt,40),match=/^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(stamp);
 if(!match||!Number.isFinite(Date.parse(stamp))||new Date(match[1]+'T00:00:00Z').toISOString().slice(0,10)!==match[1])invalid();
 return Object.freeze({id:id(raw.id),documentRevisionAtObservation:raw.documentRevisionAtObservation,fileName:text(raw.fileName,255),mediaType:text(raw.mediaType,127),byteSize:raw.byteSize,documentType:text(raw.documentType,80),classification:raw.classification,origin:raw.origin,observedAt:stamp,isCurrent:raw.isCurrent});
}
function page(raw,claimId,documentId,limit){
 exact(raw,['claimId','documentId','historyCoverage','items','nextCursor']);
 if(id(raw.claimId)!==claimId||id(raw.documentId)!==documentId||raw.historyCoverage!=='observed_artifacts'||!Array.isArray(raw.items)||raw.items.length>limit||Object.getPrototypeOf(raw.items)!==Array.prototype)invalid();
 // JSON arrays have exactly dense enumerable index values and their length.
 const keys=Reflect.ownKeys(raw.items);if(keys.length!==raw.items.length+1||keys.some(k=>k!=='length'&&(typeof k!=='string'||!/^\d+$/.test(k)||String(Number(k))!==k||Number(k)>=raw.items.length||!Object.hasOwn(Object.getOwnPropertyDescriptor(raw.items,k),'value')||!Object.getOwnPropertyDescriptor(raw.items,k).enumerable)))invalid();
 const items=raw.items.map(observation);if(new Set(items.map(v=>v.id)).size!==items.length||items.filter(v=>v.isCurrent).length>1)invalid();
 return Object.freeze({claimId,documentId,historyCoverage:'observed_artifacts',items:Object.freeze(items),nextCursor:cursor(raw.nextCursor)});
}
export function createStaffDocumentHistorySdk({agencyId,current,fetchImpl=globalThis.fetch}={}){
 agencyId=id(agencyId);if(typeof current!=='function'||typeof fetchImpl!=='function')throw TypeError('A current document history context and transport are required.');
 const check=()=>{let active=false;try{active=current()===true;}catch{}if(!active)throw Object.assign(Error('The document history context changed.'),{status:409,code:'STAFF_DOCUMENT_HISTORY_CONTEXT_CHANGED'});};
 return Object.freeze({async readPage(claimId,documentId,{cursor:after=null,limit=25}={}){
  check();const claim=id(claimId),document=id(documentId),token=cursor(after);if(!Number.isSafeInteger(limit)||limit<1||limit>100)invalid();const query=new URLSearchParams({limit:String(limit)});if(token!==null)query.set('cursor',token);
  const path='/v1/claims/'+encodeURIComponent(claim)+'/documents/'+encodeURIComponent(document)+'/versions?'+query;
  let response;try{response=await fetchImpl(path,{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{accept:'application/json','x-ocs-agency-id':agencyId}});}catch{check();throw Object.assign(Error('The document history request could not be confirmed.'),{code:'STAFF_DOCUMENT_HISTORY_UNCONFIRMED'});}check();
  if(response?.status!==200){if(!Number.isInteger(response?.status)||response.status<400||response.status>599)invalid();throw Object.assign(Error('The document history request could not be confirmed.'),{status:response.status});}
  let raw;try{raw=await response.json();}catch{check();invalid();}check();return page(raw,claim,document,limit);
 },async downloadArtifact(claimId,documentId,raw,{signal=null}={}){
  check();const claim=id(claimId),document=id(documentId),reference=observation(raw);
  if(!['application/pdf','image/jpeg','image/png'].includes(reference.mediaType)||signal!==null&&(!signal||typeof signal!=='object'||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function'))invalid();
  if(signal?.aborted)throw Object.assign(Error('The historical document content request was aborted.'),{code:'STAFF_DOCUMENT_HISTORY_CONTENT_ABORTED'});
  let downloadHistoricalDocumentContent;try{({downloadHistoricalDocumentContent}=await import('./staff-document-history-content.js'));}catch{check();if(signal?.aborted)throw Object.assign(Error('The historical document content request was aborted.'),{code:'STAFF_DOCUMENT_HISTORY_CONTENT_ABORTED'});throw Object.assign(Error('The historical document content module could not be loaded.'),{code:'STAFF_DOCUMENT_HISTORY_CONTENT_UNCONFIRMED'});}check();
  return downloadHistoricalDocumentContent({agencyId,claimId:claim,documentId:document,reference,signal,check,fetchImpl});
 }});
}
