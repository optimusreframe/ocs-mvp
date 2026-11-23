import pg from 'pg';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl } from '../db/local-config.js';
import { createLocalPrivateStorageAdapter } from '../documents/private-storage.js';

const {Pool}=pg;
const [root,documentId,storageKey,encodedBytes]=process.argv.slice(2);
if(!root||!documentId||!storageKey||!encodedBytes)throw new Error('Crash-window fixture arguments are required.');
const bytes=Buffer.from(encodedBytes,'base64');
const contentSha256=storageKey.split('/').at(-1).split('.')[0];
const agencyId=storageKey.split('/')[0];
const clientId='21111111-1111-4111-8111-111111111111';
const actorId='81111111-1111-4111-8111-111111111111';
const pool=new Pool({connectionString:assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin').href,max:1,application_name:'ocs-storage-crash-window-child'});
const client=await pool.connect();
try{
  await client.query('BEGIN');
  await createLocalPrivateStorageAdapter({root}).write({storageKey,bytes});
  await client.query(`INSERT INTO documents(id,agency_id,claim_id,client_id,document_type,file_name,media_type,byte_size,storage_key,content_sha256,classification,scan_status,status,visibility,created_by)
    VALUES($1,$2,NULL,$3,'policy_source','synthetic-process-crash.pdf','application/pdf',$4,$5,$6,'internal','pending','quarantined','internal',$7)`,[documentId,agencyId,clientId,bytes.length,storageKey,contentSha256,actorId]);
  process.stdout.write('PRIVATE_WRITE_COMPLETE\n');
  await new Promise(()=>{});
}finally{
  client.release();
  await pool.end();
}
