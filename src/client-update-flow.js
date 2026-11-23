import {createClientUpdateJournal,createClientUpdateLease,clientUpdateFieldsDigest} from './client-update-journal.js';

const unavailable=()=>Object.assign(Error('Resolve the pending Client update before editing again.'),{code:'CLIENT_UPDATE_PENDING',status:409});
export function createClientUpdateFlow(options){
 const journal=createClientUpdateJournal(options),lease=createClientUpdateLease(journal);
 let marker=null,busy=false,alive=true;
 const current=()=>alive&&(options.current?.()??true);
 return Object.freeze({journal,lease,pending:()=>journal.pending(),
  async write(client,{clientId,version,fields,key}){
   if(busy||!current()||!lease.acquire(current))throw unavailable();busy=true;
   try{
    if(!Object.isFrozen(fields))throw TypeError('An immutable Client update review is required.');
    const digest=await clientUpdateFieldsDigest(clientId,{version},fields,{current});
    if(!current()||marker&&!journal.matches(marker))throw unavailable();
    if(!marker){if(journal.pending())throw unavailable();marker=journal.retain({clientId,version,key,digest})}
    if(marker.clientId!==clientId.toLowerCase()||marker.version!==version||marker.key!==key||marker.digest!==digest||!journal.matches(marker)||!current())throw unavailable();
    // Persist correlation before dispatch. Every uncertain/rejected response keeps it.
    const result=await client.updateClient(clientId,version,fields,key);
    if(!current()||!journal.matches(marker))throw unavailable();
    journal.retire(marker);return result;
   }finally{busy=false;lease.release()}
  },
  dispose(){alive=false;lease.release();marker=null},
 });
}

// Recovery never reconstructs fields or sends PATCH, including after a reload.
export function createClientUpdateRecovery(options){
 const journal=createClientUpdateJournal(options),lease=createClientUpdateLease(journal);
 let alive=true,busy=false,state='',error='';
 const current=()=>alive&&(options.current?.()??true);
 const check=(marker)=>{if(!current()||!journal.matches(marker))throw unavailable()};
 async function resolve(client,cancel=false){
  const saved=journal.read(),marker=saved.marker;
  if(busy||saved.error||!marker||!current()||!lease.acquire(current))return false;
  busy=true;error='';
  try{
   const caps=await client.readCapabilitiesSnapshot();check(marker);
   if(caps.role!==marker.role||!caps.capabilities.includes('clients.read')||cancel&&!caps.capabilities.includes('clients.write'))throw Object.assign(Error(),{status:403});
   const result=await (cancel?client.cancelClientUpdateIntent:client.readClientUpdateIntent).call(client,marker.clientId,{version:marker.version},marker.key,()=>current()&&journal.matches(marker));check(marker);
   state=result.state;
   if(!['committed','cancelled'].includes(state))return false;
   const row=await client.readClient(marker.clientId);check(marker);
   if(row.id!==marker.clientId||!Number.isSafeInteger(row.version)||row.version<(state==='committed'?marker.version+1:marker.version))throw unavailable();
   journal.retire(marker);return true;
  }catch(e){if(current())error=[401,403,404].includes(e.status)?'denied':'failed';return false}
  finally{busy=false;lease.release()}
 }
 return Object.freeze({journal,resolve,get state(){const s=journal.read();return{busy,state,error,marker:s.marker,storageError:Boolean(s.error),pending:Boolean(s.error||s.marker)}},dispose(){alive=false;lease.release()}});
}
