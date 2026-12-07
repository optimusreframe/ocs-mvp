import{randomUUID}from'node:crypto';

export async function seedStaffPortfolioPersonalView({admin,agencyId,templateClaimId,adjusterActorId,adjusterMembershipId,adminActorId,adminMembershipId}){
 const suffix=randomUUID().replaceAll('-','').slice(0,8).toUpperCase(),query='T8PV-'+suffix,fieldSuffix=suffix.toLowerCase(),markerKey='view_marker_'+fieldSuffix,secretKey='secret_flag_'+fieldSuffix,markerLabel=query+' authorized marker <b>literal</b>',secretLabel=query+' restricted marker <b>literal</b>';
 await admin.query(`INSERT INTO agency_custom_fields(id,agency_id,entity_type,field_key,label,field_type,options,read_roles,write_roles,classification,status,created_by,updated_by)
  VALUES($1,$2,'claim',$3,$4,'text','[]'::jsonb,ARRAY['adjuster'],ARRAY[]::text[],'internal','active',$5,$5)`,[randomUUID(),agencyId,markerKey,markerLabel,adjusterActorId]);
 await admin.query(`INSERT INTO agency_custom_fields(id,agency_id,entity_type,field_key,label,field_type,options,read_roles,write_roles,classification,status,created_by,updated_by)
  VALUES($1,$2,'claim',$3,$4,'text','[]'::jsonb,ARRAY['adjuster'],ARRAY[]::text[],'restricted','active',$5,$5)`,[randomUUID(),agencyId,secretKey,secretLabel,adjusterActorId]);
 async function claims({actorId,membershipId,prefix,count,status='open',offset=0,markerPrefix,secretPrefix}){
  return(await admin.query(`INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,assignee_membership_id,created_by,claim_number,custom_values,updated_at)
   SELECT gen_random_uuid(),c.agency_id,c.client_id,c.property_id,c.policy_id,c.loss_type,c.loss_date+(i::int-1),c.region,CASE WHEN $7='closed' THEN 'closed' ELSE c.stage END,$7,c.workflow_id,c.workflow_version,$4,$3,$5||lpad(i::text,3,'0'),
   jsonb_build_object($8::text,$9::text||lpad(i::text,3,'0'),$10::text,$11::text||lpad(i::text,3,'0')),now()-(i::int+$12)*interval '1 minute'
   FROM claims c CROSS JOIN generate_series(1,$6::int)i WHERE c.agency_id=$1 AND c.id=$2 RETURNING id,claim_number`,[agencyId,templateClaimId,actorId,membershipId,prefix,count,status,markerKey,markerPrefix,secretKey,secretPrefix,offset])).rows;
 }
 const adjusterRows=await claims({actorId:adjusterActorId,membershipId:adjusterMembershipId,prefix:query+'-ADJ-',count:26,markerPrefix:query+'-VISIBLE-',secretPrefix:query+'-ADJ-SECRET-'});
 const closedRows=await claims({actorId:adjusterActorId,membershipId:adjusterMembershipId,prefix:query+'-CLOSED-',count:1,status:'closed',offset:100,markerPrefix:query+'-CLOSED-VISIBLE-',secretPrefix:query+'-CLOSED-SECRET-'});
 const adminRows=await claims({actorId:adminActorId,membershipId:adminMembershipId,prefix:query+'-ADMIN-',count:1,offset:200,markerPrefix:query+'-ADMIN-VISIBLE-',secretPrefix:query+'-ADMIN-SECRET-'});
 return Object.freeze({query,markerKey,secretKey,markerLabel,secretLabel,adjusterRows:Object.freeze(adjusterRows),closedRows:Object.freeze(closedRows),adminRows:Object.freeze(adminRows)});
}
