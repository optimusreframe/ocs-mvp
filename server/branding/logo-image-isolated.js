import { Worker } from 'node:worker_threads';
import { AgencyLogoImageError, copyAgencyLogoImageInput } from './logo-image.js';
let active=0;
const error=code=>new AgencyLogoImageError(code);
// CPU/heap/deadline isolation. This does not grant filesystem, asset, or publication authority.
export async function prepareAgencyLogoImage(bytes,{signal,timeoutMs=3000}={}) {
  if(signal!==undefined&&!(signal instanceof AbortSignal)||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>5000)throw error('LOGO_IMAGE_INPUT');
  if(signal?.aborted)throw error('LOGO_IMAGE_ABORTED');
  if(active>=2)throw error('LOGO_IMAGE_BUSY');
  const copy=copyAgencyLogoImageInput(bytes);let worker;
  try {
    worker=new Worker(new URL('./logo-image-worker.js',import.meta.url),{workerData:{bytes:copy},transferList:[copy.buffer],env:{},execArgv:[],stdout:true,stderr:true,resourceLimits:{maxOldGenerationSizeMb:32,maxYoungGenerationSizeMb:8,stackSizeMb:2}});
  } catch { copy.fill(0);throw error('LOGO_IMAGE_WORKER'); }
  active++;worker.stdout.resume();worker.stderr.resume();
  return new Promise((resolve,reject)=>{
    let settled=false;
    const finish=(failure,result)=>{
      if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
      worker.terminate().then(()=>{active--;failure?reject(failure):resolve(result);},()=>{active--;result?.bytes?.fill(0);reject(error('LOGO_IMAGE_WORKER'));});
    };
    const abort=()=>finish(error('LOGO_IMAGE_ABORTED'));
    const timer=setTimeout(()=>finish(error('LOGO_IMAGE_TIMEOUT')),timeoutMs);
    signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
    worker.once('message',message=>{
      if(settled){message?.result?.bytes?.fill(0);return;}
      if(message?.ok===true&&message.result?.bytes instanceof Uint8Array)finish(null,Object.freeze({...message.result,bytes:Buffer.from(message.result.bytes)}));
      else finish(error(typeof message?.code==='string'&&/^LOGO_IMAGE_[A-Z_]+$/.test(message.code)?message.code:'LOGO_IMAGE_WORKER'));
    });
    worker.once('error',()=>finish(error('LOGO_IMAGE_WORKER')));
    worker.once('exit',()=>{if(!settled)finish(error('LOGO_IMAGE_WORKER'));});
  });
}
