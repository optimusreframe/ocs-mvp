import {admin} from './staff-shared-view-api-fixture.js';

export async function seedCarrierPages({agencyId,principalId,near,far,name}){
  await admin.query(`WITH inventory AS (INSERT INTO carriers(id,agency_id,display_name,created_by,updated_by,updated_at)
    SELECT CASE i WHEN 1 THEN $3::uuid WHEN 26 THEN $4::uuid ELSE gen_random_uuid() END,$1,
       CASE WHEN i IN (1,26) THEN $5 ELSE 'Synthetic insurer '||i END,$2,$2,'2091-01-01'::timestamptz-i*interval '1 day'
    FROM generate_series(1,26)i RETURNING *)
    INSERT INTO carrier_versions(agency_id,carrier_id,version,display_name,status,created_by) SELECT agency_id,id,version,display_name,status,created_by FROM inventory`,
    [agencyId,principalId,near,far,name]);
}
