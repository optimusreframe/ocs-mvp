import {assertPrivateStorageAdapter,readPrivateStorageObjectVerified} from '../documents/private-storage.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export class AgencyLogoContentError extends Error{constructor(code){super('Agency logo content is unavailable.');this.code=code;}}
/** Deadline-bounded verified logo bytes; caller owns a timely buffer. Late buffers are erased. */
export async function readVerifiedAgencyLogoContent({privateStorageAdapter,agencyId,assetId,sha256,byteSize,timeoutMs=5000,signal}={}){
 if(typeof agencyId!=='string'||!uuid.test(agencyId)||typeof assetId!=='string'||!uuid.test(assetId)||typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256)||!Number.isSafeInteger(byteSize)||byteSize<1||byteSize>262144||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000||signal!==undefined&&!(signal instanceof AbortSignal))throw new AgencyLogoContentError('LOGO_CONTENT_INPUT');
 const storage=assertPrivateStorageAdapter(privateStorageAdapter),controller=new AbortController(),storageKey=`${agencyId.toLowerCase()}/branding/logos/${assetId.toLowerCase()}/${sha256}.quarantine`;
 const adapter={kind:storage.kind,read:input=>storage.read({...input,signal:controller.signal}),write:input=>storage.write(input),remove:input=>storage.remove(input)};
 return new Promise((resolve,reject)=>{
  let settled=false,timer;
  const finish=(error,bytes)=>{if(settled){bytes?.fill(0);return;}settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);error?reject(error):resolve(bytes);};
  const abort=()=>{controller.abort();finish(new AgencyLogoContentError('LOGO_CONTENT_ABORTED'));};
  signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted){abort();return;}
  timer=setTimeout(()=>{controller.abort();finish(new AgencyLogoContentError('LOGO_CONTENT_UNAVAILABLE'));},timeoutMs);
  Promise.resolve().then(()=>readPrivateStorageObjectVerified({adapter,storageKey,expectedSha256:sha256,expectedSize:byteSize})).then(bytes=>finish(null,bytes),()=>finish(new AgencyLogoContentError('LOGO_CONTENT_UNAVAILABLE')));
 });
}
