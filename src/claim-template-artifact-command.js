const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const closed=(v,keys)=>Boolean(v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v))&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(v,k),'value')));
const version=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647;
const refKeys=['claimId','draftId','templateVersion','claimVersion','key'];
export function claimTemplateArtifactReference(input){
 if(!closed(input,refKeys)||!['claimId','draftId','key'].every(k=>typeof input[k]==='string'&&uuid.test(input[k]))||!version(input.templateVersion)||!(input.claimVersion===null||version(input.claimVersion)))throw TypeError('Invalid Claim template artifact reference.');
 return Object.freeze(Object.fromEntries(refKeys.map(k=>[k,input[k]])));
}
export function prepareClaimTemplateArtifactCommand(input){const ref=claimTemplateArtifactReference(input);if(ref.claimVersion===null)throw TypeError('A reviewed Claim version is required.');return ref}
export function projectClaimTemplateArtifactIntent(body,input,{cancel=false}={}){
 const ref=claimTemplateArtifactReference(input),keys=['claimId','draftId','templateVersion','claimVersion','state','documentId'];
 if(!closed(body,keys)||keys.slice(0,4).some(k=>body[k]!==ref[k])||!['unknown','legacy','committed','committed_unavailable','cancelled'].includes(body.state)||(cancel&&!['committed','committed_unavailable','cancelled'].includes(body.state))||(body.state==='committed'?typeof body.documentId!=='string'||!uuid.test(body.documentId):body.documentId!==null))throw Error('Invalid Claim template artifact intent response.');
 return Object.freeze(Object.fromEntries(keys.map(k=>[k,body[k]])));
}
export const claimTemplateArtifactLifecycle=(status,scanStatus)=>status==='quarantined'&&['pending','rejected'].includes(scanStatus)||status==='available_internal'&&scanStatus==='clean'||status==='archived'&&['pending','clean','rejected'].includes(scanStatus);
export function projectReviewedClaimTemplateArtifact(body,input){
 const ref=prepareClaimTemplateArtifactCommand(input),keys=['id','claimId','documentType','fileName','mediaType','byteSize','classification','scanStatus','status','visibility','version','visibilityRevision','createdAt','updatedAt','templateSource'],source=body?.templateSource;
 if(!closed(body,keys)||!uuid.test(body.id??'')||body.claimId!==ref.claimId||body.documentType!=='generated_template'||body.mediaType!=='application/pdf'||typeof body.fileName!=='string'||!body.fileName.length||body.fileName.length>255||!Number.isSafeInteger(body.byteSize)||body.byteSize<8||body.byteSize>52428800||body.classification!=='internal'||body.visibility!=='internal'||!claimTemplateArtifactLifecycle(body.status,body.scanStatus)||!version(body.version)||!version(body.visibilityRevision)||!['createdAt','updatedAt'].every(k=>typeof body[k]==='string'&&body[k].length<=40&&Number.isFinite(Date.parse(body[k])))||!closed(source,['draftId','version','name','claimVersion'])||source.draftId!==ref.draftId||source.version!==ref.templateVersion||source.claimVersion!==ref.claimVersion||typeof source.name!=='string'||!source.name.length||source.name.length>120)throw Error('Invalid reviewed Claim template artifact response.');
 return Object.freeze({...Object.fromEntries(keys.map(k=>[k,body[k]])),templateSource:Object.freeze({...source})});
}
