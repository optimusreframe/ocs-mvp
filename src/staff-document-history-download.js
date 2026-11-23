const blank=()=>({artifactId:null,busy:false,message:''});
export function createStaffDocumentHistoryDownload({client,claimId,current,onChange=()=>{},onDenied=()=>{},onUnavailable=async()=>{},getDocument=()=>globalThis.document,getUrlApi=()=>globalThis.URL,setTimer=(fn,n)=>globalThis.setTimeout(fn,n),clearTimer=id=>globalThis.clearTimeout(id)}={}){
 let disposed=false,epoch=0,state=blank(),abort=null,owned=null,timer=null;
 const live=()=>{try{return !disposed&&current()===true;}catch{return false;}};
 function release(){if(timer!==null){try{clearTimer(timer);}catch{}timer=null;}if(owned){const saved=owned;owned=null;try{saved.api.revokeObjectURL(saved.url);}catch{}}}
 function reset(){epoch++;abort?.abort();abort=null;release();state=blank();}
 const emit=()=>{if(!disposed)onChange();};
 const view=()=>{if(!live())reset();return Object.freeze({...state});};
 async function download(documentId,reference,scope){
  if(!live()||state.busy||typeof scope!=='function'||scope()!==true)return false;
  release();const token=++epoch,target=reference.id,doc=getDocument(),controller=new AbortController();abort=controller;state={artifactId:target,busy:true,message:''};emit();
  const active=()=>live()&&token===epoch&&scope()===true&&!controller.signal.aborted&&getDocument()===doc;
  try{
   const sdk=await client.documentHistory({current:active});if(!active())return false;
   const result=await sdk.downloadArtifact(claimId,documentId,reference,{signal:controller.signal});if(!active())return false;
   if(!result||result.claimId!==claimId||result.documentId!==documentId||result.artifactId!==target||result.mediaType!==reference.mediaType||result.byteSize!==reference.byteSize||!(result.blob instanceof Blob)||result.blob.size!==reference.byteSize||result.blob.type!==reference.mediaType||typeof result.fileName!=='string'||!result.fileName||result.fileName.length>255||/[\u0000-\u001f\u007f\\/]/.test(result.fileName))throw Error('Unverified download result.');
   if(!doc?.body?.append||doc.body.isConnected===false||typeof doc.createElement!=='function')throw Error('Download surface is unavailable.');
   const api=getUrlApi();if(typeof api?.createObjectURL!=='function'||typeof api?.revokeObjectURL!=='function')throw Error('Download URL is unavailable.');
   if(!active())return false;const url=api.createObjectURL(result.blob);owned={api,url};if(typeof url!=='string'||!url.startsWith('blob:'))throw Error('Invalid local URL.');if(!active()){release();return false;}
   const link=doc.createElement('a');link.href=url;link.download=result.fileName;link.rel='noopener';
   try{if(!active())return false;doc.body.append(link);if(!active())return false;link.click();if(!active())return false;}finally{link.remove();}
   state.message='handed';const resource=owned;timer=setTimer(()=>{if(owned===resource){timer=null;release();}},1000);return true;
  }catch(error){
   if(!active())return false;release();
   if([401,403].includes(error?.status)){state.message='denied';onDenied(error);}
   else if(error?.status===404){state.message='unavailable';await onUnavailable(active);}
   else state.message=error?.status===409?'integrity':error?.code==='STAFF_DOCUMENT_HISTORY_CONTENT_ABORTED'?'cancelled':'failed';
   return false;
  }finally{if(token===epoch){abort=null;if(!live()||scope()!==true){reset();}else state.busy=false;emit();}}
 }
 return Object.freeze({view,download,reset,cancel(){if(!state.busy)return false;const id=state.artifactId;reset();state={artifactId:id,busy:false,message:'cancelled'};emit();return true;},dispose(){reset();disposed=true;}});
}
