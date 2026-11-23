// Trusted worker instances only. Never construct stages from request data.
const common=['idle','interrupted','lease_lost'];
const definitions=[['document.scan',['clean','rejected','unavailable']],['template_source.scan',['clean','rejected','unavailable','failed']],['template_source.profile',['accepted','rejected','unavailable','failed']],['agency_logo.scan',['clean','rejected','unavailable','failed']]];
const keys=value=>value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value))?Reflect.ownKeys(value):[];
function project(value,stage){
 const own=keys(value);if(!own.includes('status')||own.some(k=>!['status','retryAfterSeconds'].includes(k))||own.some(k=>!Object.hasOwn(Object.getOwnPropertyDescriptor(value,k)??{},'value')))throw Error('Document processing stage returned an invalid result.');
 const status=value.status;if(!stage.statuses.has(status))throw Error('Document processing stage returned an invalid status.');
 const retry=Object.hasOwn(value,'retryAfterSeconds');if(retry&&(status!=='unavailable'||!Number.isSafeInteger(value.retryAfterSeconds)||value.retryAfterSeconds<1||value.retryAfterSeconds>3600))throw Error('Document processing stage returned an invalid retry.');
 return Object.freeze({eventType:stage.eventType,status,...(retry?{retryAfterSeconds:value.retryAfterSeconds}:{})});
}
export function createDocumentProcessingPipeline({documentWorker,sourceScanWorker,sourceProfileWorker,logoScanWorker}={}){
 const stages=[documentWorker,sourceScanWorker,sourceProfileWorker,...(logoScanWorker===undefined?[]:[logoScanWorker])].map((worker,i)=>{
  const process=Object.getOwnPropertyDescriptor(worker??{},'processOne')?.value;if(typeof process!=='function')throw TypeError('Trusted processing workers are required.');
  return{eventType:definitions[i][0],statuses:new Set([...common,...definitions[i][1]]),process:process.bind(worker)};
 });
 let cursor=0,busy=false;
 async function processOne({signal}={}){
  if(signal!==undefined&&!(signal instanceof AbortSignal))throw TypeError('Document processing signal is invalid.');
  if(busy)throw Error('Document processing is already in progress.');
  if(signal?.aborted)return Object.freeze({eventType:null,status:'interrupted'});
  busy=true;try{
   for(let n=0;n<stages.length;n++){
    const stage=stages[cursor];cursor=(cursor+1)%stages.length;
    if(signal?.aborted)return Object.freeze({eventType:null,status:'interrupted'});
    const value=await stage.process({signal});
    if(signal?.aborted)return Object.freeze({eventType:stage.eventType,status:'interrupted'});
    const result=project(value,stage);if(result.status!=='idle')return result;
   }
   return Object.freeze({eventType:null,status:'idle'});
  }finally{busy=false}
 }
 return Object.freeze({processOne});
}
