const invalid=()=>Object.assign(Error('The historical document content could not be verified.'),{code:'STAFF_DOCUMENT_HISTORY_CONTENT_INVALID'});
const unconfirmed=()=>Object.assign(Error('The historical document content could not be confirmed.'),{code:'STAFF_DOCUMENT_HISTORY_CONTENT_UNCONFIRMED'});
const aborted=()=>Object.assign(Error('The historical document content request was aborted.'),{code:'STAFF_DOCUMENT_HISTORY_CONTENT_ABORTED'});
export function historicalDocumentAttachment(fileName){
 const name=fileName.replace(/\/+$/,'').split('/').at(-1).replace(/[\u0000-\u001f\u007f"\\]/g,'_')||'document-version';
 const fallback=name.replace(/[^\x20-\x7e]/g,'_'),encoded=encodeURIComponent(name).replace(/[!'()*]/g,c=>`%${c.charCodeAt(0).toString(16).toUpperCase()}`);
 return Object.freeze({fileName:name,header:`attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`});
}
// Internal transport: the owning history SDK projects/captures its closed snapshot
// before lazy import. The same read lease guards every asynchronous boundary.
export async function downloadHistoricalDocumentContent({agencyId,claimId,documentId,reference,signal,check,fetchImpl}){
 let response=null,reader=null,buffer=null,finished=false,cancelPromise=null;
 const cancelReader=()=>{if(!reader)return Promise.resolve();if(!cancelPromise)cancelPromise=(async()=>{try{await reader.cancel();}catch{}})();return cancelPromise;};
 const onAbort=()=>{void cancelReader();};
 const active=()=>{check();if(signal?.aborted)throw aborted();};
 try{
  active();const attachment=historicalDocumentAttachment(reference.fileName),url='/v1/claims/'+claimId+'/documents/'+documentId+'/versions/'+reference.id+'/content';
  try{response=await fetchImpl(url,{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{accept:reference.mediaType,'x-ocs-agency-id':agencyId},...(signal===null?{}:{signal})});}catch{active();throw unconfirmed();}active();
  if(response?.status!==200){if(!Number.isInteger(response?.status)||response.status<400||response.status>599)throw invalid();throw Object.assign(Error('The historical document content request was rejected.'),{status:response.status,code:'STAFF_DOCUMENT_HISTORY_CONTENT_REJECTED'});}
  let header;try{header=name=>response.headers.get(name);const vary=String(header('vary')??'').toLowerCase().split(',').map(v=>v.trim());
   if(response.redirected===true||header('content-type')!==reference.mediaType||header('content-length')!==String(reference.byteSize)||header('etag')!=='"'+reference.id+'"'||header('content-disposition')!==attachment.header||header('cache-control')!=='private, no-store'||header('pragma')!=='no-cache'||header('x-content-type-options')!=='nosniff'||!vary.includes('cookie')||!vary.includes('x-ocs-agency-id'))throw invalid();
  }catch{active();throw invalid();}active();
  try{reader=response.body.getReader();if(!reader||!['read','cancel','releaseLock'].every(k=>typeof reader[k]==='function'))throw invalid();}catch{active();throw invalid();}
  signal?.addEventListener('abort',onAbort,{once:true});active();buffer=new Uint8Array(reference.byteSize);let offset=0;
  while(true){active();let part;try{part=await reader.read();}catch{active();throw unconfirmed();}active();if(!part||typeof part.done!=='boolean')throw invalid();if(part.done)break;if(!(part.value instanceof Uint8Array)||part.value.byteLength===0||part.value.byteLength>buffer.byteLength-offset)throw invalid();buffer.set(part.value,offset);offset+=part.value.byteLength;}
  if(offset!==reference.byteSize)throw invalid();active();const blob=new Blob([buffer],{type:reference.mediaType});active();if(blob.size!==reference.byteSize)throw invalid();
  const result=Object.freeze({claimId,documentId,artifactId:reference.id,fileName:attachment.fileName,mediaType:reference.mediaType,byteSize:reference.byteSize,blob});active();finished=true;return result;
 }catch(error){active();if(error?.code==='STAFF_DOCUMENT_HISTORY_CONTENT_INVALID'||error?.code==='STAFF_DOCUMENT_HISTORY_CONTENT_UNCONFIRMED'||error?.code==='STAFF_DOCUMENT_HISTORY_CONTENT_REJECTED')throw error;throw invalid();}finally{
  try{signal?.removeEventListener('abort',onAbort);}catch{}
  if(!finished){if(reader)await cancelReader();else{try{await response?.body?.cancel?.();}catch{}}}
  if(reader)try{reader.releaseLock();}catch{}
  buffer?.fill(0);
 }
}
