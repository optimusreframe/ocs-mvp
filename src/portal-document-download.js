export async function completePortalDocumentDownload(response,{fileName,download,redact,isCurrent=()=>true,authorize}){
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
  if(authorize){
    try{if(!await authorize()||!isCurrent())return {status:'stale'};}
    catch(error){if(isCurrent())redact(error);if([401,403,404,409].includes(error.status))return {status:'denied'};throw error;}
  }
  await download(blob,fileName);
  return {status:'downloaded'};
}
