import {logoRecord,logoScope,logoCreationReference,logoCommandFields,logoCommandReference,logoAssetReference,projectAgencyLogoAsset,projectAgencyLogoCreation,projectAgencyLogoLifecycle,projectAgencyLogoCurrent,projectAgencyLogoCommand} from './agency-logo-contract.js';
import {createAgencyLogoTransport,copyAgencyLogoInput} from './agency-logo-transport.js';
const creationKeys=['agencyId','actorId','membershipId','key','settingsVersion','sourceSha256','sourceByteSize'];
/** Scoped Staff transport. No journal, retry, implicit fence or provider operation. */
export function createStaffAgencyLogoSdk({agencyId,actorId,membershipId,current,writable=()=>false,fetchImpl=globalThis.fetch,timeoutMs=5000}={}){
 const scope=logoScope({agencyId,actorId,membershipId});const records=new Set(),prepared=new WeakMap();
 function retire(record){if(!record||record.released)return false;record.bytes?.fill(0);record.bytes=null;record.released=true;records.delete(record);return true;}
 function retireMatching(ref){for(const r of records)if(r.reference&&creationKeys.every(k=>r.reference[k]===ref[k]))retire(r);}
 const transport=createAgencyLogoTransport({agencyId:scope.agencyId,current,writable,fetchImpl,timeoutMs,onRetired:()=>{for(const record of records)retire(record);}});
 const {check,error,request}=transport,copyInput=input=>copyAgencyLogoInput(input,error);
 function project(fn,write=false){try{return fn();}catch{throw error('RESPONSE_INVALID',null,write);}}
 async function creation(input,cancel,options){check(cancel);const ref=logoCreationReference(input,scope),raw=await request('/v1/agency/logo-assets/creation-'+(cancel?'cancel':'outcome'),{write:cancel,ref,body:{sourceSha256:ref.sourceSha256,sourceByteSize:ref.sourceByteSize},signal:options?.signal??null});const out=project(()=>projectAgencyLogoCreation(raw,ref,cancel),cancel);check(cancel,true);if(out.state!=='unknown')retireMatching(ref);return out;}
 async function command(input,mode,options){const write=mode!=='lookup';check(write);const ref=logoCommandReference(input,scope,['publish','retire'].includes(mode)?mode:null),body={assetId:ref.assetId,assetVersion:ref.assetVersion,sha256:ref.sha256};if(mode==='lookup'||mode==='cancel')body.kind=ref.kind;const suffix=mode==='lookup'?'command-outcome':mode==='cancel'?'command-cancel':mode;const raw=await request('/v1/agency/logo-publication/'+suffix,{write,ref,body,signal:options?.signal??null});const out=project(()=>projectAgencyLogoCommand(raw,ref,mode),write);check(write,true);return out;}
 check();return Object.freeze({
  async prepareCreation(input){check(true);if(!logoRecord(input,['key','settingsVersion','bytes']))throw error('INPUT_INVALID');if(records.size>=2)throw error('PREPARATION_LIMIT',409);const copied=copyInput(input.bytes);let record;
   try{const provisional=logoCreationReference({...scope,key:input.key,settingsVersion:input.settingsVersion,sourceSha256:'0'.repeat(64),sourceByteSize:copied.length},scope);record={bytes:copied,reference:null,released:false,busy:false};records.add(record);const digest=await globalThis.crypto.subtle.digest('SHA-256',copied);check(true);if(record.released)throw error('PREPARATION_RETIRED',409);if(!(digest instanceof ArrayBuffer)||digest.byteLength!==32)throw error('UNCONFIRMED');const sourceSha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');const reference=logoCreationReference({...provisional,sourceSha256},scope);record.reference=reference;prepared.set(reference,record);return reference;
   }catch(e){if(record)retire(record);else copied.fill(0);check(true);if(transport.isError(e)||e?.code==='STAFF_AGENCY_LOGO_INVALID')throw e;throw error('PREPARATION_UNAVAILABLE');}
  },
  async register(reference,options){check(true);const record=reference&&typeof reference==='object'?prepared.get(reference):null;if(!record||record.released)throw error('PREPARATION_RETIRED',409);if(record.busy)throw error('PREPARATION_BUSY',409);record.busy=true;const body=Uint8Array.from(record.bytes);
   try{const raw=await request('/v1/agency/logo-assets',{write:true,ref:record.reference,body,binary:true,expected:201,signal:options?.signal??null});if(record.released)throw error('PREPARATION_RETIRED',409,true);const asset=project(()=>projectAgencyLogoAsset(raw,record.reference),true);check(true,true);retire(record);return asset;}finally{body.fill(0);record.busy=false;}
  },
  releaseCreation(reference){return retire(reference&&typeof reference==='object'?prepared.get(reference):null);},
  lookupCreation:(input,options)=>creation(input,false,options),cancelCreation:(input,options)=>creation(input,true,options),
  async readScanLifecycle(input,options){check();const ref=logoAssetReference(input),raw=await request('/v1/agency/logo-assets/'+encodeURIComponent(ref.assetId)+'/scan-lifecycle',{body:{assetVersion:ref.assetVersion,sha256:ref.sha256},signal:options?.signal??null});const out=project(()=>projectAgencyLogoLifecycle(raw,ref));check();return out;},
  async readCurrent(options){check();const raw=await request('/v1/agency/logo-publication',{method:'GET',signal:options?.signal??null});const out=project(()=>projectAgencyLogoCurrent(raw));check();return out;},
  prepareCommand(input){check(true);const ref=Object.freeze({...scope,...logoCommandFields(input)});check(true);return ref;},
  publish:(input,options)=>command(input,'publish',options),retire:(input,options)=>command(input,'retire',options),lookupCommand:(input,options)=>command(input,'lookup',options),cancelCommand:(input,options)=>command(input,'cancel',options),
  dispose(){transport.dispose();},
 });
}
