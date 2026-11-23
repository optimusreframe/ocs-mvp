/** Synthetic constructor fixture only; never imported by runtime entrypoints. */
import {EventEmitter} from 'node:events';
import {generateKeyPairSync,sign} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {migrationChecksum} from '../db/migration-checksum.js';
import {verifyTenantDeploymentManifestEnvelope} from '../tenant-deployment-manifest.js';
import {createProductionDatabasePool} from '../production-database-pool.js';
import {buildProductionApp} from '../app.js';
const config = (loginRole = 'ocs_app_v2', publicOrigin = 'https://ocs.example.invalid') => ({
  runtime: 'production',
  agencyId: 'd2311000-0000-4000-8000-000000000001',
  runtimeId: '31111111-1111-4111-8111-111111111111',
  deploymentGeneration: 1,
  releaseId: 'ocs-2026.11.04+test',
  publicOrigin,
  databaseLoginRole: loginRole,
  databaseUrl: loginRole === 'ocs_app'
    ? 'postgres://ocs_app@db.example.invalid/ocs?sslmode=verify-full'
    : `postgres://${loginRole}@db.example.invalid/ocs?sslmode=verify-full&options=-c%20role%3Docs_app`,
});

const bundle = (loginRole = 'ocs_app_v2', includeLegacy = true) => ({
  databaseLoginRole: loginRole,
  databasePassword: Buffer.from('synthetic-pg-password'),
  rateLimitHmacKeyRing: {
    activeKeyId: includeLegacy ? 'v2' : 'v2',
    keys: new Map([
      ...(includeLegacy ? [['legacy', Buffer.alloc(32, 1)]] : []),
      ['v2', Buffer.alloc(32, 2)],
    ]),
  },
});

const migrationNames = readdirSync(new URL('../db/migrations/', import.meta.url)).filter((name) => name.endsWith('.sql')).sort();
const runtimeId = '31111111-1111-4111-8111-111111111111';
const releaseId = 'ocs-2026.11.04+test';
const manifestKeys = generateKeyPairSync('ed25519');
function verifiedTenantDeployment(agencyId = config().agencyId, publicOrigin = 'https://ocs.example.invalid') {
  const manifest = {
    schemaVersion: 1, deploymentId: '41111111-1111-4111-8111-111111111111', agencyId, generation: 1,
    status: 'active', runtimeId, publicOrigin, releaseId,
    resourceBindings: { database: 'db:unit-test', objectStorage: 'objects:unit-test', encryptionKeys: 'keys:unit-test', workerQueue: 'queue:unit-test', backups: 'backup:unit-test' },
    workerRuntimeIds: {
      documentScanner: '51111111-1111-4111-8111-111111111111', policyExtraction: '61111111-1111-4111-8111-111111111111',
      claimExport: '71111111-1111-4111-8111-111111111111', portalDelivery: '81111111-1111-4111-8111-111111111111',
      automationSchedule: '91111111-1111-4111-8111-111111111111', backup: 'a1111111-1111-4111-8111-111111111111',
      idempotencyRetention: 'b1111111-1111-4111-8111-111111111111', rateLimitRetention: 'c1111111-1111-4111-8111-111111111111',
      policyJobRetention: 'd1111111-1111-4111-8111-111111111111', oidcLoginTransactionRetention: 'e1111111-1111-4111-8111-111111111111',
      claimExportRetention: 'f2111111-1111-4111-8111-111111111111', contactChallengeExpiry: 'f3111111-1111-4111-8111-111111111111',
    },
  };
  const payload = Buffer.from(JSON.stringify(manifest));
  return verifyTenantDeploymentManifestEnvelope({ payload, signature: sign(null, payload, manifestKeys.privateKey), keyId: 'test-manifest', trustedPublicKeys: new Map([['test-manifest', manifestKeys.publicKey]]) });
}

function fakePool(role = 'ocs_app', retired = false, schemaCurrent = true, databaseResourceId = 'db:unit-test') {
  return class PoolFixture extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.ended = false;
      this.queryCalls = [];
    }
    async query(sql, values) {
      this.queryCalls.push({ sql, values });
      if (sql.includes('session_user AS login_role')) return { rows: [{
        login_role: this.options.connectionString.includes('ocs_app_v2') ? 'ocs_app_v2' : 'ocs_app',
        effective_role: role,
        role_setting: this.options.connectionString.includes('options=-c%20role%3Docs_app') ? 'ocs_app' : 'none',
        rolcanlogin: true, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false,
      }] };
      if (sql.includes('FROM schema_migrations')) return { rows: schemaCurrent ? migrationNames.map((name) => ({ name, checksum: migrationChecksum(readFileSync(new URL(`../db/migrations/${name}`, import.meta.url), 'utf8')) })) : [] };
      if (sql.includes('app_is_rate_limit_key_retired')) return { rows: [{ retired }] };
      if (sql.includes('WITH clock AS')) {
        const now = new Date();
        return { rows: [{ request_count: 1, expires_at: new Date(now.getTime() + 60000).toISOString(), now: now.toISOString() }] };
      }
      if (sql.includes('app_auth_session_is_active')) return { rows: [{ active: true }] };
      if (sql.includes('app_provision_first_agency_with_profile')) return { rows: [{
        agency_id: config().agencyId, display_name: 'Synthetic Agency', membership_id: '71111111-1111-4111-8111-111111111111', role: 'agency_admin', created: true,
      }] };
      throw new Error('unexpected database query');
    }
    async connect() {
      return {
        async query(sql, values) {
          if (sql.includes('brand_color AS "brandColor",settings_version AS version FROM agencies')) return { rows: values?.[0]===config().agencyId ? [{agencyId:config().agencyId,displayName:'Synthetic constructor agency',brandColor:'#325577',version:1}] : [] };
          if (sql.includes('FROM agencies a JOIN ocs_runtime_identity')) return { rows: [{ id: config().agencyId, status: 'active', database_resource_id: databaseResourceId }] };
          return { rows: [] };
        },
        release() {},
      };
    }
    async end() { this.ended = true; }
  };
}

export function productionAppOptions(databasePreflight,{onStorageWrite=()=>{},publicOrigin='https://ocs.example.invalid'}={}){
  return {
      config: {
        runtime: 'production', agencyId: config().agencyId, runtimeId, deploymentGeneration: 1, releaseId, publicOrigin, documentRoot: '/tmp/ocs-production-app-builder-test',
        oidc: {
          issuer: 'https://identity.example.invalid', clientId: 'ocs-client',
          authorizationEndpoint: 'https://identity.example.invalid/authorize',
          tokenEndpoint: 'https://identity.example.invalid/token',
          jwksUri: 'https://identity.example.invalid/jwks',
          redirectUri: `${publicOrigin}/v1/auth/oidc/callback`,
          requiredAcr: 'urn:example:acr', requiredAmr: ['pwd', 'mfa'],
        },
      },
      secretBundle: {
        oidcCookieKeyRing: { activeKeyId: 'v1', keys: new Map([['v1', Buffer.alloc(32, 3)]]) },
        cursorSigningKeyRing: { activeKeyId: 'v1', keys: { v1: Buffer.alloc(32, 4) } },
        contactChallengeKeyRing: { activeKeyId: 'v1', keys: new Map([['v1', Buffer.alloc(32, 5)]]) },
      },
      databasePreflight,
      tenantDeployment: verifiedTenantDeployment(config().agencyId,publicOrigin),
      privateStorageAdapter: { kind: 'synthetic-private-object-store', resourceId: 'objects:unit-test', async write() { onStorageWrite(); }, async read() { return Buffer.alloc(0); }, async remove() {} },
      resolvePortalIdentity: async () => { throw new Error('production must not invoke the development portal identity resolver'); },
      resolveMitigationIdentity: async () => null,
    };
}
export async function createProductionApiFixture({publicOrigin='https://ocs.example.invalid'}={}){
  const databasePreflight=await createProductionDatabasePool({config:config('ocs_app_v2',publicOrigin),secretBundle:bundle(),PoolClass:fakePool(),tenantDeployment:verifiedTenantDeployment(config().agencyId,publicOrigin)});
  const previousRuntime=process.env.OCS_RUNTIME;let app;
  try{process.env.OCS_RUNTIME='production';app=await buildProductionApp(productionAppOptions(databasePreflight,{publicOrigin}));}
  catch(error){await databasePreflight.database.end();throw error;}
  finally{if(previousRuntime===undefined)delete process.env.OCS_RUNTIME;else process.env.OCS_RUNTIME=previousRuntime;}
  let closed=false;return{kind:'synthetic-production-constructor-contract-fixture',app,agencyId:config().agencyId,async close(){if(closed)return;closed=true;try{await app.close();}finally{await databasePreflight.database.end();}}};
}
export {config,bundle,migrationNames,runtimeId,releaseId,verifiedTenantDeployment,fakePool};
