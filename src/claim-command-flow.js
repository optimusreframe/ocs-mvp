import {createClaimUpdateJournal} from './claim-update-journal.js';
import {createClaimCommandJournal,createClaimCommandLease,prepareClaimCommand,claimCommandDigest} from './claim-command-journal.js';
const unavailable=()=>Object.assign(Error('Resolve the pending Claim command before editing again.'),{code:'CLAIM_COMMAND_PENDING',status:409});
const input=m=>({clientId:m.clientId,version:m.version,reopen:m.reopen});
export function createClaimCommandFlow(options){
 const journal=createClaimCommandJournal(options),lease=createClaimCommandLease(journal),peer=createClaimUpdateJournal(options),peerPending=()=>peer.pending()||Boolean(options.peerPending?.());
 let marker=null,review=null,observed=null,alive=true,busy=false,outcome='',error='',denialStatus=0;
 const current=()=>alive&&(options.current?.()??true),check=m=>{if(!current()||!journal.matches(m))throw unavailable()};
 return Object.freeze({journal,pending:journal.pending,peerPending,
  async write(client,command,key,isCurrent=current){
   const scope=journal.scope(),active=()=>!scope.error&&scope.current()&&current()&&isCurrent();
   if(busy||peerPending()||!active()||!lease.acquire(active,{untilRelease:true}))throw unavailable();
   busy=true;let acknowledged=false,freshTransition=false,freshAssignment=false;
   try{
    if(!Object.isFrozen(command)||!Object.isFrozen(command.fields))throw TypeError('A frozen Claim review is required.');
    const fixed=prepareClaimCommand(command),digest=await claimCommandDigest(fixed,active);
    if(!active()||peerPending())throw unavailable();
    // A reloaded controller cannot adopt the lost original review.
    if(marker){if(review!==command||!journal.matches(marker))throw unavailable()}
    else{if(journal.pending())throw unavailable();freshTransition=options.retireRejectedTransition===true&&fixed.kind==='transition';freshAssignment=options.retireRejectedAssignment===true&&fixed.kind==='assign';marker=journal.retain({key,kind:fixed.kind,claimId:fixed.claimId,...input(fixed),digest});review=command}
    if(marker.key!==key||marker.digest!==digest)throw unavailable();check(marker);
    const own=()=>active()&&journal.matches(marker);
    const result=await(fixed.kind==='assign'?client.assign(fixed.claimId,fixed.version,fixed.fields.assigneeMembershipId,key):client.transition(fixed.claimId,fixed.version,fixed.fields.transitionKey,key,fixed.fields.reason));
    // Existing facade validates the writer result; retain correlation on stale callbacks.
    if(!own())throw unavailable();acknowledged=true;const completed=marker;marker=null;review=null;journal.retire(completed);return result;
   }catch(e){
    // A rejected first transition has no earlier ambiguous submission under this key.
    if((freshTransition&&[403,404,409,412,422].includes(e.status)||freshAssignment&&e.definitiveAssignmentRejection===true)&&!acknowledged&&marker?.key===key&&active()&&journal.matches(marker)){
      journal.retire(marker);marker=null;review=null;
    }
    if(acknowledged)throw Object.assign(Error('Claim command confirmed; pending storage could not be retired.'),{code:'CLAIM_COMMAND_COMMITTED_STORAGE',status:409});throw e}
   finally{busy=false;lease.release()}
  },
  async resolve(client,sdk,cancel=false,isCurrent=current){
   const saved=journal.read(),m=saved.marker;
   if(typeof cancel!=='boolean'||cancel&&(outcome!=='unknown'||!observed||!journal.matches(observed))){outcome='';observed=null;return false}
   if(busy||saved.error||!m||!current()||!isCurrent()||!lease.acquire(()=>current()&&isCurrent(),{untilRelease:true}))return false;
   busy=true;error='';denialStatus=0;outcome='';const own=()=>saved.current()&&current()&&isCurrent()&&journal.matches(m);
   try{
    const caps=await client.readCapabilitiesSnapshot();if(!own())throw unavailable();
    const required=['claims.read',m.kind==='assign'?'claims.assign':'claims.write',...(m.reopen?['claims.reopen']:[])];
    if(caps.role!==m.role||!Array.isArray(caps.capabilities)||required.some(cap=>!caps.capabilities.includes(cap)))throw Object.assign(Error(),{status:403});
    const result=await(cancel?sdk.cancelIntent:sdk.readIntent).call(sdk,m.kind,m.claimId,input(m),m.key,own);
    if(!own()||['kind','claimId','clientId','version','reopen'].some(k=>result[k]!==m[k])||!['unknown','legacy','committed','cancelled'].includes(result.state)||(result.state==='committed'?result.recordId!==m.claimId:result.recordId!==null)||cancel&&!['committed','cancelled'].includes(result.state))throw unavailable();
    outcome=result.state;observed=m;if(!['committed','cancelled'].includes(outcome))return false;
    const row=await sdk.current(m.kind,m.claimId,input(m),own);
    if(!own()||row.id!==m.claimId||row.clientId!==m.clientId||!Number.isSafeInteger(row.version)||row.version<m.version+(outcome==='committed'?1:0))throw unavailable();
    journal.retire(m);marker=null;review=null;return true;
   }catch(e){if(saved.current()&&current()&&isCurrent()){outcome='';observed=null;denialStatus=[401,403,404].includes(e.status)?e.status:0;error=denialStatus?'denied':'failed'}return false}
   finally{busy=false;lease.release()}
  },
  get state(){if(observed&&!journal.matches(observed)){outcome='';error='';denialStatus=0;observed=null}const s=journal.read();return{busy,outcome,error,denialStatus,storageError:Boolean(s.error),pending:Boolean(s.error||s.marker)}},
  dispose(){alive=false;if(!busy)lease.release();marker=null;review=null;observed=null}
 });
}
