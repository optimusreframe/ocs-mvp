import {logoRecord} from './agency-logo-contract.js';
import {clientAssetId} from './staff-client-asset-sdk.js';
import {assertLocalApiPath} from './local-api-path.js';
const maxBytes=262144,maxJson=65536,png=[137,80,78,71,13,10,26,10];
const typedProto=Object.getPrototypeOf(Uint8Array.prototype),typedName=Object.getOwnPropertyDescriptor(typedProto,Symbol.toStringTag).get,typedLength=Object.getOwnPropertyDescriptor(typedProto,'byteLength').get,typedBuffer=Object.getOwnPropertyDescriptor(typedProto,'buffer').get,arrayLength=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength').get;
const sharedLength=typeof SharedArrayBuffer==='undefined'?null:Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype,'byteLength').get;
const isShared=buffer=>{if(!sharedLength)return false;try{sharedLength.call(buffer);return true;}catch{return false;}};
export function copyAgencyLogoInput(input,error){let copy;try{let view;if(typedName.call(input)==='Uint8Array')view=input;else{arrayLength.call(input);view=new Uint8Array(input);}const length=typedLength.call(view);if(isShared(typedBuffer.call(view))||length<8||length>maxBytes)throw error('INPUT_INVALID');copy=new Uint8Array(length);copy.set(view);if(!png.every((v,i)=>copy[i]===v))throw error('INPUT_INVALID');return copy;}catch(e){copy?.fill(0);throw error('INPUT_INVALID');}}

export function createAgencyLogoTransport({agencyId,current,writable=()=>false,fetchImpl=globalThis.fetch,timeoutMs=5000,onRetired=()=>{}}={}){
 if(!clientAssetId(agencyId)||typeof current!=='function'||typeof writable!=='function'||typeof fetchImpl!=='function'||typeof onRetired!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000)throw TypeError('A current logo transport is required.');
 const scope={agencyId:agencyId.toLowerCase()};let disposed=false;const controllers=new Set(),errors=new WeakSet();
 const origin=globalThis.location?.origin??null;
 if(origin!==null){let base;try{base=new URL(origin);}catch{throw TypeError('A canonical local origin is required.');}if(!['http:','https:'].includes(base.protocol)||base.origin!==origin)throw TypeError('A canonical local origin is required.');}
 function error(code,status=null,confirmationRequired=false){const e=Object.assign(Error('The agency logo operation could not be confirmed.'),{code:'STAFF_AGENCY_LOGO_'+code,confirmationRequired});if(status!==null)e.status=status;errors.add(e);return e;}
 const allowed=fn=>{try{return fn()===true;}catch{return false;}};
 function stop(){if(disposed)return;disposed=true;try{onRetired();}catch{}for(const controller of controllers)controller.abort();}
 function active(){return !disposed&&allowed(current)&&!disposed&&(origin===null||globalThis.location?.origin===origin);}
 function check(write=false,sent=false){if(!active()){stop();throw error('CONTEXT_CHANGED',409,write&&sent);}if(write){const canWrite=allowed(writable);if(!active()){stop();throw error('CONTEXT_CHANGED',409,sent);}if(!canWrite)throw error('WRITE_UNAVAILABLE',409,sent);}}
 const cancelBody=response=>{try{Promise.resolve(response?.body?.cancel?.()).catch(()=>{});}catch{}};
 async function jsonBody(response,signal){
  const reader=response.body?.getReader?.();if(!reader||!['read','cancel','releaseLock'].every(k=>typeof reader[k]==='function'))throw error('RESPONSE_INVALID');
  const bytes=new Uint8Array(maxJson);let length=0,cancelled=false;
  const cancel=()=>{if(cancelled)return;cancelled=true;try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}};
  function next(){return new Promise((resolve,reject)=>{let settled=false;const finish=(failure,value)=>{if(settled)return;settled=true;signal.removeEventListener('abort',abort);failure?reject(failure):resolve(value);};const abort=()=>{cancel();finish(error('UNCONFIRMED'));};signal.addEventListener('abort',abort,{once:true});if(signal.aborted){abort();return;}Promise.resolve().then(()=>reader.read()).then(v=>finish(null,v),e=>finish(e));});}
  try{for(;;){const part=await next();if(signal.aborted||!logoRecord(part,['done','value'])||typeof part.done!=='boolean')throw error('UNCONFIRMED');if(part.done){if(part.value!==undefined)throw error('RESPONSE_INVALID');break;}if(typedName.call(part.value)!=='Uint8Array')throw error('RESPONSE_INVALID');const n=typedLength.call(part.value);if(isShared(typedBuffer.call(part.value))||n===0||n>maxJson-length)throw error('RESPONSE_INVALID');bytes.set(part.value,length);length+=n;}
   const declared=response.headers.get('content-length');if(length===0||declared!==null&&declared!==String(length))throw error('RESPONSE_INVALID');return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,length)));
  }finally{cancel();try{reader.releaseLock();}catch{}bytes.fill(0);}
 }
 async function request(path,{write=false,method='POST',body,ref=null,binary=false,expected=200,signal=null}={}){
  check(write);if(signal!==null&&(typeof signal!=='object'||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function'))throw error('INPUT_INVALID');if(origin!==null)assertLocalApiPath(path,origin);
  const own=new AbortController();controllers.add(own);const abort=()=>own.abort();let timer,response=null,sent=false,onAbort;
  try{
   signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)own.abort();
   const stopped=new Promise((_,reject)=>{onAbort=()=>reject(error('UNCONFIRMED',null,write&&sent));own.signal.addEventListener('abort',onAbort,{once:true});if(own.signal.aborted)onAbort();});
   timer=setTimeout(abort,timeoutMs);
   const headers={accept:'application/json','x-ocs-agency-id':scope.agencyId};if(ref){headers['if-match']=`"${ref.settingsVersion}"`;headers['idempotency-key']=ref.key;}if(body!==undefined)headers['content-type']=binary?'application/octet-stream':'application/json';
   const payload=body===undefined?undefined:binary?body:JSON.stringify(body);if(!binary&&payload!==undefined&&new TextEncoder().encode(payload).byteLength>maxJson)throw error('INPUT_INVALID');
   const options={method,credentials:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers,signal:own.signal,...(payload===undefined?{}:{body:payload})};
   const fetching=Promise.resolve().then(()=>{check(write);if(own.signal.aborted)throw error('UNCONFIRMED');sent=true;return fetchImpl(path,options);}).then(value=>{try{check(write,true);if(own.signal.aborted)throw error('UNCONFIRMED',null,write);}catch(e){cancelBody(value);throw e;}return value;});
   response=await Promise.race([fetching,stopped]);check(write,true);if(own.signal.aborted)throw error('UNCONFIRMED',null,write);
   if(response?.redirected||response?.url&&(origin===null||response.url!==new URL(path,origin).href))throw error('RESPONSE_INVALID',null,write);
   if(response?.status!==expected){if(!Number.isInteger(response?.status)||response.status<400||response.status>599)throw error('RESPONSE_INVALID',null,write);const rejection=error('HTTP_REJECTED',response.status,write);if(response.status===401||response.status===403)stop();throw rejection;}
   const h=response.headers;if(!/^application\/json(?:\s*;|$)/i.test(h?.get?.('content-type')??'')||h.get('x-content-type-options')!=='nosniff'||!/(?:^|,)\s*private\s*(?:,|$)/i.test(h.get('cache-control')??'')||!/(?:^|,)\s*no-store\s*(?:,|$)/i.test(h.get('cache-control')??''))throw error('RESPONSE_INVALID',null,write);
   const declared=h.get('content-length');if(declared!==null&&(!/^[1-9][0-9]*$/.test(declared)||Number(declared)>maxJson))throw error('RESPONSE_INVALID',null,write);
   const raw=await jsonBody(response,own.signal);check(write,true);return raw;
  }catch(e){if(errors.has(e)&&e.code==='STAFF_AGENCY_LOGO_HTTP_REJECTED'&&[401,403].includes(e.status))throw e;check(write,sent);if(errors.has(e)){if(write&&sent)e.confirmationRequired=true;throw e;}throw error('UNCONFIRMED',null,write&&sent);}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);if(onAbort)own.signal.removeEventListener('abort',onAbort);controllers.delete(own);if(response)cancelBody(response);}
 }
 check();return Object.freeze({request,check,error,isError:e=>errors.has(e),dispose:stop});
}
