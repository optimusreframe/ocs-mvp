import {randomUUID} from 'node:crypto';

/** Synthetic Client rows and catalog entries used only by the dedicated Staff browser test. */
export async function seedStaffClientDirectoryViews({admin,agencyId,ownerActorId,recipientActorId}){
 const suffix=randomUUID().replaceAll('-','').slice(0,8).toUpperCase();
 const query='T8CD-'+suffix,decoyQuery='T8CD-DECOY-'+suffix,fieldSuffix=suffix.toLowerCase();
 const sharedKey='directory_marker_'+fieldSuffix,ownerOnlyKey='directory_owner_'+fieldSuffix;
 const sharedLabel=query+' authorized directory marker <b>literal</b>';
 const ownerOnlyLabel=query+' owner-only directory marker <b>literal</b>';
 await admin.query(`INSERT INTO agency_custom_fields(id,agency_id,entity_type,field_key,label,field_type,options,read_roles,write_roles,classification,status,created_by,updated_by)
  VALUES($1,$2,'client',$3,$4,'text','[]'::jsonb,ARRAY['adjuster','assistant'],ARRAY[]::text[],'internal','active',$5,$5)`,
  [randomUUID(),agencyId,sharedKey,sharedLabel,ownerActorId]);
 await admin.query(`INSERT INTO agency_custom_fields(id,agency_id,entity_type,field_key,label,field_type,options,read_roles,write_roles,classification,status,created_by,updated_by)
  VALUES($1,$2,'client',$3,$4,'text','[]'::jsonb,ARRAY['adjuster'],ARRAY[]::text[],'internal','active',$5,$5)`,
  [randomUUID(),agencyId,ownerOnlyKey,ownerOnlyLabel,ownerActorId]);

 async function clients({actorId,prefix,count,status='active',offset=0,markerPrefix,ownerPrefix}){
  return (await admin.query(`INSERT INTO clients(id,agency_id,display_name,status,created_by,custom_values,created_at)
   SELECT gen_random_uuid(),$1,$2||lpad(i::text,3,'0'),$5,$3,
    jsonb_build_object($6::text,$7::text||lpad(i::text,3,'0'),$8::text,$9::text||lpad(i::text,3,'0')),
    now()-(i::int+$10)*interval '1 minute'
   FROM generate_series(1,$4::int)i RETURNING id,display_name,status`,
   [agencyId,prefix,actorId,count,status,sharedKey,markerPrefix,ownerOnlyKey,ownerPrefix,offset])).rows;
 }
 const ownerRows=await clients({actorId:ownerActorId,prefix:query+'-OWNER-',count:26,markerPrefix:query+'-VISIBLE-',ownerPrefix:query+'-OWNER-PRIVATE-'});
 const ownerArchived=await clients({actorId:ownerActorId,prefix:query+'-ARCHIVED-',count:1,status:'archived',offset:100,markerPrefix:query+'-ARCHIVED-VISIBLE-',ownerPrefix:query+'-ARCHIVED-PRIVATE-'});
 const recipientRows=await clients({actorId:recipientActorId,prefix:query+'-RECIPIENT-',count:2,offset:200,markerPrefix:query+'-RECIPIENT-VISIBLE-',ownerPrefix:query+'-RECIPIENT-PRIVATE-'});
 const decoyRows=await clients({actorId:recipientActorId,prefix:decoyQuery+'-',count:1,offset:300,markerPrefix:decoyQuery+'-VISIBLE-',ownerPrefix:decoyQuery+'-PRIVATE-'});
 return Object.freeze({query,decoyQuery,sharedKey,ownerOnlyKey,sharedLabel,ownerOnlyLabel,
  ownerRows:Object.freeze(ownerRows),ownerArchived:Object.freeze(ownerArchived),
  recipientRows:Object.freeze(recipientRows),decoyRows:Object.freeze(decoyRows)});
}
