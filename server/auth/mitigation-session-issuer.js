import {normalizeMitigationIdentity} from '../actors.js';
import {withPooledTransaction} from '../db/pooled-transaction.js';
import {createOpaqueMitigationSession,mitigationSessionCookie,MITIGATION_SESSION_TTL_SECONDS} from './mitigation-session-cookie.js';
// Private adapter bridge, never an HTTP identity-creation endpoint. The injected verifier owns authentication proof.
export function createMitigationSessionIssuer({pool,resolveVerifiedIdentity}={}){
 if(!pool||typeof pool.connect!=='function'||typeof resolveVerifiedIdentity!=='function')throw TypeError('A trusted identity verifier and explicit pool are required.');
 return Object.freeze({async issue(request){const identity=normalizeMitigationIdentity(await resolveVerifiedIdentity(request));if(!identity)throw Object.assign(Error('A verified mitigation identity is required.'),{status:401});const session=createOpaqueMitigationSession();await withPooledTransaction(pool,async db=>{await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[identity.agencyId,identity.id]);const r=await db.query("SELECT app_create_mitigation_session($1,$2,$3,$4,clock_timestamp()+($5::integer*interval '1 second')) AS created",[session.tokenHash,identity.agencyId,identity.partnerId,identity.id,MITIGATION_SESSION_TTL_SECONDS]);if(r.rows[0]?.created!==true)throw Object.assign(Error('A verified mitigation identity is required.'),{status:401})});return Object.freeze({setCookie:mitigationSessionCookie(session.token)})}});
}
