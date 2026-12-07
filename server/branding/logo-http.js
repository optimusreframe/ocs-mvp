import {AgencyLogoAssetError} from './logo-assets.js';
const object=properties=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)});
const uuid={type:'string',format:'uuid'},version={type:'integer',minimum:1,maximum:2147483647},sha={type:'string',pattern:'^[a-f0-9]{64}$'},bytes={type:'integer',minimum:1,maximum:262144};
const asset=object({id:uuid,version,settingsVersion:version,sha256:sha,byteSize:bytes,width:{type:'integer',minimum:1,maximum:1024},height:{type:'integer',minimum:1,maximum:1024},mediaType:{type:'string',const:'image/png'},profile:{type:'string',const:'ocs-agency-logo-static-png-v1'},status:{type:'string',const:'quarantined'},scanStatus:{type:'string',const:'pending'},createdAt:{type:'string',format:'date-time'}});
export const agencyLogoHttpSchemas=Object.freeze({
 asset,creationBody:object({sourceSha256:sha,sourceByteSize:bytes}),
 outcome:object({state:{type:'string',enum:['unknown','committed','committed_unavailable','cancelled']},asset:{anyOf:[asset,{type:'null'}]}}),
 lifecycleBody:object({assetVersion:version,sha256:sha}),
 lifecycle:object({reference:object({assetId:uuid,assetVersion:version,sha256:sha}),metadataOnly:{type:'boolean',const:true},publicationAllowed:{type:'boolean',const:false},reviewEligible:{type:'boolean'},scan:object({state:{type:'string',enum:['queued','leased','clean','rejected','failed','inconsistent']},attempts:{type:'integer',minimum:0,maximum:5},retryAfterSeconds:{type:['integer','null'],minimum:0,maximum:3600},leaseExpired:{type:'boolean'}})}),
});
const uuidPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export function agencyLogoCreationHttpReference(headers,fail){
 const raw=headers['if-match'],match=typeof raw==='string'&&/^"([1-9][0-9]{0,9})"$/.exec(raw);
 if(!match||Number(match[1])>2147483647)throw fail(400,'A quoted positive agency settings version is required.');
 const key=headers['idempotency-key'];if(typeof key!=='string'||!uuidPattern.test(key))throw fail(400,'A UUID Idempotency-Key is required for logo creation recovery.');
 return{key,settingsVersion:Number(match[1])};
}
// Never reflect parser, SQL, adapter or worker text into the HTTP problem detail.
export function agencyLogoHttpError(error,fail){
 if(!(error instanceof AgencyLogoAssetError))throw error;
 const mapping={
  LOGO_ASSET_INPUT:[400,'The logo request is invalid.'],
  LOGO_ASSET_DENIED:[403,'Logo access changed; refresh before continuing.'],
  LOGO_ASSET_NOT_FOUND:[404,'Logo asset not found.'],
  LOGO_ASSET_STALE:[412,'The agency settings or exact logo reference changed.'],
  LOGO_ASSET_CONFLICT:[409,'This creation nonce belongs to a different logo request.'],
  LOGO_ASSET_CANCELLED:[409,'This logo creation was cancelled; do not retry its upload.'],
  LOGO_ASSET_UNAVAILABLE:[409,'The committed logo bytes are unavailable or no longer match.'],
  LOGO_ASSET_QUOTA_ASSETS:[409,'The logo history admission limit was reached.'],
  LOGO_ASSET_QUOTA_ACTOR:[409,'The actor cancellation admission limit was reached; preserve this intent.'],
  LOGO_ASSET_QUOTA_AGENCY:[409,'The agency cancellation admission limit was reached; preserve this intent.'],
  LOGO_ASSET_IMAGE_INVALID:[422,'Use a supported static PNG within the logo limits.'],
  LOGO_ASSET_IMAGE_UNAVAILABLE:[503,'Logo image processing is unavailable. Preserve the intent.'],
  LOGO_ASSET_OUTCOME_UNCERTAIN:[503,'The transaction result is uncertain. Check the exact creation outcome before deciding a retry.'],
  LOGO_ASSET_CLEANUP_PENDING:[503,'Private cleanup could not be confirmed. Preserve the intent and check its outcome.'],
 };
 const[status,detail]=Object.hasOwn(mapping,error.code)?mapping[error.code]:[503,'The logo operation could not be completed.'];throw fail(status,detail);
}
