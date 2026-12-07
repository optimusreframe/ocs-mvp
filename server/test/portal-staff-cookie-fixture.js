/** Staff cookie precondition for the owned Portal/PostgreSQL browser scenario. No IdP IO. */
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { createOpaqueSessionToken } from '../auth/session-cookie.js';
import { createStaffClaimsWorkspace } from '../../src/staff-claims-workspace.js';

export async function createPortalStaffCookieFixture({ admin, agencyId, upstream, publicOrigin, principalId = null, role = 'agency_admin' }) {
  assert.ok(process.env.OCS_API_TEST_TEMPLATE_DATABASE_NAME);
  assert.equal(new URL(upstream).hostname, '127.0.0.1');
  assert.equal(new URL(publicOrigin).protocol, 'https:');
  const current = (await admin.query(`SELECT m.user_id AS id,m.id AS "membershipId" FROM memberships m JOIN auth_principals p ON p.id=m.user_id WHERE m.agency_id=$1 AND m.role=$3 AND m.status='active' AND p.status='active' AND ($2::uuid IS NULL OR m.user_id=$2) ORDER BY m.id LIMIT 1`, [agencyId,principalId,role])).rows[0];
  assert.ok(current, 'Synthetic active staff member exists');
  const issuer = 'https://identity.example.invalid', subject = 't2317-synthetic-' + randomUUID();
  const session = createOpaqueSessionToken();
  await admin.query(`INSERT INTO auth_identity_bindings(issuer,subject,principal_id,status,verified_at) VALUES($1,$2,$3,'active',clock_timestamp())`, [issuer,subject,current.id]);
  await admin.query(`INSERT INTO auth_sessions(session_hash,issuer,subject,principal_id,purpose,expires_at,authenticated_at,authenticated_acr,authenticated_amr) VALUES($1,$2,$3,$4,'staff',clock_timestamp()+interval '1 hour',clock_timestamp(),'urn:example:acr',ARRAY['pwd','mfa'])`,[session.tokenHash,issuer,subject,current.id]);
  const wire = [];
  const request = (path, options = {}) => new Promise((resolve,reject) => {
    const method = options.method ?? 'GET'; const entry = { path, method }; wire.push(entry);
    if(options.body)entry.bodyDigest=createHash('sha256').update(options.body).digest('hex');
    if(options.headers?.['idempotency-key'])entry.keyDigest=createHash('sha256').update(options.headers['idempotency-key']).digest('hex');
    const req=httpRequest(new URL(path,upstream),{method,headers:{'x-ocs-agency-id':agencyId,...options.headers,host:new URL(publicOrigin).host,origin:publicOrigin,cookie:`__Host-ocs_session=${session.token}`}},response=>{
      entry.status=response.statusCode;const chunks=[];
      response.on('data',chunk=>chunks.push(chunk));response.on('error',()=>reject(new Error('Local Staff HTTP response failed.')));
      response.on('end',()=>resolve(new Response(response.statusCode===204?null:Buffer.concat(chunks),{status:response.statusCode,headers:response.headers})));
    });
    req.on('error',()=>reject(new Error('Local Staff HTTP request failed.')));req.end(options.body);
  });
  const sdk = createStaffClaimsWorkspace({ agencyId, fetchImpl: request });
  let revoked = false;
  return Object.freeze({sdk,request,wire,principalId:current.id,membershipId:current.membershipId,
    async installBrowserSession(context){assert.equal(revoked,false);assert.equal(typeof context?.addCookies,'function');await context.addCookies([{name:'__Host-ocs_session',value:session.token,url:publicOrigin,httpOnly:true,secure:true,sameSite:'Strict'}]);},
    async revoke(){if(revoked)return;await admin.query('UPDATE auth_sessions SET revoked_at=clock_timestamp() WHERE session_hash=$1',[session.tokenHash]);revoked=true;},
    async close(){await this.revoke();},
  });
}
