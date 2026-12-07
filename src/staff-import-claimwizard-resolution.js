const changed=()=>Object.assign(Error('The reviewed conversion changed.'),{status:412});
const later=(target,origin)=>target.snapshotGeneration>origin.snapshotGeneration||
  target.snapshotGeneration===origin.snapshotGeneration&&target.checkpointVersion>origin.checkpointVersion;
const eligible=(target,origin)=>target.source==='ClaimWizard'&&target.id!==origin.id&&target.conversion?.status==='applied'
  &&target.conversion.batchId!==origin.conversion?.batchId&&later(target,origin);

function reviewedRowLink({sdk,context,run,checkAccess,pending,complete,mayVerify=()=>true,sourceReference,verifySource,readReceipt,writeReceipt,readTargetStatus}){
  let owner=null,ref=null,receipt=null,target=null,targetStatus=null,stage='',note='',pages=[],next=null,candidates=[];
  function clear(){owner=ref=receipt=target=targetStatus=null;stage=note='';pages=[];next=null;candidates=[];}
  const available=()=>{const c=context();return c.current&&c.ready&&c.panel===owner;};
  const mutable=()=>available()&&context().canWrite&&receipt?.state===pending&&mayVerify(receipt);
  const allowed=async(t,write)=>await checkAccess(t,write)&&!!owner&&context().panel===owner;
  function state(){
    if(!available()||!receipt)return null;
    return {ref,receipt,stage,note,target,targetStatus,canWrite:context().canWrite&&mayVerify(receipt),candidates:[...candidates],more:!!next,previous:pages.length>1};
  }
  async function read(t,s,write=false){
    if(!await allowed(t,write))return false;
    const value=await readReceipt(ref,{signal:s});
    if(!await allowed(t,write))return false;
    if(value.state===complete&&!later({snapshotGeneration:value.targetSnapshotGeneration,checkpointVersion:value.targetCheckpointVersion},owner.row))throw changed();
    receipt=value;
    if(value.state===complete||!mayVerify(value)){stage='receipt';target=null;candidates=[];pages=[];next=null;}
    return true;
  }
  function open(row){
    const c=context(),panel=c.panel;
    if(!c.current||!c.ready||!panel)return false;
    const value=sourceReference(panel,row);if(!value)return false;
    clear();owner=panel;ref=Object.freeze(value);
    stage='receipt';return run((t,s)=>read(t,s));
  }
  function inspectTarget(){
    if(!available()||!readTargetStatus||receipt?.state!==complete)return false;
    targetStatus=null;stage='loadingStatus';
    return run(async(t,s)=>{
      if(!await allowed(t,false))return false;
      try{
        const value=await readTargetStatus(receipt,{signal:s});
        if(!await allowed(t,false))return false;
        targetStatus=value;stage='targetStatus';return true;
      }catch(e){
        if([401,403].includes(e?.status))throw e;
        if(!await allowed(t,false))return false;
        stage='targetError';return false;
      }
    });
  }
  function returnToReceipt(){
    if(!owner||!['targetStatus','loadingStatus','targetError'].includes(stage))return false;
    const original=receipt;targetStatus=null;stage='returning';
    return run(async(t,s)=>{
      if(!await read(t,s))return false;
      if(Object.keys(original).some(key=>original[key]!==receipt[key]))throw changed();
      return true;
    });
  }
  function refresh(){
    if(!available()||!ref)return false;
    return run(async(t,s)=>{if(!await read(t,s))return false;
      if(receipt.state===pending){stage='receipt';target=null;candidates=[];pages=[];next=null;note='';}
      return true;});
  }
  function targets(direction='first'){
    if(!mutable()||!['first','next','previous'].includes(direction)||direction==='next'&&!next||direction==='previous'&&pages.length<2)return false;
    const cursor=direction==='next'?next:direction==='previous'?pages.at(-2).cursor:null;
    const prior=direction==='next'?pages:direction==='previous'?pages.slice(0,-2):[];
    return run(async(t,s)=>{
      if(!await read(t,s,true)||receipt.state!==pending||!mayVerify(receipt))return false;
      const page=await sdk.listClaimWizardProposals({cursor,signal:s});
      if(!await allowed(t,true))return false;
      const known=new Set(prior.flatMap(entry=>entry.ids));
      if(page.items.some(row=>known.has(row.id))||page.nextCursor&&(page.nextCursor===cursor||prior.some(p=>p.cursor===page.nextCursor)))throw changed();
      pages=[...prior,{cursor,ids:page.items.map(row=>row.id)}];next=page.nextCursor;target=null;note='';
      candidates=page.items.filter(row=>eligible(row,owner.row));stage='targets';return true;
    });
  }
  async function verify(t,s,choice){
    if(!await read(t,s,true)||receipt.state!==pending||!mayVerify(receipt))return false;
    const [verified,page]=await Promise.all([verifySource(owner,ref,s),sdk.listClaimWizardProposals({cursor:pages.at(-1).cursor,signal:s})]);
    if(!await allowed(t,true))return false;
    const fresh=page.items.find(r=>r.id===choice.id);
    if(!verified||!fresh||!eligible(fresh,owner.row)||fresh.snapshotGeneration!==choice.snapshotGeneration||fresh.checkpointVersion!==choice.checkpointVersion
      ||fresh.conversion.batchId!==choice.conversion.batchId||fresh.conversion.version!==choice.conversion.version)throw changed();
    return true;
  }
  function prepare(choice){
    if(!mutable()||stage!=='targets'||!candidates.includes(choice))return false;
    return run(async(t,s)=>{if(!await verify(t,s,choice))return false;target=choice;stage='review';return true;});
  }
  function confirm(){
    if(!mutable()||stage!=='review'||!target)return false;
    const choice=target;
    return run(async(t,s)=>{
      if(!await verify(t,s,choice))return false;
      const body={targetProposalId:choice.id,targetBatchId:choice.conversion.batchId,targetBatchVersion:choice.conversion.version};
      target=null;stage='receipt';candidates=[];pages=[];next=null;
      let rejected=false;
      try{await writeReceipt(ref,body,{signal:s});}
      catch(e){if([401,403,404].includes(e?.status))throw e;rejected=[400,409,412,422].includes(e?.status);}
      if(!await read(t,s))return false;
      if(receipt.state===complete){
        const matches=receipt.targetProposalId===body.targetProposalId&&receipt.targetBatchId===body.targetBatchId
          &&receipt.targetBatchVersion===body.targetBatchVersion;
        if(matches&&(receipt.targetCheckpointVersion!==choice.checkpointVersion||receipt.targetSnapshotGeneration!==choice.snapshotGeneration))throw changed();
        note=matches?'':'other';
      }else{stage=rejected?'receipt':'uncertain';note=rejected?'rejected':'uncertain';}
      return true;
    });
  }
  return Object.freeze({open,refresh,prepare,confirm,targets,inspectTarget,returnToReceipt,state,clear,get loadingTarget(){return stage==='loadingStatus';},get rowNumber(){return ref?.rowNumber??null;},
    edit(){if(!mutable()||stage!=='review')return false;target=null;stage='targets';return true;}});
}


export function claimWizardRowResolution(options){
  const {sdk}=options;
  return reviewedRowLink({...options,pending:'unresolved',complete:'resolved',readReceipt:sdk.readResolution,writeReceipt:sdk.resolveRow,
    sourceReference(panel,row){
      if(panel.value.evidence!=='captured'||panel.filter==='included'||!panel.value.rows.includes(row)||row.included)return null;
      return {proposalId:panel.value.proposalId,batchId:panel.value.batchId,rowNumber:row.rowNumber};
    },
    async verifySource(panel,ref,signal){
      const source=await sdk.readClaimWizardReconciliation({proposal:panel.row,signal}),row=source.rows[ref.rowNumber-1];
      return source.evidence==='captured'&&row?.included===false&&row.status===panel.value.rows[ref.rowNumber-1].status;
    }});
}
export function claimWizardExceptionCorrection(options){
  const {sdk}=options;
  return reviewedRowLink({...options,pending:'pending',complete:'corrected',mayVerify:receipt=>receipt.pendingReason==='awaiting_verification',readReceipt:sdk.readCorrection,writeReceipt:sdk.correctException,readTargetStatus:sdk.readCorrectionTargetStatus,
    sourceReference(panel,row){
      if(!panel.value.items.includes(row)||row.state!=='recorded')return null;
      return {proposalId:panel.row.id,rowNumber:row.rowNumber};
    },
    async verifySource(panel,ref,signal){
      const expected=panel.value.items.find(r=>r.rowNumber===ref.rowNumber);
      const fresh=await sdk.readRowException(ref.proposalId,ref.rowNumber,{signal});
      return Object.keys(expected).every(k=>fresh[k]===expected[k]);
    }});
}
