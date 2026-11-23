import {assertLocalApiPath} from './local-api-path.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const maxBytes=256*1024,png=[137,80,78,71,13,10,26,10];
/** Optional public agency image. Never sends credentials or owns an authentication transition. */
export function createPortalPublicLogo({agencyId,origin=globalThis.location?.origin,fetchImpl=globalThis.fetch,onChange=()=>{},createObjectURL=blob=>URL.createObjectURL(blob),revokeObjectURL=url=>URL.revokeObjectURL(url),timeoutMs=5000}={}){
 let authority;try{authority=new URL(origin);}catch{throw TypeError('Canonical HTTPS origin required.');}
 if(authority.protocol!=='https:'||authority.origin!==origin||!uuid.test(agencyId)||typeof fetchImpl!=='function'||typeof onChange!=='function'||typeof createObjectURL!=='function'||typeof revokeObjectURL!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)throw TypeError('Pinned public logo context required.');
 const url=new URL(assertLocalApiPath('/v1/auth/portal/branding/logo',origin),origin).href;
 let generation=0,controller=null,ownedUrl=null,disposed=false,state=Object.freeze({status:'idle',logo:null});
 const update=(status,logo=null)=>{state=Object.freeze({status,logo});try{onChange(state);}catch{}};
 const revoke=url=>{if(url)try{revokeObjectURL(url);}catch{}};
 function retire(status='idle'){const old=ownedUrl;ownedUrl=null;update(status);revoke(old);}
 function clear(){generation++;controller?.abort();controller=null;retire();}
 async function body(response,signal){
  const reader=response.body?.getReader?.();if(!reader||!['read','cancel','releaseLock'].every(k=>typeof reader[k]==='function'))throw Error('Logo stream unavailable.');
  const buffer=new Uint8Array(maxBytes);let offset=0,cancelled=false;
  const cancel=()=>{if(cancelled)return;cancelled=true;try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}};
  function read(){return new Promise((resolve,reject)=>{
   let settled=false;
   const finish=(error,value)=>{if(settled)return;settled=true;signal.removeEventListener('abort',abort);error?reject(error):resolve(value);};
   const abort=()=>{cancel();finish(Error('Logo read retired.'));};signal.addEventListener('abort',abort,{once:true});if(signal.aborted){abort();return;}
   Promise.resolve().then(()=>reader.read()).then(value=>finish(null,value),error=>finish(error));
  });}
  try{
   for(;;){const part=await read();if(signal.aborted||!part||typeof part.done!=='boolean')throw Error('Logo stream retired.');if(part.done)break;if(!(part.value instanceof Uint8Array)||part.value.byteLength===0||part.value.byteLength>maxBytes-offset)throw Error('Logo stream invalid.');buffer.set(part.value,offset);offset+=part.value.byteLength;}
   const declared=response.headers.get('content-length');if(offset<8||declared!==null&&declared!==String(offset)||!png.every((v,i)=>buffer[i]===v))throw Error('Logo bytes invalid.');
   return new Blob([buffer.subarray(0,offset)],{type:'image/png'});
  }finally{cancel();try{reader.releaseLock();}catch{}buffer.fill(0);}
 }
 return Object.freeze({get snapshot(){return state;},clear,dispose(){if(disposed)return;disposed=true;clear();},async read(version){
  if(disposed)return;const current=++generation;controller?.abort();const own=controller=new AbortController();retire('loading');
  if(disposed||current!==generation)return;
  if(!Number.isSafeInteger(version)||version<1||version>2147483647){retire('error');if(controller===own)controller=null;return;}
  let timer,response=null,reading=false,onAbort;const cancelResponse=value=>{try{Promise.resolve(value?.body?.cancel?.()).catch(()=>{});}catch{}};const active=()=>!disposed&&current===generation&&!own.signal.aborted;
  try{
   const aborted=new Promise((_,reject)=>{onAbort=()=>reject(Error('Logo request retired.'));own.signal.addEventListener('abort',onAbort,{once:true});});
   timer=setTimeout(()=>own.abort(),timeoutMs);
   response=await Promise.race([Promise.resolve().then(()=>{if(!active())throw Error('Logo request retired.');return fetchImpl(url,{method:'GET',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{accept:'image/png','if-match':`"${version}"`},signal:own.signal});}).then(value=>{if(!active()){cancelResponse(value);throw Error('Logo request retired.');}return value;}),aborted]);
   if(!active())return;
   if(response.redirected||(response.url&&response.url!==url))throw Error('Logo response redirected.');
   if(response.status===404){retire('empty');return;}
   if(response.status!==200||response.redirected||(response.url&&response.url!==url)||response.headers?.get('content-type')!=='image/png'||response.headers.get('etag')!==`"${version}"`||response.headers.get('x-ocs-agency-id')!==agencyId||response.headers.get('x-content-type-options')!=='nosniff')throw Error('Logo response unavailable.');
   const declared=response.headers.get('content-length');if(declared!==null&&(!/^[1-9][0-9]*$/.test(declared)||Number(declared)>maxBytes))throw Error('Logo response too large.');
   reading=true;const blob=await Promise.race([body(response,own.signal),aborted]);if(!active())return;
   const created=createObjectURL(blob);if(typeof created!=='string'||!created.startsWith('blob:'))throw Error('Invalid logo URL.');
   if(!active()){revoke(created);return;}
   ownedUrl=created;update('ready',Object.freeze({version,url:created}));
  }catch{if(!disposed&&current===generation)retire('error');}
  finally{clearTimeout(timer);if(onAbort)own.signal.removeEventListener('abort',onAbort);if(response&&!reading)cancelResponse(response);if(controller===own)controller=null;}
 }});
}
