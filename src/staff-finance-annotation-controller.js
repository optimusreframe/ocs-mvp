import {closedAssetObject as closed} from './staff-client-asset-sdk.js';
import {createStaffFinanceAnnotationJournal,financeAnnotationStorageCode} from './staff-finance-annotation-journal.js';
import {financeAnnotationReference,prepareFinanceAnnotationCommand} from './staff-finance-annotation-sdk.js';
import {createCatalogWriteBarrier,catalogCommandDigest} from './catalog-write-journal.js';
const reference=v=>financeAnnotationReference({key:v.key,kind:v.kind,sourceRowId:v.sourceRowId,sourceVersion:v.sourceVersion,annotationVersion:v.annotationVersion,...(Object.hasOwn(v,'reviewedAnnotationId')?{reviewedAnnotationId:v.reviewedAnnotationId}:{})});
export function createStaffFinanceAnnotationController({client,getContext,getStorage,isActive=()=>true,onChange=()=>{},onAuthError=()=>{},timeoutMs=15000}={}){
 if(typeof client?.financeAnnotations!=='function'||typeof client?.readCapabilitiesSnapshot!=='function'||typeof getContext!=='function')throw TypeError('A current financial reconciliation workspace is required.');
 if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw TypeError('A bounded financial command cycle is required.');
 const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role},sdk=client.financeAnnotations(),journal=createStaffFinanceAnnotationJournal({getContext,...(getStorage?{getStorage}:{})}),barrier=createCatalogWriteBarrier(journal);
 const initialStorageValid=!journal.scope().error;
 let authorized=false;
 let alive=true,epoch=0,expired=0,busy=false,error='',message='',review=null,attempt=null,proof=null,retryReview=false,fenceReview=false,abort=null;
 function clear(){review=attempt=proof=null;retryReview=fenceReview=false;}
 function current(){if(alive&&(!isActive()||getContext()!==auth||auth?.mode!=='workspace-unavailable'||auth.selectedAgency!==agency||Object.entries(identity).some(([k,v])=>agency[k]!==v)||(initialStorageValid&&journal.scope().error))){alive=false;epoch++;abort?.abort();busy=false;clear();barrier.release();}return alive;}
 const owned=t=>current()&&epoch===t,active=t=>owned(t)&&expired!==t,emit=()=>{if(current())onChange();};
 async function permission(t){const caps=await client.readCapabilitiesSnapshot();if(!active(t))return false;if(caps?.role!==identity.role||!caps?.capabilities?.includes('finance.reconcile')){authorized=false;throw Object.assign(Error('Current financial reconciliation access unavailable.'),{status:caps?.role!==identity.role?401:403});}authorized=true;return true;}
 async function outcome(t,marker,mode='read'){
  if(!await permission(t)||!journal.matches(marker))return false;
  const value=await sdk.intent(reference(marker),mode,{signal:abort.signal});
  if(!active(t)||!journal.matches(marker)||!await permission(t)||!journal.matches(marker))return false;
  proof=Object.freeze({...value,marker});message=value.state;retryReview=fenceReview=false;return true;
 }
 const digest=c=>catalogCommandDigest(c,{prepare:prepareFinanceAnnotationCommand,domain:'ocs.finance-annotation-command.v1:'+identity.agencyId+':'+identity.membershipId,current});
 function failed(e){authorized=false;clear();if([401,403,404].includes(e?.status)){error='denied';if(e.status===401)try{void Promise.resolve(onAuthError(e)).catch(()=>{});}catch{}}else if(e?.code===financeAnnotationStorageCode)error='storage';else if([409,412].includes(e?.status))message='changed';else message=journal.read().marker?'uncertain':'readError';}
 async function run(fn,{marker=null,reviewLease=false}={}){
  if(!current()||busy||!barrier.acquire(current,marker))return false;const t=++epoch;abort?.abort();abort=new AbortController();busy=true;authorized=false;error=message='';emit();
  let timer;const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{expired=t;abort.abort();reject(Object.assign(Error('Financial command cycle timed out.'),{name:'AbortError'}));},timeoutMs);});
  try{return await Promise.race([Promise.resolve().then(()=>fn(t)),timeout]);}catch(e){if(owned(t)){if(attempt&&![401,403,404].includes(e?.status)&&e?.code!==financeAnnotationStorageCode){review=proof=null;retryReview=fenceReview=false;message=[409,412].includes(e?.status)?'changed':'uncertain';}else failed(e);}return false;}
  finally{clearTimeout(timer);if(owned(t)){busy=false;if(!reviewLease||!review)barrier.release();emit();}}
 }
 function state(){if(!current())return{available:false,canReconcile:false,busy:false,error:'contextChanged',message:'',review:null,marker:null,proof:null,canPrepare:false,canRetry:false,fenceReview:false,retryReview:false};const j=journal.read();return{available:true,canReconcile:authorized&&!j.error,busy,error:j.error?'storage':error,message,review,marker:j.marker,proof:proof&&j.marker&&journal.matches(proof.marker)?proof:null,canPrepare:!busy&&!j.error&&!j.marker&&!review&&!barrier.otherActive(),canRetry:!busy&&Boolean(attempt&&j.marker&&journal.matches(attempt.marker)&&(!proof||['unknown','legacy'].includes(proof.state))),fenceReview,retryReview};}
 return Object.freeze({current,journal,get state(){return state();},
  verify(){return run(t=>permission(t),{marker:journal.read().marker});},
  claimOptions(input={}){if(state().marker||state().review)return Promise.resolve(false);return run(async t=>{if(!await permission(t))return false;const result=await sdk.claimOptions({...input,signal:abort.signal});if(!active(t)||!await permission(t))return false;return result;});},
  prepare(input){if(!state().canPrepare)return Promise.resolve(false);if(!closed(input,['kind','sourceRowId','sourceVersion','annotationVersion','reviewedAnnotationId','fields']))throw TypeError('Invalid financial review fields.');const candidate=prepareFinanceAnnotationCommand({...input,key:globalThis.crypto.randomUUID()});return run(async t=>{if(!await permission(t))return false;review=candidate;proof=null;return true;},{reviewLease:true});},
  cancelReview(){if(!current()||busy||!review)return false;clear();barrier.release();emit();return true;},
  confirm(){if(!current()||busy||!review)return Promise.resolve(false);const command=review;return run(async t=>{if(!await permission(t))return false;const fingerprint=await digest(command);if(!active(t))return false;const marker=journal.retain({...reference(command),digest:fingerprint});attempt={command,marker};review=proof=null;if(!active(t)||!journal.matches(marker))throw Object.assign(Error('Financial journal changed.'),{code:financeAnnotationStorageCode});await sdk.send(command,{signal:abort.signal});if(!active(t)||!await permission(t))return false;return outcome(t,marker);});},
  recover(){const j=journal.read();if(j.error||!j.marker)return Promise.resolve(false);return run(t=>outcome(t,j.marker),{marker:j.marker});},
  reviewFence(){const j=journal.read();if(j.error||!j.marker)return Promise.resolve(false);return run(async t=>{if(!await outcome(t,j.marker))return false;if(proof.state==='unknown')fenceReview=true;return true;},{marker:j.marker});},
  confirmFence(){const j=journal.read();if(j.error||!j.marker||!fenceReview)return Promise.resolve(false);return run(async t=>{if(!await outcome(t,j.marker))return false;if(proof.state!=='unknown')return true;return outcome(t,j.marker,'fence');},{marker:j.marker});},
  reviewRetry(){const j=journal.read(),original=attempt;if(j.error||!j.marker||!original||!journal.matches(original.marker))return Promise.resolve(false);return run(async t=>{if(await digest(original.command)!==j.marker.digest||!active(t)||!await outcome(t,j.marker))return false;if(['unknown','legacy'].includes(proof.state))retryReview=true;return true;},{marker:j.marker});},
  confirmRetry(){const j=journal.read(),original=attempt;if(j.error||!j.marker||!original||!retryReview||!journal.matches(original.marker))return Promise.resolve(false);return run(async t=>{if(await digest(original.command)!==j.marker.digest||!active(t)||!await outcome(t,j.marker))return false;if(!['unknown','legacy'].includes(proof.state))return true;await sdk.send(original.command,{signal:abort.signal});if(!active(t)||!await permission(t))return false;return outcome(t,j.marker);},{marker:j.marker});},
  finish(){const j=journal.read();if(j.error||!j.marker||!proof||!['committed','cancelled'].includes(proof.state)||!journal.matches(proof.marker))return Promise.resolve(false);return run(async t=>{if(!await outcome(t,j.marker)||!['committed','cancelled'].includes(proof.state)||!active(t)||!journal.matches(j.marker))return false;journal.retire(j.marker);clear();message='finished';return true;},{marker:j.marker});},
  hide(){if(!current())return;epoch++;abort?.abort();busy=false;clear();authorized=false;barrier.release();message='hidden';emit();},
  dispose(){if(!alive)return;alive=false;epoch++;abort?.abort();busy=false;clear();barrier.release();}
 });
}
