import {logoRecord} from './agency-logo-contract.js';
import {clientAssetId} from './staff-client-asset-sdk.js';
import {createAgencyLogoTransport} from './agency-logo-transport.js';
export function projectAgencyLogoContext(raw,agencyId,membershipId){
 if(!logoRecord(raw,['agencyId','actorId','membershipId','role'])||!['agencyId','actorId','membershipId'].every(k=>clientAssetId(raw[k]))||raw.role!=='agency_admin')throw Object.assign(Error('The logo context response could not be verified.'),{code:'STAFF_AGENCY_LOGO_RESPONSE_INVALID'});
 const out=Object.freeze({agencyId:raw.agencyId.toLowerCase(),actorId:raw.actorId.toLowerCase(),membershipId:raw.membershipId.toLowerCase(),role:'agency_admin'});
 if(out.agencyId!==agencyId.toLowerCase()||out.membershipId!==membershipId.toLowerCase())throw Object.assign(Error('The selected logo context changed.'),{status:409,code:'STAFF_AGENCY_LOGO_CONTEXT_CHANGED'});return out;
}
export async function readStaffAgencyLogoContext({agencyId,membershipId,current,fetchImpl=globalThis.fetch,timeoutMs=5000}={}){
 if(!clientAssetId(agencyId)||!clientAssetId(membershipId)||typeof current!=='function')throw TypeError('A verified agency and selected membership are required.');
 const transport=createAgencyLogoTransport({agencyId,current,fetchImpl,timeoutMs});
 try{const raw=await transport.request('/v1/agency/logo-publication/context',{method:'GET'});transport.check();const out=projectAgencyLogoContext(raw,agencyId,membershipId);transport.check();return out;}finally{transport.dispose();}
}
