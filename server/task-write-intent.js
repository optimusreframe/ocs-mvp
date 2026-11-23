import{randomUUID}from'node:crypto';
const operations=Object.freeze({update:'task.update',reopen:'task.reopen','checklist-update':'task.checklist.update'});
export const taskWriteKind=operation=>Object.keys(operations).find(kind=>operations[kind]===operation)??null;
export const taskWriteOperation=kind=>Object.hasOwn(operations,kind)?operations[kind]:null;
export async function readTaskWriteIntent(db,actor,kind,keyHash){return(await db.query('SELECT id,task_id AS "taskId",item_id AS "itemId",expected_version AS version,state,request_hash AS "requestHash",record_id AS "recordId" FROM task_write_intents WHERE agency_id=$1 AND actor_id=$2 AND kind=$3 AND key_hash=$4',[actor.agencyId,actor.id,kind,keyHash])).rows[0]??null}
export async function sealTaskWriteIntent(db,actor,{kind,keyHash,taskId,itemId=null,version,state,requestHash=null,recordId=null}){const id=randomUUID();await db.query('INSERT INTO task_write_intents(id,agency_id,actor_id,kind,key_hash,task_id,item_id,expected_version,state,request_hash,record_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[id,actor.agencyId,actor.id,kind,keyHash,taskId,itemId,version,state,requestHash,recordId]);return id}
