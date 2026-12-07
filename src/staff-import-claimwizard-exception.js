import {exceptionClassification} from './staff-import-claimwizard-exception-sdk.js';

export function claimWizardExceptions({sdk,context,run,checkAccess,verifyPreview}){
  let origin=null,row=null,receipt=null,history=null,historyPanel=null,stage='',note='';
  function clear(){origin=row=receipt=history=historyPanel=null;stage=note='';}
  function ready(){const c=context();return c.current&&c.ready;}
  const live=()=>origin&&context().items.includes(origin);
  const permitted=async(t,write)=>await checkAccess(t,write)&&live();
  function state(){return ready()&&live()?{origin,row,receipt,history,stage,note,canWrite:context().canWrite}:null;}
  function reference(){return origin?{proposalId:origin.id,rowNumber:row?.rowNumber??null}:null;}
  function cut(){const p=context().preview;return {classification:row.status,snapshotGeneration:p.snapshotGeneration,checkpointVersion:p.checkpointVersion,mappingVersion:p.mappingVersion};}
  function belongs(value){return value.proposalId===origin.id&&value.rowNumber<=origin.itemCount
    &&value.checkpointVersion===origin.checkpointVersion&&value.snapshotGeneration===origin.snapshotGeneration;}
  async function read(t,s,write=false){
    if(!await permitted(t,write))return false;
    const value=await sdk.readRowException(origin.id,row.rowNumber,{signal:s});
    if(!await permitted(t,write))return false;
    if(value.state==='recorded'&&!belongs(value))throw Object.assign(Error('The recorded exception does not belong to this proposal.'),{status:412});
    receipt=value;if(value.state==='recorded')stage='receipt';return true;
  }
  function open(item){
    const c=context(),proposal=c.items.find(r=>r.id===c.preview?.proposalId);
    if(!ready()||!proposal||proposal.conversion||!c.preview.rows.includes(item)||!exceptionClassification(item.status))return false;
    clear();origin=proposal;row=item;stage='receipt';return run((t,s)=>read(t,s));
  }
  function list(proposal){
    if(!ready()||!context().items.includes(proposal))return false;
    clear();origin=proposal;stage='history';
    return refreshHistory();
  }
  function refreshHistory(){
    if(!context().current||!live()||stage!=='history')return false;
    return run(async(t,s)=>{
      if(!await permitted(t,false))return false;
      const value=await sdk.readRowExceptions(origin.id,{signal:s});
      if(!await permitted(t,false))return false;
      if(value.items.some(r=>!belongs(r)))throw Object.assign(Error('Exception history changed.'),{status:412});
      history=value;historyPanel=Object.freeze({row:origin,value});return true;
    });
  }
  const writable=()=>ready()&&live()&&context().canWrite&&context().preview?.rows.includes(row)&&receipt?.state==='unrecorded';
  async function verify(t,s){
    if(!await read(t,s,true)||receipt.state==='recorded')return false;
    return Boolean(await verifyPreview(t,s));
  }
  function review(){
    if(!writable()||stage!=='receipt')return false;
    return run(async(t,s)=>{if(!await verify(t,s))return false;stage='review';note='';return true;});
  }
  function confirm(){
    if(!writable()||stage!=='review')return false;
    return run(async(t,s)=>{
      if(!await verify(t,s))return false;
      const values=cut();stage='receipt';note='';
      let rejected=false;
      try{await sdk.recordRowException(origin.id,row.rowNumber,values,{signal:s});}
      catch(e){if([401,403,404].includes(e?.status))throw e;rejected=[400,409,412,422].includes(e?.status);}
      if(!await read(t,s))return false;
      if(receipt.state==='recorded')note=Object.keys(values).some(k=>receipt[k]!==values[k])?'other':'';
      else{stage='unconfirmed';note=rejected?'changed':'uncertain';}
      return true;
    });
  }
  return Object.freeze({clear,state,reference,open,list,review,confirm,refreshHistory,get historyPanel(){return historyPanel;},
    edit(){if(!writable()||stage!=='review')return false;stage='receipt';return true;},
    refresh(){return ready()&&live()&&row?run((t,s)=>read(t,s)):false;}});
}
