import {clientAssetId as uuid,closedAssetObject as closed} from './staff-client-asset-sdk.js';
import {projectFinanceAnnotation} from './staff-finance-mirror-sdk.js';
const version=(v,min=0)=>Number.isSafeInteger(v)&&v>=min&&v<=2147483647;
const sourceVersion=v=>{if(typeof v!=='string'||v.length<1||v.length>120)return false;try{encodeURIComponent(v);return true;}catch{return false;}};
export function financeAnnotationReference(v){
 if(!closed(v,['key','kind','sourceRowId','sourceVersion','annotationVersion'],['reviewedAnnotationId'])||!uuid(v.key)||!uuid(v.sourceRowId)||!['upsert','delete'].includes(v.kind)||!sourceVersion(v.sourceVersion)||!version(v.annotationVersion,v.kind==='delete'?1:0))throw TypeError('Invalid original financial annotation reference.');
 const reviewed=Object.hasOwn(v,'reviewedAnnotationId');if(reviewed&&!(v.annotationVersion===0?v.reviewedAnnotationId===null:uuid(v.reviewedAnnotationId)))throw TypeError('Invalid exact reviewed annotation identity.');
 return Object.freeze({key:v.key.toLowerCase(),kind:v.kind,sourceRowId:v.sourceRowId.toLowerCase(),sourceVersion:v.sourceVersion,annotationVersion:v.annotationVersion,...(reviewed?{reviewedAnnotationId:v.reviewedAnnotationId===null?null:v.reviewedAnnotationId.toLowerCase()}:{})});
}
export function prepareFinanceAnnotationCommand(v){
 if(!closed(v,['key','kind','sourceRowId','sourceVersion','annotationVersion','reviewedAnnotationId','fields']))throw TypeError('Invalid reviewed financial annotation command.');
 const r=financeAnnotationReference({key:v.key,kind:v.kind,sourceRowId:v.sourceRowId,sourceVersion:v.sourceVersion,annotationVersion:v.annotationVersion,reviewedAnnotationId:v.reviewedAnnotationId}),f=v.fields;
 if(r.kind==='delete'){if(f!==null)throw TypeError('Delete cannot carry financial annotation fields.');return Object.freeze({...r,fields:null});}
 if(!closed(f,['claimId','note','status'])||!(f.claimId===null||uuid(f.claimId))||typeof f.note!=='string'||f.note.length>500||!['pending','associated','review'].includes(f.status)||f.status==='associated'&&f.claimId===null)throw TypeError('Invalid reviewed local financial annotation fields.');
 return Object.freeze({...r,fields:Object.freeze({claimId:f.claimId===null?null:f.claimId.toLowerCase(),note:f.note,status:f.status})});
}
export function projectFinanceAnnotationIntent(v,input){
 const r=financeAnnotationReference(input);
 if(!closed(v,['kind','sourceRowId','sourceVersion','annotationVersion','state','annotationId'],['reviewedAnnotationId'])||!['kind','sourceRowId','sourceVersion','annotationVersion'].every(k=>v[k]===r[k])||!['unknown','legacy','committed','cancelled'].includes(v.state)||!(v.state==='committed'&&v.kind==='upsert'?uuid(v.annotationId):v.annotationId===null))throw Error('Invalid original financial annotation outcome.');
 if(Object.hasOwn(r,'reviewedAnnotationId')&&(!Object.hasOwn(v,'reviewedAnnotationId')||v.reviewedAnnotationId!==r.reviewedAnnotationId))throw Error('Unconfirmed reviewed financial annotation identity.');
 if(v.state==='committed'&&v.kind==='upsert'&&r.reviewedAnnotationId&&v.annotationId!==r.reviewedAnnotationId)throw Error('The original annotation outcome has another reviewed identity.');
 return Object.freeze({...v});
}
export function createStaffFinanceAnnotationSdk({read,write,timeoutMs=15000}={}){
 if(typeof read!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw TypeError('A bounded Staff financial annotation transport is required.');
 async function request(run,signal){
  if(signal!==undefined&&(!signal||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function'))throw TypeError('Invalid financial cancellation signal.');
  const abort=new AbortController(),cancel=()=>abort.abort(),failure=()=>Object.assign(Error('Financial command request cancelled or timed out.'),{name:'AbortError'});
  let rejectAbort;const interrupted=new Promise((_,reject)=>{rejectAbort=reject;});const onAbort=()=>rejectAbort(failure());abort.signal.addEventListener('abort',onAbort,{once:true});
  if(signal?.aborted)cancel();else signal?.addEventListener('abort',cancel,{once:true});const timer=setTimeout(cancel,timeoutMs);
  try{return await Promise.race([Promise.resolve().then(()=>{if(abort.signal.aborted)throw failure();return run(abort.signal);}).then(value=>{if(abort.signal.aborted)throw failure();return value;}),interrupted]);}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);abort.signal.removeEventListener('abort',onAbort);abort.abort();}
 }
 const route=r=>'/v1/finance/source-rows/'+r.sourceRowId;
 return Object.freeze({
  async send(input,{signal}={}){
   const c=prepareFinanceAnnotationCommand(input);if(typeof write!=='function')throw TypeError('Financial annotation writer unavailable.');
   return request(async active=>{
    const v=await write(route(c)+'/annotation',{method:c.kind==='upsert'?'PUT':'DELETE',headers:{'idempotency-key':c.key,'if-match':'"'+c.annotationVersion+'"','if-ocs-finance-annotation-id':c.reviewedAnnotationId??'*',...(c.kind==='delete'?{'if-ocs-finance-source-version':encodeURIComponent(c.sourceVersion)}:{})},...(c.kind==='upsert'?{body:{sourceVersion:c.sourceVersion,...c.fields}}:{}),entity:'finance-annotation'},active);
    if(c.kind==='delete'){if(!closed(v,['deleted','sourceRowId','sourceVersion'])||v.deleted!==true||v.sourceRowId!==c.sourceRowId||v.sourceVersion!==c.sourceVersion)throw Error('Invalid original financial delete acknowledgement.');return Object.freeze({...v});}
    const value=projectFinanceAnnotation(v);if(!value||value.sourceVersion!==c.sourceVersion||!version(value.version,1)||value.version<c.annotationVersion||c.reviewedAnnotationId!==null&&value.id!==c.reviewedAnnotationId)throw Error('Invalid current financial annotation response.');return value;
   },signal);
  },
  async intent(input,mode='read',{signal}={}){
   const r=financeAnnotationReference(input);if(!['read','fence'].includes(mode)||mode==='fence'&&typeof write!=='function')throw TypeError('Invalid financial command recovery.');const fields={sourceVersion:r.sourceVersion,annotationVersion:r.annotationVersion},headers={'idempotency-key':r.key,...(Object.hasOwn(r,'reviewedAnnotationId')?{'if-ocs-finance-annotation-id':r.reviewedAnnotationId??'*'}:{})},path=route(r)+'/annotation-write-intents/'+r.kind;
   return request(async active=>projectFinanceAnnotationIntent(mode==='read'?await read(path+'?'+new URLSearchParams(fields),headers,active):await write(path+'/cancel',{method:'POST',headers,body:fields,entity:'finance-annotation'},active),r),signal);
  },
  async claimOptions(input={}){
   if(!closed(input,[],['q','limit','signal']))throw TypeError('Invalid financial claim query.');const{q='',limit=25,signal}=input;if(typeof q!=='string'||q.length>100||!Number.isInteger(limit)||limit<1||limit>100)throw TypeError('Invalid financial claim query.');
   return request(async active=>{const v=await read('/v1/finance/claim-options?'+new URLSearchParams({q:q.trim(),limit:String(limit)}),{},active);if(!closed(v,['items','synthetic','externalServices'])||v.synthetic!==true||v.externalServices!==false||!Array.isArray(v.items)||v.items.length>limit)throw Error('Invalid minimized financial claim options.');const items=v.items.map(x=>{if(!closed(x,['id','claimNumber','clientLabel'])||!uuid(x.id)||typeof x.claimNumber!=='string'||!x.claimNumber||x.claimNumber.length>80||typeof x.clientLabel!=='string'||!x.clientLabel||x.clientLabel.length>200)throw Error('Invalid financial claim option.');return Object.freeze({...x});});if(new Set(items.map(x=>x.id)).size!==items.length)throw Error('Repeated financial claim option.');return Object.freeze({items:Object.freeze(items),synthetic:true,externalServices:false});},signal);
  }
 });
}
