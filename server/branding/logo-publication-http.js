import {AgencyLogoPublicationError} from './logo-publication.js';
import {agencyLogoCreationHttpReference} from './logo-http.js';
const object=properties=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)});
const uuid={type:'string',format:'uuid'},version={type:'integer',minimum:1,maximum:2147483647},revision={type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER},sha={type:'string',pattern:'^[a-f0-9]{64}$'},nil={type:'null'};
const asset=object({id:uuid,version,sha256:sha});
const flags={metadataOnly:{type:'boolean',const:true},availabilityVerified:{type:'boolean',const:false}};
const current={oneOf:[object({settingsVersion:version,revision:{type:'integer',const:0},state:{type:'string',const:'none'},asset:nil,...flags}),object({settingsVersion:version,revision:{...revision,minimum:1},state:{type:'string',const:'published'},asset,...flags}),object({settingsVersion:version,revision:{...revision,minimum:1},state:{type:'string',const:'retired'},asset:nil,...flags})]};
const kinds={type:'string',enum:['publish','retire']},ref={assetId:uuid,assetVersion:version,sha256:sha};
const outcome={oneOf:[object({state:{type:'string',const:'unknown'},effectApplied:nil,resultRevision:nil,resultSettingsVersion:nil}),object({state:{type:'string',const:'cancelled'},effectApplied:{type:'boolean',const:false},resultRevision:nil,resultSettingsVersion:nil}),object({state:{type:'string',const:'committed'},effectApplied:{type:'boolean'},resultRevision:revision,resultSettingsVersion:version})]};
export const agencyLogoPublicationHttpSchemas=Object.freeze({current,commandBody:object(ref),lookupBody:object({kind:kinds,...ref}),response:object({reference:object({kind:kinds,settingsVersion:version,...ref}),outcome,current})});
export function agencyLogoCommandHttpReference(headers,fail){return agencyLogoCreationHttpReference(headers,status=>fail(status,'A quoted positive settings version and UUID Idempotency-Key are required for exact logo command recovery.'));}
export function agencyLogoPublicationHttpError(error,fail){
 if(!(error instanceof AgencyLogoPublicationError))throw error;
 const mapping={
  LOGO_PUBLICATION_INPUT:[400,'The logo command reference is invalid.'],
  LOGO_PUBLICATION_DENIED:[403,'Logo administration access changed; refresh before continuing.'],
  LOGO_PUBLICATION_NOT_FOUND:[404,'Logo asset not found.'],
  LOGO_PUBLICATION_STALE_SETTINGS:[412,'The agency settings version changed.'],
  LOGO_PUBLICATION_STALE_ASSET:[412,'The exact logo asset reference changed.'],
  LOGO_PUBLICATION_CONFLICT:[409,'This command nonce belongs to a different exact reference.'],
  LOGO_PUBLICATION_CANCELLED:[409,'This logo command was cancelled; do not retry it.'],
  LOGO_PUBLICATION_NOT_CURRENT:[409,'This is no longer the currently published logo.'],
  LOGO_PUBLICATION_NOT_CLEAN:[409,'The exact logo has no coherent clean scan attestation.'],
  LOGO_PUBLICATION_UNAVAILABLE:[409,'The exact logo bytes could not be verified for publication.'],
  LOGO_PUBLICATION_QUOTA_ACTOR:[409,'The actor command admission limit was reached; preserve the intent.'],
  LOGO_PUBLICATION_QUOTA_AGENCY:[409,'The agency command admission limit was reached; preserve the intent.'],
  LOGO_PUBLICATION_OUTCOME_UNCERTAIN:[503,'The transaction result is uncertain. Check this exact command outcome before deciding a replay.'],
 };
 const[status,detail]=Object.hasOwn(mapping,error.code)?mapping[error.code]:[503,'The logo publication operation could not be completed.'];throw fail(status,detail);
}
