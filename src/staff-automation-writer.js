import {createAutomationWriteJournal} from './automation-rule-write-journal.js';
import {prepareAutomationCommand,automationCommandDigest,automationWriteReference,projectAutomationIntent,projectAutomationRule} from './staff-automation-sdk.js';
import {createTaskWriteLease} from './task-write-lease.js';
import {closedAssetObject as closed} from './staff-client-asset-sdk.js';

const reference=m=>automationWriteReference({kind:m.kind,targetId:m.targetId,version:m.version,key:m.key});
export function createAutomationWriter({client,getContext,getStorage,current=()=>false,onDenied=()=>{},onCommitted=async()=>{},onChange=()=>{},nonce=()=>crypto.randomUUID()}={}){
  const sdk=client.automations(),journal=createAutomationWriteJournal({getContext,...(getStorage?{getStorage}:{})}),lease=createTaskWriteLease(journal);
  const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};
  let disposed=false,epoch=0,busy=false,attempt=null,rejected=false,message='';
  const bound=()=>{try{return!disposed&&getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&['agency_admin','adjuster','assistant','accounting'].includes(identity.role)&&Object.entries(identity).every(([k,v])=>agency[k]===v)&&current()===true;}catch{return false;}};
  const active=token=>bound()&&token===epoch,emit=()=>{if(!disposed)onChange();};
  function redact(){epoch++;attempt=null;busy=false;message='';lease.release();}
  function view(){
    if(!bound()){redact();return{busy:false,locked:true,marker:null,storageError:false,canRetry:false,message:''};}
    const p=journal.read();return{busy,locked:Boolean(busy||p.error||p.marker||lease.otherBlocked()),marker:p.marker,storageError:Boolean(p.error),canRetry:Boolean(!busy&&attempt&&!rejected&&journal.matches(attempt.marker)),message};
  }
  async function permission(token){
    const caps=await client.readCapabilitiesSnapshot();if(!active(token))return false;
    if(caps?.role!==identity.role||!Array.isArray(caps.capabilities)||!caps.capabilities.includes('automations.manage'))throw Object.assign(Error('Automation management access changed.'),{status:403});return true;
  }
  function fail(error){
    if(!bound()){redact();return;}
    if([401,403].includes(error?.status)){redact();onDenied(error);return;}
    message=error?.code==='AUTOMATION_WRITE_STORAGE'?'storage':rejected?'rejected':journal.read().marker?'uncertain':'failed';
  }
  async function run(fn){
    if(!bound()||busy)return false;const token=epoch;busy=true;message='';emit();
    try{return await fn(token);}catch(error){if(active(token))fail(error);else if(!bound())redact();return false;}
    finally{if(active(token)){busy=false;lease.release();emit();}else if(!bound()){redact();emit();}}
  }
  async function settle(token,marker,out){
    if(!active(token)||!journal.matches(marker))return false;
    const result=projectAutomationIntent(out,reference(marker));if(!['committed','cancelled'].includes(result.state)){message=result.state;return false;}
    attempt=null;rejected=false;try{journal.retire(marker);}catch{message='storage';return false;}
    message=result.state==='committed'?'saved':'cancelled';
    if(result.state==='committed'){try{await onCommitted({recordId:result.recordId});}catch{if(active(token))message='savedRefresh';}}
    return active(token);
  }
  async function dispatch(token,command,marker){
    if(!active(token)||!journal.matches(marker)||!await permission(token))return false;
    let row;try{row=await sdk.execute(command);}catch(error){if(active(token)&&[400,404,409,410,412,413,415,422].includes(error?.status))rejected=true;throw error;}
    if(!active(token)||!await permission(token))return false;
    const record=projectAutomationRule(row,identity.agencyId,{ruleId:command.targetId});
    if(command.version!==null&&record.version<command.version)throw Error('Automation result regressed.');
    return settle(token,marker,{kind:command.kind,targetId:command.targetId,version:command.version,state:'committed',recordId:record.id});
  }
  return Object.freeze({view,current:bound,
    async submit(input,previous=null){
      if(view().locked||!lease.acquire(bound))return false;let command;
      try{if(!closed(input,['kind','targetId','version','sourceVersion','fields'],['configurationReview']))throw TypeError('Invalid backfill command.');command=prepareAutomationCommand(identity.agencyId,{...input,key:nonce()},previous);}
      catch{lease.release();message='invalid';emit();return false;}
      return run(async token=>{
        if(!await permission(token))return false;
        // Value validation and independent review remain authoritative on the server.
        if(command.kind!=='create'){
          const fresh=await sdk.get(command.targetId);if(!active(token))return false;
          if(fresh.version!==command.version){message='changed';return false;}
        }
        const digest=await automationCommandDigest(command,{current:()=>active(token)});if(!active(token))return false;
        const marker=journal.retain({...reference(command),digest});attempt=Object.freeze({command,marker});rejected=false;return dispatch(token,command,marker);
      });
    },
    async recover(mode='read'){
      if(!['read','fence','retry'].includes(mode)||!bound()||busy)return false;
      const p=journal.read(),marker=p.marker;if(p.error||!marker||!lease.acquire(bound))return false;
      return run(async token=>{
        if(!await permission(token)||!journal.matches(marker))return false;
        const ref=reference(marker),out=await sdk.intent(ref,mode==='fence'?'fence':'read');
        if(!active(token)||!journal.matches(marker)||!await permission(token))return false;
        const result=projectAutomationIntent(out,ref,{fence:mode==='fence'});
        if(['committed','cancelled'].includes(result.state))return settle(token,marker,result);message=result.state;
        if(mode==='retry'&&attempt&&!rejected&&journal.matches(attempt.marker)){
          const saved=attempt,digest=await automationCommandDigest(saved.command,{current:()=>active(token)&&attempt===saved&&journal.matches(marker)});
          if(!active(token)||digest!==marker.digest)throw Error('Automation command changed.');return dispatch(token,saved.command,marker);
        }
        return false;
      });
    },
    dispose(){disposed=true;redact();},
  });
}
