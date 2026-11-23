import {TemplateSourceBindingError} from './template-source-bindings.js';
import {TemplateSourceAssetError} from './template-source-assets.js';
const object=(properties)=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)});
const uuid={type:'string',format:'uuid'},version={type:'integer',minimum:1,maximum:2147483647},sha={type:'string',pattern:'^[a-f0-9]{64}$'};
const referenceFields={draftId:uuid,templateVersion:version,assetId:uuid,sourceTemplateVersion:version,sourceVersion:version,sha256:sha,rendererProfile:{type:'string',const:'acroform-text-v1'},inspectorVersion:{type:'string',const:'acroform-inspector-v1'}};
const {draftId,templateVersion,assetId,...readFields}=referenceFields;
const asset=object({id:uuid,draftId:uuid,templateVersion:version,version,sha256:sha,byteSize:{type:'integer',minimum:8,maximum:2097152},mediaType:{type:'string',const:'application/pdf'},rendererProfile:referenceFields.rendererProfile,status:{type:'string',const:'quarantined'},scanStatus:{type:'string',const:'pending'},createdAt:{type:'string',format:'date-time'}});
const stage=states=>object({state:{type:'string',enum:states},retryAfterSeconds:{type:['integer','null'],minimum:0,maximum:3600},leaseExpired:{type:'boolean'}});
const inventory=object({profile:referenceFields.rendererProfile,source:object({id:uuid,version,sha256:sha}),pages:{type:'integer',minimum:1,maximum:20},fields:{type:'array',minItems:1,maxItems:100,items:object({name:{type:'string',minLength:1,maxLength:120},type:{type:'string',const:'text'},required:{type:'boolean'},maxLength:{type:['integer','null'],minimum:1},widgets:{type:'integer',minimum:1,maximum:100}})}});
export const templateSourceHttpSchemas=Object.freeze({
 asset,readBody:object(readFields),creationBody:object({sha256:sha,byteSize:{type:'integer',minimum:8,maximum:2097152}}),
 outcome:object({state:{type:'string',enum:['unknown','committed','committed_unavailable','cancelled']},asset:{anyOf:[asset,{type:'null'}]}}),
 lifecycle:object({reference:object(referenceFields),metadataOnly:{type:'boolean',const:true},reviewEligible:{type:'boolean'},scan:stage(['queued','leased','clean','rejected','failed','inconsistent']),profile:stage(['blocked','queued','leased','accepted','rejected','failed','inconsistent']),inventorySha256:{type:['string','null'],pattern:'^[a-f0-9]{64}$'}}),
 inventory:object({reference:object({...referenceFields,inventorySha256:sha}),inventory,byteSize:{type:'integer',minimum:8,maximum:2097152},mediaType:{type:'string',const:'application/pdf'}}),
});
// Translate only the repository's closed error class; never reflect SQL/adapter/parser messages.
export function templateSourceHttpError(error,fail){
 if(!(error instanceof TemplateSourceAssetError))throw error;
 switch(error.code){
  case 'SOURCE_ASSET_INPUT': throw fail(400,'The template source request is invalid.');
  case 'SOURCE_ASSET_DENIED': throw fail(403,'Template source access changed; refresh and retry.');
  case 'SOURCE_ASSET_NOT_FOUND': throw fail(404,'Template source not found.');
  case 'SOURCE_ASSET_STALE': throw fail(412,'The selected template version or source reference changed.');
  case 'SOURCE_ASSET_CONFLICT': throw fail(409,'This creation nonce belongs to a different source request.');
  case 'SOURCE_ASSET_CANCELLED': throw fail(409,'This source creation was cancelled; do not retry its upload.');
  case 'SOURCE_ASSET_NOT_CLEAN': throw fail(409,'The exact source is not eligible for inventory review.');
  case 'SOURCE_ASSET_UNAVAILABLE': throw fail(409,'The committed source bytes are unavailable or no longer match.');
  case 'SOURCE_ASSET_QUOTA_HISTORY': throw fail(409,'The local source history admission limit was reached.');
  case 'SOURCE_ASSET_QUOTA_ASSETS': throw fail(409,'The local source asset admission limit was reached.');
  case 'SOURCE_ASSET_QUOTA_BYTES': throw fail(409,'The local source byte admission limit was reached.');
  case 'SOURCE_ASSET_FENCE_QUOTA_ACTOR': throw fail(409,'The local actor cancellation admission limit was reached; preserve this unresolved intent.');
  case 'SOURCE_ASSET_FENCE_QUOTA_AGENCY': throw fail(409,'The local agency cancellation admission limit was reached; preserve this unresolved intent.');
  case 'SOURCE_ASSET_COMMIT_UNCERTAIN': throw fail(503,'The transaction result is uncertain. Check the source creation outcome before retrying an upload.');
  case 'SOURCE_ASSET_CLEANUP_PENDING': throw fail(503,'Private source cleanup could not be confirmed. Preserve the intent and check its outcome.');
  case 'SOURCE_ASSET_FAILED': throw fail(503,'The template source operation could not be completed.');
  case 'SOURCE_ASSET_ISOLATION': throw fail(503,'The template source transaction isolation is unavailable.');
  default: throw fail(503,'The template source operation could not be completed.');
 }
}

// Reuse the reviewed application mapping schema for input and immutable binding snapshots.
export function templateBindingHttpSchemas(mappingSchema){
 const reference=templateSourceHttpSchemas.inventory.properties.reference;
 const {draftId,templateVersion,...inputReference}=reference.properties;
 const mappings={type:'array',maxItems:100,items:mappingSchema};
 const binding=object({id:uuid,templateVersion:version,reference,fieldMappings:mappings,bindingSha256:sha});
 return Object.freeze({body:object({reference:object(inputReference),mappings}),
  result:{anyOf:[object({state:{type:'string',const:'committed'},binding}),object({state:{type:'string',const:'committed_unavailable'}})]},
  outcome:{anyOf:[object({state:{type:'string',enum:['unknown','cancelled','committed_unavailable']}}),object({state:{type:'string',const:'committed'},bindingId:uuid,templateVersion:version,bindingSha256:sha})]},
 });
}

export function templateBindingHttpError(error,fail){
 if(!(error instanceof TemplateSourceBindingError))throw error;
 switch(error.code){
  case 'SOURCE_BINDING_INPUT': throw fail(400,'The template binding request is invalid.');
  case 'SOURCE_BINDING_MAPPING': throw fail(422,'Mappings must match the reviewed source fields, required fields and allowed sources.');
  case 'SOURCE_BINDING_DENIED': throw fail(403,'Template binding access changed; refresh and retry.');
  case 'SOURCE_BINDING_NOT_FOUND': throw fail(404,'Template source or draft not found.');
  case 'SOURCE_BINDING_STALE': throw fail(412,'The selected template version or reviewed source changed.');
  case 'SOURCE_BINDING_CONFLICT': throw fail(409,'This binding nonce belongs to a different command.');
  case 'SOURCE_BINDING_CANCELLED': throw fail(409,'This binding intent was cancelled; do not submit it again.');
  case 'SOURCE_BINDING_NOT_CLEAN': throw fail(409,'The exact source is not eligible for binding.');
  case 'SOURCE_BINDING_UNAVAILABLE': throw fail(409,'The source bytes are unavailable or no longer match.');
  case 'SOURCE_BINDING_QUOTA_HISTORY': throw fail(409,'The local binding history admission limit was reached.');
  case 'SOURCE_BINDING_QUOTA_AGENCY': throw fail(409,'The local agency binding admission limit was reached.');
  case 'SOURCE_BINDING_INTENT_QUOTA_ACTOR': throw fail(409,'The local actor binding intent limit was reached; preserve this unresolved intent.');
  case 'SOURCE_BINDING_INTENT_QUOTA_AGENCY': throw fail(409,'The local agency binding intent limit was reached; preserve this unresolved intent.');
  case 'SOURCE_BINDING_COMMIT_UNCERTAIN': throw fail(503,'The transaction result is uncertain. Check the binding outcome before submitting again.');
  case 'SOURCE_BINDING_ISOLATION': throw fail(503,'The template binding transaction isolation is unavailable.');
  case 'SOURCE_BINDING_FAILED': throw fail(503,'The template binding operation could not be completed.');
  default: throw fail(503,'The template binding operation could not be completed.');
 }
}
