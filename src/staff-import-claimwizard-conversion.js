import {claimWizardConversionJournal} from './staff-import-claimwizard-conversion-journal.js';
import {projectConversionReceipt} from './staff-import-claimwizard-conversion-sdk.js';

// Eligibility and authority are checked again on the server under the conversion transaction.
export function claimWizardConversion({client,getContext,getStorage,context,run,checkAccess,verifyPreview}) {
  const journal=claimWizardConversionJournal({getContext,getStorage});
  const sdk=client.importDrafts();
  let candidates=null,stage='',choices=new Map(),picker=null,options=[],cursor=null,query='',searched=false,cancelReview=false,receipt=null,review=null;
  const cursors=new Set();
  function closePicker(){picker=null;options=[];cursor=null;query='';searched=false;cursors.clear();}
  function clear(){cancelReview=false;candidates=null;stage='';choices.clear();closePicker();receipt=null;review=null;}
  const eligible=()=>(candidates??context().preview)?.rows.filter(row=>row.status==='new_candidate')??[];
  const usable=()=>{const c=context();return c.current&&c.ready&&!c.busy;};
  const writable=()=>{const j=journal.read();return usable()&&context().canWrite&&!j.error&&!j.marker;};
  const editing=n=>stage==='editing' && writable() && eligible().some(row=>row.rowNumber===n);
  function state(){
    const c=context();
    if(!c.current||!c.ready||c.busy)return {};
    const j=journal.read();
    if(j.error)return {storageError:c.canWrite&&Boolean(c.preview)};
    if(j.marker)return {pending:true,canWrite:c.canWrite,cancelReview,receipt:receipt&&journal.matches(receipt.marker)?receipt.value:null};
    if(!c.canWrite)return {};
    return {canStart:!!c.preview&&eligible().length>0,stage,rows:eligible(),choices:new Map(choices),
      picker,options:[...options],cursor,query,searched,review};
  }
  function begin(){
    if(!writable() || stage || !eligible().length)return false;
    return run(async(t,s)=>{const value=await verifyPreview(t,s);if(!value)return false;candidates=value;stage='editing';return true;});
  }
  function decide(n,action){
    if(!editing(n))return false;
    closePicker();
    if(action==='remove')choices.delete(n);
    else if(action==='new')choices.set(n,Object.freeze({clientDecision:'create_new'}));
    else if(action==='match'){choices.delete(n);picker=n;}
    else return false;
    return true;
  }
  function search(value,more=false){
    if(!editing(picker)||typeof value!=='string'||value.length>100 || (more&&(!cursor||value.trim()!==query)))return false;
    const after=more?cursor:null,q=value.trim();
    return run(async(t,s)=>{
      if(!await checkAccess(t,true))return false;
      const page=await sdk.clients({q,cursor:after,signal:s});
      if(!await checkAccess(t,true))return false;
      const prior=more?options:[];
      if(page.items.some(row=>prior.some(old=>old.id===row.id)) || (page.nextCursor && (page.nextCursor===after || more&&cursors.has(page.nextCursor))))
        throw Object.assign(Error('Client search changed.'),{status:412});
      if(!more)cursors.clear();
      if(after)cursors.add(after);
      query=q;searched=true;options=[...prior,...page.items];cursor=page.nextCursor;return true;
    });
  }
  function match(candidate){
    if(!editing(picker)||!options.includes(candidate))return false;
    choices.set(picker,Object.freeze({clientDecision:'match_existing',client:candidate}));
    closePicker();return true;
  }
  async function revalidate(t,s){
    const value=await verifyPreview(t,s);
    if(!value)return false;
    if(value.rows.some((row,i)=>row.claimNumber!==candidates.rows[i].claimNumber||row.proposedClient!==candidates.rows[i].proposedClient))
      throw Object.assign(Error('The reviewed candidate changed.'),{status:412});
    return true;
  }
  function prepare(){
    if(stage!=='editing'||!writable()||!choices.size||picker!==null)return false;
    return run(async(t,s)=>{
      if(!await revalidate(t,s))return false;
      const preview=context().preview,rows=eligible().filter(row=>choices.has(row.rowNumber)).map(({rowNumber})=>{
        const {clientDecision,client}=choices.get(rowNumber);
        return Object.freeze({rowNumber,clientDecision,...(client?{clientId:client.id,clientVersion:client.version}:{})});
      });
      if(rows.length!==choices.size)throw Object.assign(Error('Row selection changed.'),{status:412});
      const ref=Object.freeze({proposalId:preview.proposalId,key:globalThis.crypto.randomUUID(),checkpointVersion:preview.checkpointVersion,
        snapshotGeneration:preview.snapshotGeneration,mappingVersion:preview.mappingVersion,itemCount:rows.length});
      review=Object.freeze({ref,rows:Object.freeze(rows)});stage='review';return true;
    });
  }
  function confirm(){
    if(stage!=='review'||!review||!writable())return false;
    const command=review;
    return run(async(t,s)=>{
      if(!await revalidate(t,s))return false;
      journal.retain(command.ref);
      clear();
      let value;
      try{value=await sdk.convertReviewed(command.ref,command.rows,{signal:s});}
      catch(error){
        if(!await checkAccess(t,false)||!journal.matches(command.ref))return false;
        if([401,403,404].includes(error?.status))throw error;
        return true;
      }
      if(!await checkAccess(t,false)||!journal.matches(command.ref))return false;
      receipt={marker:command.ref,value:projectConversionReceipt(value,command.ref)};return true;
    });
  }
  const ownUnknown=()=>usable()&&context().canWrite&&receipt?.value.state==='unknown'&&journal.matches(receipt.marker);
  function readIntent(marker,reviewCancellation=false){
    return run(async(t,s)=>{
      if(!await checkAccess(t,reviewCancellation)||!journal.matches(marker))return false;
      const value=await sdk.conversionIntent(marker,{signal:s});
      if(!await checkAccess(t,reviewCancellation)||!journal.matches(marker))return false;
      receipt={marker,value:projectConversionReceipt(value,marker)};
      cancelReview=reviewCancellation&&receipt.value.state==='unknown';return true;
    });
  }
  function recover(){
    const marker=journal.read().marker;
    return usable()&&marker?readIntent(marker):false;
  }
  function confirmCancellation(){
    if(!cancelReview||!ownUnknown())return false;
    const marker=receipt.marker;cancelReview=false;receipt=null;
    return run(async(t,s)=>{
      if(!await checkAccess(t,true)||!journal.matches(marker))return false;
      try{
        const value=await sdk.cancelConversionIntent(marker,{signal:s});
        if(!await checkAccess(t,false)||!journal.matches(marker))return false;
        receipt={marker,value:projectConversionReceipt(value,marker)};return true;
      }catch(error){
        if([401,403,404].includes(error?.status))throw error;
        return await checkAccess(t,false)&&journal.matches(marker);
      }
    });
  }
  return Object.freeze({state,clear,begin,decide,search,match,prepare,confirm,recover,confirmCancellation,
    reviewCancellation(){return ownUnknown()?readIntent(receipt.marker,true):false;},
    backToReceipt(){if(!cancelReview||!ownUnknown())return false;cancelReview=false;return true;},
    edit(){if(!writable()||stage!=='review')return false;stage='editing';review=null;return true;},
    finish(){if(!usable()||!receipt||!['created','cancelled'].includes(receipt.value.state)||!journal.matches(receipt.marker))return false;
      journal.retire(receipt.marker);clear();return true;}
  });
}
