import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildPortalProviderCredentialDemoPayload } from './portal-provider-credential-admin.js';

const agencyId='11111111-1111-4111-8111-111111111111';
const source=await readFile(new URL('./portal-provider-credential-admin.js',import.meta.url),'utf8');
const demo=await readFile(new URL('./full-demo.js',import.meta.url),'utf8');
const styles=await readFile(new URL('./full-demo.css',import.meta.url),'utf8');

test('provider metadata proposals use synthetic public identifiers and tenant-bound opaque references only',()=>{
  const gmail=buildPortalProviderCredentialDemoPayload({agencyId,provider:'gmail',operation:'connect',credentialVersion:'synthetic-credential-v1'});
  assert.deepEqual(gmail.publicConfig,{clientId:'ocs-demo-client.apps.example.invalid',fromAddress:'demo@agency.invalid'});
  assert.deepEqual(gmail.secretReferences,{
    clientSecret:{reference:`ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-client-secret`,versionId:'synthetic-ref-v1'},
    refreshToken:{reference:`ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`,versionId:'synthetic-ref-v1'},
  });
  const vonage=buildPortalProviderCredentialDemoPayload({agencyId,provider:'vonage',operation:'rotate',credentialVersion:'synthetic-credential-v1'});
  assert.deepEqual(vonage.secretReferences,{privateKey:{reference:`ocs/tenants/${agencyId}/portal-delivery/vonage/vonage-application-private-key`,versionId:'synthetic-ref-v1'}});
  assert.equal(JSON.stringify([gmail,vonage]).includes('Bearer '),false);
  assert.equal(JSON.stringify([gmail,vonage]).includes('refresh_token'),false);
  assert.throws(()=>buildPortalProviderCredentialDemoPayload({agencyId:'../../other-tenant',provider:'gmail',operation:'connect',credentialVersion:'synthetic-credential-v1'}),/tenant/i);
});

test('revocation sends no provider config or references and invalid operations fail closed',()=>{
  assert.deepEqual(buildPortalProviderCredentialDemoPayload({agencyId,provider:'gmail',operation:'revoke',credentialVersion:'synthetic-credential-v1'}),{
    provider:'gmail',operation:'revoke',credentialVersion:'synthetic-credential-v1',publicConfig:{},secretReferences:{},
  });
  assert.throws(()=>buildPortalProviderCredentialDemoPayload({agencyId,provider:'other',operation:'connect',credentialVersion:'v1'}),/Unsupported/);
  assert.throws(()=>buildPortalProviderCredentialDemoPayload({agencyId,provider:'gmail',operation:'connect',credentialVersion:'secret value'}),/invalid/i);
});

test('Admin panel binds the tenant API, requires independent review, versions decisions, and stays explicitly inactive',()=>{
  assert.match(source,/\/v1\/portal-delivery\/provider-credentials/);
  assert.match(source,/\/v1\/portal-delivery\/provider-credentials\/verification-history/);
  assert.match(source,/Object\.keys\(item\)\.sort\(\)\.join\(','\)/);
  assert.match(source,/Cargar más historial/);
  assert.match(source,/Reintentar historial/);
  assert.match(source,/El ledger es append-only/);
  assert.match(source,/Retención productiva: no configurada/);
  assert.match(source,/Production retention: not configured/);
  assert.match(demo,/language:normalizePortalLanguage\(state\.uiLanguage\)/);
  assert.match(source,/state\.history\.requestId\+\+/);
  assert.match(source,/context\.canWrite/);
  assert.match(source,/context\.canDecide/);
  assert.match(source,/context\.isAdmin && context\.canRead/);
  assert.match(source,/if \(!context\.canRead\)/);
  assert.match(source,/context\?\.canRead && !nextContext\.canRead/);
  assert.match(source,/item\.requestedByMe/);
  assert.match(source,/item\.status !== 'pending'/);
  assert.match(source,/if-match/);
  assert.match(source,/awaiting_verification/);
  assert.match(source,/verificationFailureStreak/);
  assert.match(source,/verificationRetryExhausted/);
  assert.match(source,/Verificaciones fallidas consecutivas/);
  assert.match(source,/Requiere revisar y rotar/);
  assert.match(source,/nunca ingreses secretos/);
  assert.match(source,/externalServices !== false/);
  assert.match(source,/synthetic-credential-\$\{Date\.now\(\)\}/);
  assert.match(demo,/createPortalProviderCredentialAdmin\(/);
  assert.match(demo,/localApiHasCapability\('approvals\.read'\)/);
  assert.match(demo,/localApiHasCapability\('approvals\.write'\)/);
  assert.match(demo,/localApiHasCapability\('approvals\.decide'\)/);
  assert.match(demo,/canRead:state\.roleDemo==='Admin'&&localApiHasCapability\('approvals\.read'\)/);
  assert.match(demo,/onReviewerToggle/);
  assert.match(demo,/renderLocalPortalProviderCredentialAdmin\(\);\s*renderIntegrationReadiness\(screen,grid\)/);
});

test('provider request cards stay responsive without an internal scrolling region',()=>{
  assert.match(styles,/\.portal-provider-credential-admin\{[^}]*overflow:visible/);
  assert.match(styles,/@media\(max-width:720px\)\{\.portal-provider-credential-form\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.doesNotMatch(styles,/portal-provider-credential[^}]*overflow-y:\s*(?:auto|scroll)/);
});
