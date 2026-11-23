/** Test-only persisted synthetic provider state. No real customer bytes or external provider. */
import {createHash,randomUUID} from 'node:crypto';
import {readFile,open,rename,readdir} from 'node:fs/promises';
import {join} from 'node:path';
const file=(root,key)=>join(root,createHash('sha256').update(key).digest('hex')+'.json');
async function read(path){try{return JSON.parse(await readFile(path,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function write(root,path,value){const temporary=path+'.'+randomUUID()+'.tmp',fd=await open(temporary,'wx',0o600);try{await fd.writeFile(JSON.stringify(value));await fd.sync();}finally{await fd.close();}await rename(temporary,path);const directory=await open(root,'r');try{await directory.sync();}finally{await directory.close();}}
export async function seedDurableFamilyStorage(root,objects){for(const object of objects)await write(root,file(root,object.storageKey),{object,receipt:null,removeCalls:0});}
export async function readDurableFamilyStorage(root,objects){return Promise.all(objects.map(x=>read(file(root,x.storageKey))));}
export function durableFamilyStorage(root,resourceId,{afterReceipt=async()=>{}}={}){return Object.freeze({
 kind:'synthetic-local-persisted-receipts',resourceId,supportsAbortSignal:true,
 retentionCapabilities:Object.freeze({scope:'tenant-private',versionedConditionalDelete:true,durableRemovalReceipts:true,abortSignal:true}),
 async inspect({storageKey}){const row=await read(file(root,storageKey));if(!row||row.receipt)return null;return{objectVersion:row.object.objectVersion,contentSha256:row.object.contentSha256,byteSize:row.object.byteSize};},
 async removeIfUnchanged(selector){const path=file(root,selector.storageKey),row=await read(path);if(row){row.removeCalls++;await write(root,path,row);}if(!row||row.receipt||row.object.objectVersion!==selector.objectVersion||row.object.contentSha256!==selector.contentSha256||row.object.byteSize!==selector.byteSize)return{status:'changed'};
  const receipt={...selector,deleted:true,receiptId:'synthetic-crash-'+randomUUID(),deletedAt:'2026-11-18T00:00:00.123456Z'};await write(root,path,{...row,receipt,removeCalls:row.removeCalls});await afterReceipt();return{status:'deleted',receipt};
 },
 async getRemovalReceipt({intentId}){for(const name of await readdir(root)){if(!/^[a-f0-9]{64}\.json$/.test(name))continue;const row=await read(join(root,name));if(row?.receipt?.intentId===intentId)return row.receipt;}return null;},
});}
