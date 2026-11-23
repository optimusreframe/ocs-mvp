import {createMitigationSessionIssuer} from '../auth/mitigation-session-issuer.js';
import {mitigationSessionTokenFromHeader,hashMitigationSessionToken} from '../auth/mitigation-session-cookie.js';
import {mitigationRequestCreationFixture,admin,pool} from './mitigation-request-creation-fixture.js';
export {admin,pool};
export async function mitigationRecoveryFixture(t){
 const f=await mitigationRequestCreationFixture(t);
 const issue=async(identity=f.identity)=>{const issued=await createMitigationSessionIssuer({pool,resolveVerifiedIdentity:async()=>identity}).issue({}),cookie=issued.setCookie.split(';')[0],hash=hashMitigationSessionToken(mitigationSessionTokenFromHeader(cookie));return{cookie,hash}};
 const original={cookie:f.cookie,hash:hashMitigationSessionToken(mitigationSessionTokenFromHeader(f.cookie))},renewed=await issue();
 async function send(url,{cookie=renewed.cookie,method='GET',body,headers={}}={}){const r=await fetch(f.origin+url,{method,headers:{cookie,origin:f.origin,...(body===undefined?{}:{'content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:r.status,body:r.status===204?null:await r.json(),scope:r.headers.get('x-ocs-mitigation-session-scope'),owner:r.headers.get('x-ocs-mitigation-recovery-owner'),cache:r.headers.get('cache-control')}}
 const proof=(previousScope,{target=f.claimId,...options}={})=>send('/v1/mitigation/claims/'+target+'/request-recovery-scope?'+new URLSearchParams({previousScope}),options);
 return{...f,original,renewed,issue,send,proof};
}
