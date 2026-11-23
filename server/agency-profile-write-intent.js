import {createAgencyDraftWriteIntentEngine} from './agency-draft-write-intent.js';
const engine=createAgencyDraftWriteIntentEngine('agencyProfile');
export const agencyProfileWriteKind=engine.kindForOperation,readAgencyProfileWriteIntent=engine.read,sealAgencyProfileWriteIntent=engine.seal;
export function createAgencyProfileWriteIntentResolver({validateAgencyProfileReplay,...dependencies}){
 const resolve=engine.createResolver({...dependencies,validateAgencyDraftReplay:validateAgencyProfileReplay});
 return async(request,{version},cancel=false)=>{const out=await resolve(request,{kind:'update',targetId:request.actor.agencyId,version},cancel);return{version:out.version,state:out.state};};
}
export function agencyProfileWriteSchemas(object){
 const version={type:'integer',minimum:1,maximum:2147483647};return{input:object({version},['version']),response:object({version,state:{type:'string',enum:['unknown','legacy','committed','cancelled']}},['version','state']),headers:{type:'object',properties:{'idempotency-key':{type:'string',minLength:16,maxLength:128}},required:['idempotency-key']}};
}
