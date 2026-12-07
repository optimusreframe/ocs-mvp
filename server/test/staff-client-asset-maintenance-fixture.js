import {randomUUID} from 'node:crypto';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';

export async function seedMaintenanceAssets(actorId,{claimStatus='closed'}={}){
  const customer=randomUUID(),property=randomUUID(),policy=randomUUID(),holder=randomUUID(),claim=randomUUID(),carrier=randomUUID();
  const email='synthetic-'+customer+'@example.invalid',claimNumber='SYN-'+claim.slice(0,15),legacyName='Synthetic historical insurer',policyNumber='SYNTHETIC-PRIVATE-'+policy.slice(0,8);
  await admin.query("INSERT INTO clients(id,agency_id,display_name,email,status,created_by) VALUES($1,$2,'AA Synthetic asset maintenance',$3,'active',$4)",[customer,ids.agency,email,actorId]);
  await admin.query("UPDATE clients SET email_verification_status='verified',email_verified_at=now(),email_verified_fingerprint=decode(repeat('11',32),'hex'),email_verification_key_id='synthetic' WHERE id=$1",[customer]);
  await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'Synthetic Oak Lane','Orlando','FL','32801','active')",[property,ids.agency,customer]);
  await admin.query("INSERT INTO carriers(id,agency_id,display_name,version,status,created_by,updated_by) VALUES($1,$2,'Synthetic renamed insurer',2,'archived',$3,$3)",[carrier,ids.agency,actorId]);
  await admin.query("INSERT INTO carrier_versions(agency_id,carrier_id,version,display_name,status,created_by) VALUES($1,$2,1,$3,'active',$4),($1,$2,2,'Synthetic renamed insurer','archived',$4)",[ids.agency,carrier,legacyName,actorId]);
  await admin.query("INSERT INTO policies(id,agency_id,client_id,property_id,carrier_name,carrier_id,carrier_version,policy_number,effective_date,expiration_date,status) VALUES($1,$2,$3,$4,$5,$6,1,$7,'2026-01-01','2027-01-01','active')",[policy,ids.agency,customer,property,legacyName,carrier,policyNumber]);
  await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,'Synthetic · Early','active')",[holder,ids.agency,customer]);
  await admin.query(`INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by,claim_number)
    SELECT $1,agency_id,$2,$3,$4,loss_type,loss_date,region,stage,$5,workflow_id,workflow_version,$6,$7 FROM claims WHERE agency_id=$8 AND id=$9`,
    [claim,customer,property,policy,claimStatus,actorId,claimNumber,ids.agency,ids.claim]);
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[ids.agency,claim,holder]);
  return {customer,property,policy,holder,claim,carrier,email,claimNumber,policyNumber,legacyName};
}
