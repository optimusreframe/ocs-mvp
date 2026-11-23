import {projectAgencyLogoContext} from './staff-agency-logo-context.js';
import {createAgencyProfileJournal,createAgencyProfileBarrier} from './agency-profile-journal.js';
/** Owns metadata only. The editor retains the private draft in memory. */
export function createStaffAgencyProfileRecovery({client,agencyId,membershipId,current,canWrite,getStorage=()=>globalThis.sessionStorage}={}){
 let sdk=null,journal=null,barrier=null,retired=false,initializing=null;
 const live=()=>!retired&&current()===true;
 function dispose(){retired=true;sdk?.dispose();barrier?.release();}
 function initialize(){
  if(sdk)return Promise.resolve();
  if(initializing)return initializing;
  initializing=(async()=>{
   if(!live()||typeof client.agencyProfile!=='function')throw Error('Profile recovery unavailable.');
   const context=projectAgencyLogoContext(await client.readAgencyLogoContext(membershipId,{current:live}),agencyId,membershipId);
   if(!live())throw Error('Profile owner changed.');
   journal=createAgencyProfileJournal({...context,current:live,writable:canWrite,getStorage});barrier=createAgencyProfileBarrier(journal);
   sdk=await client.agencyProfile({actorId:context.actorId,membershipId,current:live,writable:()=>live()&&barrier.owned()&&canWrite()});
   if(!live()){sdk.dispose();throw Error('Profile owner changed.');}
  })().finally(()=>{initializing=null;});return initializing;
 }

 function snapshot(){const s=journal?.read();return{ready:Boolean(sdk)&&live(),pending:s?.marker??null,error:!s||Boolean(s.error),otherActive:barrier?.otherActive()??false};}
 const blocked=()=>{const s=snapshot();return!s.ready||s.error||Boolean(s.pending)||s.otherActive;};
 async function send(version,fields){if(blocked()||!barrier.acquire(live))throw Error('Profile operation blocked.');try{const cap=sdk.prepare(version,fields);const marker=journal.retain(cap.reference,barrier);const result=await sdk.send(cap);if(!live()||!barrier.owned()||!journal.matches(marker))throw Error('Profile owner changed.');journal.retire(marker,result.outcome,barrier);return result.profile;}finally{barrier.release();}}
 async function recover(cancel=false){const s=snapshot(),marker=s.pending;if(!s.ready||s.error||!marker||!barrier.acquire(live,marker))throw Error('Profile recovery blocked.');try{const result=await sdk[cancel?'cancel':'lookup'](marker.reference);if(!live()||!barrier.owned()||!journal.matches(marker))throw Error('Profile owner changed.');if(['committed','cancelled'].includes(result.state))journal.retire(marker,result,barrier);return result;}finally{barrier.release();}}
 return Object.freeze({initialize,snapshot,blocked,send,recover,dispose});
}
