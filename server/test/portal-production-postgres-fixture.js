/** Owned disposable PostgreSQL, signed test manifest and local-only provider sink. */
import assert from 'node:assert/strict';
import pg from 'pg';
import { createHash } from 'node:crypto';
import { config, bundle, productionAppOptions, verifiedTenantDeployment } from './production-database-pool-fixture.js';
import { createProductionDatabasePool } from '../production-database-pool.js';
import { buildProductionApp } from '../app.js';
import { createProductionWorkerRegistry } from '../production-worker-runtime.js';
import { createProductionPortalStepUpDeliveryContract } from '../notifications/portal-stepup-delivery-composition.js';
import { createPortalDeliveryWorkerRepository } from '../notifications/portal-delivery-worker-repository.js';
import { createPortalDeliveryWorker } from '../notifications/portal-delivery-worker.js';
import { fingerprintPortalContact } from '../notifications/portal-contact-fingerprint.js';
export const portalPostgresIds = Object.freeze({ agency: '11111111-1111-4111-8111-111111111111', client: '21111111-1111-4111-8111-111111111111', claim: '61111111-1111-4111-8111-111111111111', holder: '22111111-1111-4111-8111-111111111111', actor: '81111111-1111-4111-8111-111111111111', document: 'a1111111-1111-4111-8111-111111111111' });
export async function createPortalProductionPostgresFixture({ admin, upstream, tlsPort, certificatePath, publicOrigin, documentRoot, allowClaimQuarantine = false, allowClaimExports = false, useProductionRateLimit = false }) {
  assert.match(upstream.pathname, /^\/ocs_test_\d+_[a-f0-9]{10}$/); assert.ok(process.env.OCS_API_TEST_TEMPLATE_DATABASE_NAME);
  const { agency, client, claim, holder, actor, document } = portalPostgresIds;
  const encryption = { activeKeyId: 't2315-test', keys: new Map([['t2315-test', Buffer.alloc(32, 31)]]) };
  const contactKey = { keyId: 'v1', key: Buffer.alloc(32, 5) };
  const fingerprint = Buffer.from(fingerprintPortalContact('email', 'client-a@example.invalid', contactKey).fingerprint, 'hex');
  await admin.query('INSERT INTO ocs_runtime_identity(singleton,agency_id,database_resource_id) VALUES(true,$1,$2)', [agency, 'db:unit-test']);
  await admin.query(`UPDATE clients SET email_verification_status='verified',email_verified_at=now(),email_verified_fingerprint=$3,email_verification_key_id='v1' WHERE agency_id=$1 AND id=$2`, [agency, client, fingerprint]);
  const role = 'ocs_portal_browser_t2315';
  let preflight, workerPool, app, roleCreated=false, closed=false;
  const close=async()=>{if(closed)return;closed=true;try{await app?.close();}finally{await workerPool?.end();await preflight?.database.end();if(roleCreated){await admin.query('DELETE FROM portal_delivery_worker_identities WHERE agency_id=$1 AND db_role=$2',[agency,role]);await admin.query(`DROP ROLE ${role}`);}}};
  try {
  assert.equal((await admin.query('SELECT count(*)::int n FROM pg_roles WHERE rolname=$1',[role])).rows[0].n, 0);
  await admin.query(`CREATE ROLE ${role} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD 'synthetic-worker-only'`);
  roleCreated=true;
  await admin.query(`GRANT ocs_portal_delivery_worker TO ${role}`);
  await admin.query(`INSERT INTO portal_delivery_worker_identities(agency_id,db_role,worker_actor_id,status) VALUES($1,$2,'00000000-0000-4000-8000-000000000021','active')`,[agency,role]);
  await admin.query(`INSERT INTO portal_provider_credentials(agency_id,provider,credential_version,public_config,secret_references,status,updated_by) VALUES($1,'gmail','synthetic-v1',$2,$3,'active',$4)`, [agency, { clientId: 'synthetic-test.apps.example.invalid', fromAddress: 'synthetic@example.invalid' }, { clientSecret: { reference: `ocs/tenants/${agency}/portal-delivery/gmail/gmail-client-secret`, versionId: 'synthetic-v1' }, refreshToken: { reference: `ocs/tenants/${agency}/portal-delivery/gmail/gmail-refresh-token`, versionId: 'synthetic-v1' } }, actor]);
  await admin.query(`INSERT INTO portal_delivery_encryption_key_versions(agency_id,key_id,status) VALUES($1,$2,'active')`,[agency,encryption.activeKeyId]);
  await admin.query(`INSERT INTO agency_portal_visibility_policies(agency_id,show_progress,show_documents,allow_requests,allow_appointments,allow_support,version,updated_by) VALUES($1,true,true,true,true,true,1,$2) ON CONFLICT(agency_id) DO UPDATE SET show_progress=true,show_documents=true,allow_requests=true,allow_appointments=true,allow_support=true`,[agency,actor]);
  await admin.query(`INSERT INTO approval_requests(id,agency_id,claim_id,action_type,title,preview,status,created_by,decided_by,decided_at) VALUES('d2315000-0000-4000-8000-000000000001',$1,$2,'email_draft','Synthetic Welcome precondition',$3,'approved',$4,$4,now())`,[agency,claim,{subject:'Synthetic PG welcome',content:'Synthetic PG welcome content',subjectEs:'Bienvenida sintética PG',contentEs:'Contenido sintético de bienvenida PG'},actor]);
  const unlinkedClaimId = 'd2315000-0000-4000-8000-000000000004';
  await admin.query(`INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,assignee_membership_id,created_by,claim_number)
    SELECT $1,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,assignee_membership_id,created_by,'T2315-REVOKED-LINK' FROM claims WHERE agency_id=$2 AND id=$3`,[unlinkedClaimId,agency,claim]);
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[agency,unlinkedClaimId,holder]);
  const appointmentId = 'd2315000-0000-4000-8000-000000000002';
  await admin.query(`INSERT INTO calendar_events(id,agency_id,claim_id,title,event_type,starts_at,ends_at,location,status,created_by) VALUES($1,$2,$3,'Synthetic PG appointment','appointment',now()+interval '1 day',now()+interval '1 day 1 hour','Synthetic location','scheduled',$4)`,[appointmentId,agency,claim,actor]);
  await admin.query(`INSERT INTO portal_requests(id,agency_id,claim_id,policyholder_id,category,title,body,status,calendar_event_id) VALUES('d2315000-0000-4000-8000-000000000003',$1,$2,$3,'appointment','Synthetic precondition request','Synthetic appointment request','answered',$4)`,[agency,claim,holder,appointmentId]);
  const bytes = Buffer.from('%PDF-1.4\nSynthetic T2315 private bytes\n%%EOF\n'); const storageKey = `${agency}/${document}/synthetic.pdf`;
  await admin.query(`UPDATE documents SET policyholder_id=$3,media_type='application/pdf',byte_size=$4,content_sha256=$5,storage_key=$6,scan_status='clean',status='available_internal',visibility='customer',content_version=1 WHERE agency_id=$1 AND id=$2`,[agency,document,holder,bytes.length,createHash('sha256').update(bytes).digest('hex'),storageKey]);
  const databaseUrl = new URL(upstream.href); const password = databaseUrl.password; databaseUrl.port = String(tlsPort); databaseUrl.password = ''; databaseUrl.searchParams.set('sslmode','verify-full'); databaseUrl.searchParams.set('sslrootcert',certificatePath);
  const settings = { ...config('ocs_app',publicOrigin), agencyId: agency, databaseUrl: databaseUrl.href, documentRoot };
  const tenantDeployment = verifiedTenantDeployment(agency,publicOrigin);
  const secrets = { ...bundle('ocs_app'), databasePassword: Buffer.from(password) };
  preflight = await createProductionDatabasePool({ config: settings, secretBundle: secrets, tenantDeployment });
  const workerUrl = new URL(upstream.href); workerUrl.username = role; workerUrl.password = 'synthetic-worker-only';
  workerPool = new pg.Pool({ connectionString: workerUrl.href, max: 2 });
  let code = null; let providerCalls = 0;
  const worker = createPortalDeliveryWorker({ agencyId: agency, repository: createPortalDeliveryWorkerRepository({pool:workerPool}),keyring:encryption.keys,providers:{
    email:{kind:'gmail-portal-delivery',timeoutMs:1000,async send(message){assert.equal(message.destination,'client-a@example.invalid');const match=message.body.match(/\b(\d{6})\b/);assert.ok(match,'synthetic OTP exists privately');code=match[1];providerCalls+=1;return{status:'accepted',providerReceipt:'gmail:synthetic-local-only'};}},
    sms:{kind:'vonage-portal-delivery',timeoutMs:1000,async send(){throw Error('Synthetic email-only worker cannot contact SMS');}},
  }});
  const compositionId = 'portal-postgres-browser-test';
  const registry = createProductionWorkerRegistry({workerKind:'portal-delivery',factories:{[compositionId]:async()=>worker}});
  const contract = createProductionPortalStepUpDeliveryContract({agencyId:agency,workerCompositionId:compositionId,workerRegistry:registry,databaseResourceId:'db:unit-test'});
  const options = productionAppOptions(preflight,{publicOrigin}); options.config={...options.config,...settings};options.tenantDeployment=tenantDeployment;options.secretBundle={...options.secretBundle,portalDeliveryEncryptionKeyRing:encryption};options.portalStepUpDeliveryContract=contract;
  const logoObjects=new Map();let logoReads=0;const logoKey=new RegExp(`^${agency}/branding/logos/[a-f0-9-]{36}/[a-f0-9]{64}\\.quarantine$`);
  const quarantineObjects = new Map();
  const quarantineKey = new RegExp(`^${agency}/[0-9a-f-]{36}/([a-f0-9]{64})\\.quarantine$`);
  const exportObjects = new Map();
  const exportKey = new RegExp(`^${agency}/exports/[0-9a-f-]{36}\\.csv$`);
  options.privateStorageAdapter = {
    kind:'synthetic-private-object-store', resourceId:'objects:unit-test',
    async write({storageKey:key,bytes:value}) {
      const match = allowClaimQuarantine && quarantineKey.exec(key);
      if (match) {
        assert.ok(Buffer.isBuffer(value));
        assert.equal(createHash('sha256').update(value).digest('hex'),match[1]);
        assert.ok(!quarantineObjects.has(key));
        quarantineObjects.set(key,Buffer.from(value));
        return;
      }
      if (allowClaimExports && exportKey.test(key)) {
        assert.ok(Buffer.isBuffer(value));
        assert.equal(exportObjects.has(key),false);
        exportObjects.set(key,Buffer.from(value));
        return;
      }
      assert.match(key,logoKey);assert.equal(logoObjects.has(key),false);assert.ok(Buffer.isBuffer(value));logoObjects.set(key,Buffer.from(value));
    },
    async read({storageKey:key}) {
      if (key === storageKey) return Buffer.from(bytes);
      if (allowClaimExports && exportKey.test(key)) {
        const stored=exportObjects.get(key);
        assert.ok(stored,'private synthetic export object exists');
        return Buffer.from(stored);
      }
      if (allowClaimQuarantine && quarantineKey.test(key)) return Buffer.from(quarantineObjects.get(key));
      assert.match(key,logoKey);logoReads++;assert.ok(logoObjects.has(key));return Buffer.from(logoObjects.get(key));
    },
    async remove({storageKey:key}) {
      if (allowClaimExports && exportKey.test(key)) { exportObjects.delete(key); return; }
      if (allowClaimQuarantine && quarantineKey.test(key)) { quarantineObjects.delete(key); return; }
      assert.match(key,logoKey);logoObjects.delete(key);
    },
  };
  // One synthetic journey shares loopback IP across multiple Staff sessions and Customer; production default120 and route-specific limits are unchanged.
  if(!useProductionRateLimit)options.globalRateLimitMax=500;
  app=await buildProductionApp(options);await app.ready();
  const connected=await preflight.database.connect();try{assert.equal(connected.connection.stream.encrypted,true);assert.equal(connected.connection.stream.authorized,true);}finally{connected.release();}
  return { app, preflight, worker, bytes, unlinkedClaimId, privateStorageAdapter:options.privateStorageAdapter, get logoReads(){return logoReads;}, get providerCalls(){return providerCalls;},takeCode(){const value=code;code=null;return value;},close };
  } catch(error) {await close().catch(()=>{});throw error;}
}
