import { parentPort, workerData } from 'node:worker_threads';
import { prepareAgencyLogoPng } from './logo-image.js';
if(!parentPort)throw new Error('Agency logo parser requires its isolated worker.');
try {
  const result=prepareAgencyLogoPng(workerData.bytes);
  const bytes=Uint8Array.from(result.bytes);result.bytes.fill(0);
  parentPort.postMessage({ok:true,result:{...result,bytes}},[bytes.buffer]);
} catch(error) {
  parentPort.postMessage({ok:false,code:error?.code??'LOGO_IMAGE_WORKER'});
} finally { workerData.bytes.fill(0); }
