import { assertLocalApiPath } from './local-api-path.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function validatePortalPublicBranding(value,agencyId){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='agencyId,brandColor,displayName,version'||value.agencyId!==agencyId||!uuid.test(agencyId)||typeof value.displayName!=='string'||!value.displayName.trim()||value.displayName.length>120||/[\u0000-\u001f\u007f]/.test(value.displayName)||(value.brandColor!==null&&(typeof value.brandColor!=='string'||!/^#[0-9a-f]{6}$/i.test(value.brandColor)))||!Number.isSafeInteger(value.version)||value.version<1)throw new TypeError('Invalid public agency branding.');
  return Object.freeze({agencyId,displayName:value.displayName,brandColor:value.brandColor,version:value.version});
}
/** Public metadata only. No authentication headers, cookies or credential transitions. */
export function createPortalPublicBranding({agencyId,origin=globalThis.location?.origin,fetchImpl=globalThis.fetch,onChange=()=>{}}={}){
  let authority;try{authority=new URL(origin)}catch{throw new TypeError('Canonical HTTPS origin required.')}
  if(authority.protocol!=='https:'||authority.origin!==origin||!uuid.test(agencyId)||typeof fetchImpl!=='function'||typeof onChange!=='function')throw new TypeError('Pinned public branding context required.');
  const url=new URL(assertLocalApiPath('/v1/auth/portal/branding',origin),origin).href;
  let generation=0,controller,disposed=false,state=Object.freeze({status:'idle',branding:null});
  const update=(status,branding=null)=>{state=Object.freeze({status,branding});try{onChange(state)}catch{/* A consumer cannot prevent retirement. */}};
  function clear(){generation++;controller?.abort();controller=null;update('idle')}
  return Object.freeze({get snapshot(){return state},clear,dispose(){if(disposed)return;disposed=true;clear()},async read(){
    if(disposed)return;const current=++generation;controller?.abort();const own=controller=new AbortController();update('loading');
    if(disposed||current!==generation)return;
    try{
      const response=await fetchImpl(url,{method:'GET',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{accept:'application/json'},signal:own.signal});
      if(disposed||current!==generation)return;
      if(response.status!==200||response.redirected||(response.url&&response.url!==url)||!/^application\/json(?:\s*;|$)/i.test(response.headers?.get('content-type')??''))throw new Error('Public branding unavailable.');
      const branding=validatePortalPublicBranding(await response.json(),agencyId);
      if(!disposed&&current===generation)update('ready',branding);
    }catch{if(!disposed&&current===generation)update('error')}
    finally{if(controller===own)controller=null}
  }});
}
