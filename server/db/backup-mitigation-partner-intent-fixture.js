import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {buildApp} from '../app.js';
import {readMitigationPartnerWriteIntent,sealMitigationPartnerWriteIntent} from '../mitigation-partner-write-intent.js';

const base='/v1/agency/mitigation-partners',hash=value=>createHash('sha256').update(value).digest('hex');
async function facts(db,{actor,partnerId}){
 return {
  partner:(await db.query('SELECT * FROM mitigation_partners WHERE agency_id=$1 AND id=$2',[actor.agencyId,partnerId])).rows,
  intents:(await db.query('SELECT * FROM mitigation_partner_write_intents WHERE agency_id=$1 AND actor_id=$2 ORDER BY kind,key_hash',[actor.agencyId,actor.id])).rows,
  audits:(await db.query("SELECT * FROM audit_events WHERE agency_id=$1 AND actor_id=$2 AND event_type LIKE 'agency.mitigation_partner.%' ORDER BY id",[actor.agencyId,actor.id])).rows,
 };
}
async function withApi(pool,actor,run){
 const app=await buildApp({pool,resolveActor:()=>actor,globalRateLimitMax:10000});
 try{return await run(async(method,url,key,payload,version)=>{
  const response=await app.inject({method,url,headers:{'idempotency-key':key,...(version?{'if-match':'"'+version+'"'}:{})},...(payload?{payload}:{})});
  return {status:response.statusCode,body:response.json()};
 });}finally{await app.close();}
}
const ref=command=>command.kind==='create'?{kind:'create'}:{kind:'update',targetId:command.targetId,version:command.version};
export async function seedRestorableMitigationPartnerIntents(db,{pool,actor}){
 const commands=[
  {kind:'create',key:randomUUID(),payload:{displayName:'T2343 synthetic initial partner'}},
  {kind:'update',key:randomUUID(),version:1,payload:{displayName:'T2343 synthetic revised partner',status:'suspended'}},
  {kind:'create',key:randomUUID(),cancelled:true},
  {kind:'update',key:randomUUID(),version:2,cancelled:true},
  {kind:'update',key:randomUUID(),version:2,payload:{status:'archived'}},
 ];
 let partnerId;
 await withApi(pool,actor,async request=>{
  for(const command of commands){
   if(command.kind==='update')command.targetId=partnerId;
   const result=command.cancelled
    ?await request('POST',base+'/write-intent/cancel',command.key,ref(command))
    :await request(command.kind==='create'?'POST':'PATCH',base+(command.kind==='create'?'':'/'+partnerId),command.key,command.payload,command.version);
   assert.equal(result.status,command.cancelled||command.kind==='update'?200:201,JSON.stringify(result.body));
   if(command.cancelled)assert.equal(result.body.state,'cancelled');
   else {partnerId=result.body.id;assert.equal(result.body.version,command.kind==='create'?1:command.version+1);}
  }
 });
 // Discard only this fixture's transient response cache before encrypting the source.
 const keys=commands.filter(c=>!c.cancelled).map(c=>hash(c.key));
 const purged=await db.query('DELETE FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND idempotency_key=ANY($3::text[])',[actor.agencyId,actor.id,keys]);
 assert.equal(purged.rowCount,3);
 const expected={actor,partnerId,commands},snapshot=await facts(db,expected);
 assert.equal(snapshot.intents.length,5);assert.equal(snapshot.audits.length,5);
 assert.deepEqual(snapshot.partner.map(row=>({status:row.status,version:row.version})),[{status:'archived',version:3}]);
 return {...expected,facts:snapshot};
}
export async function verifyRestoredMitigationPartnerIntents(db,{pool,expected}){
 const {actor,partnerId,commands}=expected;
 assert.deepEqual(await facts(db,expected),expected.facts);
 const scoped=async context=>{await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[context.agencyId,context.id]);};
 await db.query('BEGIN');
 try{
  await scoped(actor);await db.query('SET LOCAL ROLE ocs_app');
  for(const command of commands){
   const row=await readMitigationPartnerWriteIntent(db,actor,command.kind,hash(command.key));
   assert.equal(row.state,command.cancelled?'cancelled':'committed');
   assert.equal(row.targetId,command.targetId??null);assert.equal(row.version,command.version??null);
   assert.equal(row.recordId,command.cancelled?null:partnerId);
  }
  const attempt=async(code,run)=>{await db.query('SAVEPOINT denied');await assert.rejects(run,e=>e.code===code);await db.query('ROLLBACK TO SAVEPOINT denied');};
  await attempt('23505',()=>sealMitigationPartnerWriteIntent(db,actor,{kind:'create',keyHash:hash(commands[0].key),state:'committed',requestHash:hash('synthetic'),recordId:partnerId}));
  await attempt('42501',()=>db.query('UPDATE mitigation_partner_write_intents SET state=state WHERE agency_id=$1',[actor.agencyId]));
  await attempt('42501',()=>db.query('DELETE FROM mitigation_partner_write_intents WHERE agency_id=$1',[actor.agencyId]));
  for(const context of [{...actor,id:randomUUID()},{...actor,agencyId:randomUUID()}]){
   await scoped(context);
   assert.equal((await db.query('SELECT count(*)::int n FROM mitigation_partner_write_intents WHERE agency_id=$1 AND actor_id=$2',[actor.agencyId,actor.id])).rows[0].n,0);
   assert.equal(await readMitigationPartnerWriteIntent(db,actor,'create',hash(commands[0].key)),null);
   await attempt('42501',()=>sealMitigationPartnerWriteIntent(db,actor,{kind:'create',keyHash:hash(randomUUID()),state:'cancelled'}));
  }
  await db.query('ROLLBACK');
 }catch(error){await db.query('ROLLBACK');throw error;}
 const keys=commands.map(c=>hash(c.key));
 assert.equal((await db.query('SELECT count(*)::int n FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND idempotency_key=ANY($3::text[])',[actor.agencyId,actor.id,keys])).rows[0].n,0);
 await withApi(pool,actor,async request=>{
  for(const command of commands){
   const result=await request('GET',base+'/write-intent?'+new URLSearchParams(ref(command)),command.key);
   assert.equal(result.status,200,JSON.stringify(result.body));
   assert.deepEqual(result.body,{kind:command.kind,targetId:command.targetId??null,version:command.version??null,state:command.cancelled?'cancelled':'committed',recordId:command.cancelled?null:partnerId});
   if(command.cancelled){
    const late=await request(command.kind==='create'?'POST':'PATCH',base+(command.kind==='create'?'':'/'+partnerId),command.key,command.kind==='create'?{displayName:'T2343 synthetic fenced late partner'}:{status:'active'},command.version);
    assert.equal(late.status,409);
   }else{
    const replay=await request(command.kind==='create'?'POST':'PATCH',base+(command.kind==='create'?'':'/'+partnerId),command.key,command.payload,command.version);
    assert.equal(replay.status,command.kind==='create'?201:200,JSON.stringify(replay.body));
    assert.equal(replay.body.id,partnerId);assert.equal(replay.body.status,'archived');assert.equal(replay.body.version,3);
    assert.equal(replay.body.displayName,'T2343 synthetic revised partner');
   }
  }
 });
 assert.deepEqual(await facts(db,expected),expected.facts);
 return {catalogRows:1,intents:5,committed:3,cancelled:2,audits:5,exactRowsBeforeAndAfterProbes:true,responseSnapshotsAbsentBeforeBackupAndAfterRestore:true,originalReferencesRead:5,apiLookups:5,apiReplays:3,apiLateFencedWritesDenied:2,archivedVersionPreserved:3,actorAndTenantRlsPreserved:true,foreignInsertDenied:true,spentNonceReuseDenied:true,appUpdateDeleteDenied:true,apiActor:'synthetic-injected',productionEvidence:false};
}
