/** Synthetic private setup only: optional existing HTTP intake; no real AV/provider claim. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {assertOcsTestDatabaseUrl,localScannerDatabaseUrl} from '../db/local-config.js';
import {createAgencyLogoAssetRepository} from '../branding/logo-assets.js';
import {createAgencyLogoScanWorker} from '../branding/logo-scan-worker.js';
import {createAgencyLogoPublicationRepository} from '../branding/logo-publication.js';
import {syntheticAgencyLogoPng} from './agency-logo-fixture.js';
export async function createPortalPublicLogoFixture({admin,pool,privateStorageAdapter,agencyId,principalId=null,preparedAsset=null}){
 const actor=(await admin.query(`SELECT m.user_id AS id,m.id AS "membershipId",m.role,m.agency_id AS "agencyId" FROM memberships m JOIN auth_principals p ON p.id=m.user_id WHERE m.agency_id=$1 AND m.role='agency_admin' AND m.status='active' AND p.status='active' AND ($2::uuid IS NULL OR m.user_id=$2) ORDER BY m.id LIMIT 1`,[agencyId,principalId])).rows[0];assert.ok(actor);
 const scanner=new Pool({connectionString:assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner').href,max:1});
 try{
 const login=(await scanner.query('SELECT session_user')).rows[0].session_user;
 await admin.query('INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id) VALUES($1,$2,$3) ON CONFLICT(agency_id,db_role) DO NOTHING',[agencyId,login,'00000000-0000-4000-8000-000000000018']);
 assert.equal((await admin.query('SELECT status FROM document_scan_worker_identities WHERE agency_id=$1 AND db_role=$2',[agencyId,login])).rows[0].status,'active');
 const version=(await admin.query('SELECT settings_version FROM agencies WHERE id=$1',[agencyId])).rows[0].settings_version;
 const asset=preparedAsset??await createAgencyLogoAssetRepository({pool,privateStorageAdapter}).register(actor,{key:randomUUID(),settingsVersion:version,bytes:syntheticAgencyLogoPng('T2327 synthetic private preparation')});assert.equal(asset.settingsVersion,version);
 await createAgencyLogoScanWorker({pool:scanner,privateStorageAdapter,agencyId,assetId:asset.id,scan:async()=>({status:'clean'})}).processOne();
 const publisher=createAgencyLogoPublicationRepository({pool,privateStorageAdapter});let published=false;
 return {asset,actor,async publish(){const out=await publisher.publish(actor,{key:randomUUID(),settingsVersion:version,assetId:asset.id,assetVersion:asset.version,sha256:asset.sha256});published=true;return out;},async retire(){assert.ok(published);const current=await publisher.readCurrent(actor);return publisher.retire(actor,{key:randomUUID(),settingsVersion:current.settingsVersion,assetId:asset.id,assetVersion:asset.version,sha256:asset.sha256});},close:()=>scanner.end()};
 }catch(error){await scanner.end();throw error;}
}
