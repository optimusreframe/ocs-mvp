import {createTemplateSourceJournal,createTemplateSourceBarrier,recoverTemplateSourceIntent} from './template-source-journal.js';
import {sourceRecord,checkedSourceUpload,sourceCreationReference,sourceBindingIntent,sourceReadReference,projectSourceAsset,projectSourceCreationOutcome,projectSourceLifecycle,projectSourceInventory,sourceBindingCommand,projectSourceBinding,projectSourceBindingOutcome} from './template-source-command.js';
export function createTemplateSourceWorkspace({request,agencyId}){
 const call=async(path,options,status=200)=>{if(!options.binary&&new TextEncoder().encode(JSON.stringify(options.body)).byteLength>65536)throw TypeError('Template source request exceeds its JSON bound.');const result=await request(path,options);if(result.response.status!==status)throw Error('Unexpected template source response status.');return result;};
 const base=r=>`/v1/agency/document-template-drafts/${r.draftId}`;
 async function creation(input,cancel){const r=sourceCreationReference(input),{body}=await call(base(r)+'/sources/creation-'+(cancel?'cancel':'outcome'),{method:'POST',version:r.templateVersion,idempotencyKey:r.key,body:{sha256:r.sha256,byteSize:r.byteSize}});return projectSourceCreationOutcome(body,r,{cancel});}
 async function bindingIntent(input,cancel){const r=sourceBindingIntent(input),{body}=await call(base(r)+'/source-bindings/'+(cancel?'cancel':'outcome'),{method:'POST',version:r.templateVersion,idempotencyKey:r.key,body:{}});return projectSourceBindingOutcome(body,r,{cancel});}
 const workspace=Object.freeze({
  sourceRecovery({getContext,getStorage=()=>globalThis.sessionStorage}={}){
   if(typeof getContext!=='function'||typeof getStorage!=='function')throw TypeError('Verified source recovery context required.');
   const journal=createTemplateSourceJournal({getContext:()=>{const auth=getContext();return auth?.selectedAgency?.agencyId?.toLowerCase()===agencyId.toLowerCase()?auth:null;},getStorage});
   async function send(marker,input,kind){const s=journal.read();if(s.error||!journal.matches(marker)||marker.kind!==kind||!s.current())throw Error('Template source context changed.');if(kind==='intake'&&!sourceRecord(input,['reference','bytes']))throw TypeError('Invalid template source upload.');const c=kind==='intake'?sourceCreationReference(input.reference):sourceBindingCommand(input),r=kind==='intake'?c:{...c.reference,key:c.key};if(!['key','draftId','templateVersion',...(kind==='intake'?['sha256','byteSize']:[])].every(k=>r[k]===marker[k]))throw Error('Template source intent changed.');const current=()=>s.current()&&journal.matches(marker),result=await(kind==='intake'?workspace.uploadSource(input,{current}):workspace.bindSource(input));if(!current())throw Error('Template source context changed.');return result;}
   return Object.freeze({journal,barrier:createTemplateSourceBarrier(journal),lookup:marker=>recoverTemplateSourceIntent({workspace,journal,marker}),cancel:marker=>recoverTemplateSourceIntent({workspace,journal,marker,cancel:true}),upload:(marker,input)=>send(marker,input,'intake'),bind:(marker,input)=>send(marker,input,'binding')});
  },
  async uploadSource(input,options){const current=options?.current??(()=>true),c=await checkedSourceUpload(input,{current});if(!current())throw Error('Template source context changed.');const {body}=await call(base(c.reference)+'/sources',{method:'POST',version:c.reference.templateVersion,idempotencyKey:c.reference.key,binary:true,body:c.bytes},201);return projectSourceAsset(body,c.reference);},
  sourceCreationOutcome:input=>creation(input,false),cancelSourceCreation:input=>creation(input,true),
  sourceBindingOutcome:input=>bindingIntent(input,false),cancelSourceBinding:input=>bindingIntent(input,true),
  async bindSource(input){const c=sourceBindingCommand(input),{draftId,templateVersion,...reference}=c.reference,{body}=await call(base(c.reference)+'/source-bindings',{method:'POST',version:templateVersion,idempotencyKey:c.key,body:{reference,mappings:c.mappings}});return projectSourceBinding(body,c);},
  async sourceInventory(input){const r=sourceReadReference(input),{draftId,templateVersion,assetId,...refs}=r,{body}=await call(base(r)+`/sources/${assetId}/inventory`,{method:'POST',version:templateVersion,body:refs});return projectSourceInventory(body,r);},
  async sourceLifecycle(input){const r=sourceReadReference(input),{draftId,templateVersion,assetId,...refs}=r,{body}=await call(base(r)+`/sources/${assetId}/lifecycle`,{method:'POST',version:templateVersion,body:refs});return projectSourceLifecycle(body,r);},
 });
 return workspace;
}

export async function readTemplateSourceResponse(response){
 const h=response.headers;if(h?.get?.('content-type')?.split(';')[0].trim()!=='application/json'||h.get('x-content-type-options')!=='nosniff'||!/(?:^|,)\s*private\s*(?:,|$)/i.test(h.get('cache-control')??'')||!/(?:^|,)\s*no-store\s*(?:,|$)/i.test(h.get('cache-control')??'')||typeof response.body?.getReader!=='function')throw Error('Unverified private template source response.');
 const reader=response.body.getReader(),chunks=[];let length=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;if(!(value instanceof Uint8Array)||(length+=value.byteLength)>65536)throw Error('Template source response exceeds its bound.');chunks.push(value)}const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
 catch(error){try{await reader.cancel()}catch{}throw error;}finally{reader.releaseLock();}
}
