import {randomUUID} from 'node:crypto';

export async function seedStaffPortfolioSharedView({admin,agencyId,templateClaimId,ownerActorId,ownerMembershipId,recipientActorId,recipientMembershipId}){
 const suffix=randomUUID().replaceAll('-','').slice(0,8).toUpperCase(),query='T8SV-'+suffix,fieldSuffix=suffix.toLowerCase();
 const sharedKey='shared_marker_'+fieldSuffix,ownerOnlyKey='owner_only_'+fieldSuffix;
 const sharedLabel=query+' shared marker <b>literal</b>',ownerOnlyLabel=query+' owner-only marker <b>literal</b>';
 await admin.query(`INSERT INTO agency_custom_fields(id,agency_id,entity_type,field_key,label,field_type,options,read_roles,write_roles,classification,status,created_by,updated_by)
  VALUES($1,$2,'claim',$3,$4,'text','[]'::jsonb,ARRAY['adjuster','assistant'],ARRAY[]::text[],'internal','active',$5,$5)`,[randomUUID(),agencyId,sharedKey,sharedLabel,ownerActorId]);
 await admin.query(`INSERT INTO agency_custom_fields(id,agency_id,entity_type,field_key,label,field_type,options,read_roles,write_roles,classification,status,created_by,updated_by)
  VALUES($1,$2,'claim',$3,$4,'text','[]'::jsonb,ARRAY['adjuster'],ARRAY[]::text[],'internal','active',$5,$5)`,[randomUUID(),agencyId,ownerOnlyKey,ownerOnlyLabel,ownerActorId]);
 async function claims({actorId,membershipId,prefix,count,status='open',offset=0,sharedPrefix,privatePrefix}){
  return(await admin.query(`INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,assignee_membership_id,created_by,claim_number,custom_values,updated_at)
   SELECT gen_random_uuid(),c.agency_id,c.client_id,c.property_id,c.policy_id,c.loss_type,c.loss_date+i::int,c.region,
   CASE WHEN $7='closed' THEN 'closed' ELSE c.stage END,$7,c.workflow_id,c.workflow_version,$4,$3,$5||lpad(i::text,3,'0'),
   jsonb_build_object($8::text,$9::text||lpad(i::text,3,'0'),$10::text,$11::text||lpad(i::text,3,'0')),now()-(i::int+$12)*interval '1 minute'
   FROM claims c CROSS JOIN generate_series(1,$6::int)i WHERE c.agency_id=$1 AND c.id=$2 RETURNING id,claim_number`,
   [agencyId,templateClaimId,actorId,membershipId,prefix,count,status,sharedKey,sharedPrefix,ownerOnlyKey,privatePrefix,offset])).rows;
 }
 const ownerRows=await claims({actorId:ownerActorId,membershipId:ownerMembershipId,prefix:query+'-OWNER-',count:1,sharedPrefix:query+'-OWNER-SHARED-',privatePrefix:query+'-OWNER-PRIVATE-'});
 const recipientRows=await claims({actorId:recipientActorId,membershipId:recipientMembershipId,prefix:query+'-RECIPIENT-',count:2,sharedPrefix:query+'-RECIPIENT-SHARED-',privatePrefix:query+'-RECIPIENT-PRIVATE-'});
 const closedRows=await claims({actorId:recipientActorId,membershipId:recipientMembershipId,prefix:query+'-CLOSED-',count:1,status:'closed',offset:100,sharedPrefix:query+'-CLOSED-SHARED-',privatePrefix:query+'-CLOSED-PRIVATE-'});
 const decoyRows=await claims({actorId:recipientActorId,membershipId:recipientMembershipId,prefix:'T8DECOY-'+suffix+'-',count:1,offset:200,sharedPrefix:'T8DECOY-'+suffix+'-SHARED-',privatePrefix:'T8DECOY-'+suffix+'-PRIVATE-'});
 return Object.freeze({query,decoyQuery:'T8DECOY-'+suffix,sharedKey,ownerOnlyKey,sharedLabel,ownerOnlyLabel,ownerRows:Object.freeze(ownerRows),recipientRows:Object.freeze(recipientRows),closedRows:Object.freeze(closedRows),decoyRows:Object.freeze(decoyRows)});
}
