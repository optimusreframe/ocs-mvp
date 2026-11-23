import{randomUUID}from'node:crypto';
export const portalWriteKind=operation=>operation==='portal-request.update'?'update':operation==='portal-appointment.schedule'?'schedule':null;
export const portalWriteOperation=kind=>kind==='update'?'portal-request.update':kind==='schedule'?'portal-appointment.schedule':null;
export async function readPortalWriteIntent(db,actor,kind,keyHash){
 return(await db.query('SELECT id,claim_id AS "claimId",request_id AS "requestId",expected_version AS version,state,request_hash AS "requestHash",record_id AS "recordId" FROM portal_request_write_intents WHERE agency_id=$1 AND actor_id=$2 AND kind=$3 AND key_hash=$4',[actor.agencyId,actor.id,kind,keyHash])).rows[0]??null;
}
export async function sealPortalWriteIntent(db,actor,{kind,keyHash,claimId,requestId,version,state,requestHash=null,recordId=null}){
 const id=randomUUID();await db.query('INSERT INTO portal_request_write_intents(id,agency_id,actor_id,kind,key_hash,claim_id,request_id,expected_version,state,request_hash,record_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[id,actor.agencyId,actor.id,kind,keyHash,claimId,requestId,version,state,requestHash,recordId]);return id;
}
