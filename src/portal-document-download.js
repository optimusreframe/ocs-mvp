export async function completePortalDocumentDownload(response,{fileName,download,redact,isCurrent=()=>true}){
  if(!response?.ok){
    const error=Object.assign(new Error(`API local respondió ${response?.status??'sin respuesta'}.`),{status:response?.status});
    if([401,403,404].includes(response?.status)){
      if(isCurrent())redact(error);
      return {status:'denied'};
    }
    throw error;
  }
  if(!isCurrent())return {status:'stale'};
  const blob=await response.blob();
  if(!isCurrent())return {status:'stale'};
  await download(blob,fileName);
  return {status:'downloaded'};
}
