process.env.OCS_RUNTIME='local-development';

import pg from 'pg';
import { buildApp } from '../app.js';
import { assertOcsTestDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';
import { createLocalPrivateStorageAdapter } from '../documents/private-storage.js';

const root=process.argv[2];
if(!root||!process.env.DATABASE_URL||!process.env.OCS_LOCAL_DOCUMENT_ROOT)throw new Error('Local disposable API environment is required.');
const storage=createLocalPrivateStorageAdapter({root});
const gatedStorage=Object.freeze({
  kind:'test-crash-gated-storage',
  async write({storageKey,bytes}){
    await storage.write({storageKey,bytes});
    process.stdout.write(`${JSON.stringify({type:'private-write-complete',storageKey})}\n`);
    await new Promise(()=>{});
  },
  read:options=>storage.read(options),
  remove:options=>storage.remove(options),
});
const pool=new pg.Pool({connectionString:assertOcsTestDatabaseUrl(localAppDatabaseUrl(),'ocs_app').href,max:5,application_name:'ocs-upload-crash-child'});
const app=await buildApp({pool,documentRoot:root,privateStorageAdapter:gatedStorage,globalRateLimitMax:10000});
try{
  const address=await app.listen({host:'127.0.0.1',port:0});
  process.stdout.write(`${JSON.stringify({type:'listening',port:Number(new URL(address).port)})}\n`);
}catch(error){
  await app.close().catch(()=>{});
  await pool.end().catch(()=>{});
  throw error;
}
