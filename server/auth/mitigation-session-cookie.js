import {createHash} from 'node:crypto';
import {createOpaqueSessionToken} from './session-cookie.js';
export const MITIGATION_SESSION_TTL_SECONDS=8*60*60;
export const createOpaqueMitigationSession=createOpaqueSessionToken;
const name='__Host-ocs_mitigation_session',valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
export function mitigationSessionCookiePresent(header){return typeof header==='string'&&header.split(';').some(x=>x.trim().startsWith(name+'='));}
export function mitigationSessionTokenFromHeader(header){if(typeof header!=='string'||header.length>8192)return null;const values=header.split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));if(values.length!==1)return null;const token=values[0].slice(name.length+1);return valid(token)?token:null;}
export function hashMitigationSessionToken(token){return valid(token)?createHash('sha256').update(token,'ascii').digest():null;}
export function mitigationSessionCookie(token,maxAge=MITIGATION_SESSION_TTL_SECONDS){if(!valid(token)||!Number.isInteger(maxAge)||maxAge<0||maxAge>MITIGATION_SESSION_TTL_SECONDS)throw Error('Invalid mitigation session cookie.');return name+'='+token+'; Path=/; Max-Age='+maxAge+'; HttpOnly; Secure; SameSite=Strict';}
export const clearMitigationSessionCookie=()=>name+'=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict';
// Opaque read correlation only, never a credential or a principal/party selector.
export function mitigationSessionReadScope(hash){if(!Buffer.isBuffer(hash)||hash.length!==32)throw TypeError('A session digest is required.');return 'm1.'+createHash('sha256').update('ocs:mitigation-read-scope:v1\0','utf8').update(hash).digest('base64url');}
// Stable same-origin recovery correlation, never a credential or client-selected authority.
export function mitigationRecoveryOwner({agencyId,id,partnerId}={}){const uuid=v=>typeof v==='string'&&v.length===36&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);if(![agencyId,id,partnerId].every(uuid))throw TypeError('A verified mitigation owner tuple is required.');return 'o1.'+createHash('sha256').update('ocs:mitigation-recovery-owner:v1\0','utf8').update(agencyId.toLowerCase(),'ascii').update('\0','ascii').update(id.toLowerCase(),'ascii').update('\0','ascii').update(partnerId.toLowerCase(),'ascii').digest('base64url');}
