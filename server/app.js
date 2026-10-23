import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { demoActorFromRequest } from './actors.js';
import { assertLoopbackDatabaseUrl, localAppDatabaseUrl } from './db/local-config.js';

const agencyA = '11111111-1111-4111-8111-111111111111';
const permissions = {
  agency_admin: ['clients.read','clients.write','claims.read','claims.write','claims.assign','tasks.write','documents.read','documents.write','activity.read'],
  adjuster: ['clients.read','claims.read','claims.write','claims.assign','tasks.write','documents.read','documents.write','activity.read'],
  assistant: ['clients.read','claims.read','claims.write','tasks.write','documents.read','documents.write','activity.read'],
  accounting: ['clients.read','claims.read','tasks.write','documents.read','activity.read'],
};

const uuid = { type: 'string', format: 'uuid' };
const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });
const errorSchema = object({ error: { type:'string' }, traceId: { type:'string' } }, ['error','traceId']);
const result = (rows) => rows[0] ?? null;

export function buildApp({ pool, resolveActor = demoActorFromRequest } = {}) {
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('This API is restricted to OCS_RUNTIME=local-development.');
  const database = pool ?? new Pool({ connectionString: assertLoopbackDatabaseUrl(localAppDatabaseUrl()).href, max: 5, application_name: 'ocs-local-api' });
  const app = Fastify({ logger: false, genReqId: () => randomUUID(), bodyLimit: 64 * 1024, trustProxy: false });
  app.decorate('db', database);
  app.register(helmet, { contentSecurityPolicy: false });
  app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: 'Not found.', traceId: request.id }));

  app.addHook('preHandler', async (request, reply) => {
    if (request.url === '/healthz') return;
    const actor = await resolveActor(request);
    if (!actor) return reply.code(401).send({ error: 'Demo actor required.', traceId: request.id });
    request.actor = actor;
  });

  async function tx(request, fn) {
    const client = await database.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('ocs.agency_id', $1, true), set_config('ocs.actor_id', $2, true)", [request.actor.agencyId, request.actor.id]);
      const value = await fn(client);
      await client.query('COMMIT');
      return value;
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  function requirePermission(request, reply, permission) {
    if (!permissions[request.actor.role]?.includes(permission)) {
      reply.code(403).send({ error: 'Permission denied.', traceId: request.id }); return false;
    }
    return true;
  }
  const audit = async (db, request, eventType, objectType, objectId, changes = {}) => db.query(
    `INSERT INTO audit_events(id, agency_id, actor_id, event_type, object_type, object_id, result, changes, request_id)
     VALUES($1,$2,$3,$4,$5,$6,'success',$7::jsonb,$8)`,
    [randomUUID(), request.actor.agencyId, request.actor.id, eventType, objectType, objectId, JSON.stringify(changes), request.id]);
  const fail = (status, message) => Object.assign(new Error(message), { statusCode: status, safe: true });
  app.setErrorHandler((error, request, reply) => {
    if (error.validation) return reply.code(400).send({ error: 'Invalid request.', traceId: request.id });
    if (error.safe) return reply.code(error.statusCode).send({ error: error.message, traceId: request.id });
    request.log.error({ err: error, requestId: request.id }, 'Request failed');
    return reply.code(500).send({ error: 'Request failed.', traceId: request.id });
  });

  app.get('/healthz', async () => ({ status: 'ok', runtime: 'local-development', externalServices: false }));
  app.get('/v1/agency', async (request, reply) => {
    if (!requirePermission(request, reply, 'clients.read')) return;
    return tx(request, async db => result((await db.query('SELECT id, display_name AS "displayName", status FROM agencies')).rows));
  });
  app.get('/v1/clients', { schema: { querystring: object({ q:{type:'string',maxLength:100}, limit:{type:'integer',minimum:1,maximum:100,default:25} }), response:{200:{type:'object',properties:{items:{type:'array'},nextCursor:{type:['string','null']}}}} } }, async (request, reply) => {
    if (!requirePermission(request, reply, 'clients.read')) return;
    return tx(request, async db => ({ items: (await db.query(`SELECT id, display_name AS "displayName", email, phone, status FROM clients WHERE ($1::text IS NULL OR display_name ILIKE '%'||$1||'%') ORDER BY display_name LIMIT $2`, [request.query.q ?? null, request.query.limit ?? 25])).rows, nextCursor: null }));
  });
  app.post('/v1/clients', { schema: { body: object({ displayName:{type:'string',minLength:1,maxLength:200}, email:{type:'string',format:'email',maxLength:254}, phone:{type:'string',maxLength:40} }, ['displayName']), response:{201:{type:'object'}} } }, async (request, reply) => {
    if (!requirePermission(request, reply, 'clients.write')) return;
    const id = randomUUID();
    const client = await tx(request, async db => {
      const row = result((await db.query(`INSERT INTO clients(id,agency_id,display_name,email,phone,status) VALUES($1,$2,$3,$4,$5,'active') RETURNING id,display_name AS "displayName",email,phone,status`, [id,request.actor.agencyId,request.body.displayName,request.body.email ?? null,request.body.phone ?? null])).rows);
      await db.query(`INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$1,$3,'active')`, [id,request.actor.agencyId,request.body.displayName]);
      await audit(db,request,'client.created','client',id);
      return row;
    });
    return reply.code(201).send(client);
  });
  app.post('/v1/properties', { schema:{body:object({clientId:uuid,addressLine1:{type:'string',minLength:1,maxLength:200},city:{type:'string',minLength:1,maxLength:100},region:{type:'string',pattern:'^[A-Z]{2}$'},postalCode:{type:'string',minLength:1,maxLength:16}},['clientId','addressLine1','city','region','postalCode'])} }, async (request,reply) => {
    if(!requirePermission(request,reply,'clients.write')) return;
    const id=randomUUID();
    const row=await tx(request,async db=>{
      if(!result((await db.query("SELECT id FROM clients WHERE id=$1 AND status='active'",[request.body.clientId])).rows)) throw fail(404,'Client not found.');
      const created=result((await db.query(`INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,$4,$5,$6,$7,'active') RETURNING id,client_id AS "clientId",address_line1 AS "addressLine1",city,region,postal_code AS "postalCode",status`,[id,request.actor.agencyId,request.body.clientId,request.body.addressLine1,request.body.city,request.body.region,request.body.postalCode])).rows);
      await audit(db,request,'property.created','property',id); return created;
    }); return reply.code(201).send(row);
  });
  app.post('/v1/policies', { schema:{body:object({clientId:uuid,propertyId:uuid,carrierName:{type:'string',minLength:1,maxLength:120},policyNumber:{type:'string',minLength:1,maxLength:100},effectiveDate:{type:'string',format:'date'},expirationDate:{type:'string',format:'date'}},['clientId','propertyId','carrierName','policyNumber','effectiveDate'])} }, async (request,reply) => {
    if(!requirePermission(request,reply,'clients.write')) return;
    const id=randomUUID();
    const row=await tx(request,async db=>{
      const exists=result((await db.query('SELECT id FROM properties WHERE id=$1 AND client_id=$2',[request.body.propertyId,request.body.clientId])).rows);
      if(!exists) throw fail(404,'Property not found.');
      const created=result((await db.query(`INSERT INTO policies(id,agency_id,client_id,property_id,carrier_name,policy_number,effective_date,expiration_date,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'active') RETURNING id,client_id AS "clientId",property_id AS "propertyId",carrier_name AS "carrierName",policy_number AS "policyNumber",effective_date AS "effectiveDate",expiration_date AS "expirationDate",status`,[id,request.actor.agencyId,request.body.clientId,request.body.propertyId,request.body.carrierName,request.body.policyNumber,request.body.effectiveDate,request.body.expirationDate??null])).rows);
      await audit(db,request,'policy.created','policy',id); return created;
    }); return reply.code(201).send(row);
  });
  app.get('/v1/claims', {
    schema: { querystring: object({ status: {type:'string',enum:['open','closed']}, q: {type:'string',maxLength:100}, limit: {type:'integer',minimum:1,maximum:100,default:25} }) }
  }, async (request,reply)=>{
    if(!requirePermission(request,reply,'claims.read')) return;
    return tx(request,async db=>({items:(await db.query(`SELECT c.id,c.client_id AS "clientId", cl.display_name AS "clientName",c.property_id AS "propertyId",c.policy_id AS "policyId",c.loss_type AS "lossType",c.loss_date AS "lossDate",c.region,c.stage,c.status,c.assignee_membership_id AS "assigneeMembershipId",c.version FROM claims c JOIN clients cl ON cl.id=c.client_id WHERE ($1::text IS NULL OR c.status=$1) AND ($2::text IS NULL OR cl.display_name ILIKE '%'||$2||'%' OR c.id::text ILIKE '%'||$2||'%') ORDER BY c.updated_at DESC LIMIT $3`,[request.query.status??null,request.query.q??null,request.query.limit??25])).rows,nextCursor:null}));
  });
  app.post('/v1/claims',{schema:{body:object({clientId:uuid,propertyId:uuid,policyId:{anyOf:[uuid,{type:'null'}]},policyholderIds:{type:'array',items:uuid,minItems:1,maxItems:10},lossType:{type:'string',enum:['water','mold','wind','hurricane','fire','other']},lossDate:{type:'string',format:'date'},region:{type:'string',pattern:'^[A-Z]{2}$'}},['clientId','propertyId','policyholderIds','lossType','lossDate','region'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'claims.write')) return;
    const id=randomUUID();
    const claim=await tx(request,async db=>{
      const related=result((await db.query(`SELECT p.id,p.client_id FROM properties p WHERE p.id=$1 AND p.client_id=$2 AND p.status='active'`,[request.body.propertyId,request.body.clientId])).rows);
      if(!related) throw fail(404,'Property not found for client.');
      if(request.body.policyId && !result((await db.query(`SELECT id FROM policies WHERE id=$1 AND client_id=$2 AND property_id=$3 AND status='active'`,[request.body.policyId,request.body.clientId,request.body.propertyId])).rows)) throw fail(404,'Policy not found for client and property.');
      const holders=(await db.query(`SELECT id FROM policyholders WHERE id=ANY($1::uuid[]) AND client_id=$2 AND status='active'`,[request.body.policyholderIds,request.body.clientId])).rows;
      if(holders.length!==new Set(request.body.policyholderIds).size) throw fail(404,'Policyholder not found for client.');
      const workflow=result((await db.query("SELECT id,version,initial_stage FROM claim_workflows WHERE status='published' ORDER BY version DESC LIMIT 1")).rows);
      if(!workflow) throw fail(409,'No published claim workflow.');
      const row=result((await db.query(`INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'open',$10,$11,$12) RETURNING id,client_id AS "clientId",property_id AS "propertyId",policy_id AS "policyId",loss_type AS "lossType",loss_date AS "lossDate",region,stage,status,version`,[id,request.actor.agencyId,request.body.clientId,request.body.propertyId,request.body.policyId??null,request.body.lossType,request.body.lossDate,request.body.region,workflow.initial_stage,workflow.id,workflow.version,request.actor.id])).rows);
      for(const policyholderId of request.body.policyholderIds) await db.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[request.actor.agencyId,id,policyholderId]);
      await audit(db,request,'claim.created','claim',id,{stage:workflow.initial_stage}); return row;
    }); return reply.code(201).send(claim);
  });
  app.get('/v1/claims/:claimId',{schema:{params:object({claimId:uuid},['claimId'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'claims.read')) return;
    const claim=await tx(request,async db=>result((await db.query(`SELECT id,client_id AS "clientId",property_id AS "propertyId",policy_id AS "policyId",loss_type AS "lossType",loss_date AS "lossDate",region,stage,status,assignee_membership_id AS "assigneeMembershipId",version FROM claims WHERE id=$1`,[request.params.claimId])).rows));
    if(!claim) throw fail(404,'Claim not found.'); reply.header('etag',`"${claim.version}"`); return claim;
  });
  app.patch('/v1/claims/:claimId',{schema:{params:object({claimId:uuid},['claimId']),body:object({lossType:{type:'string',enum:['water','mold','wind','hurricane','fire','other']},lossDate:{type:'string',format:'date'},region:{type:'string',pattern:'^[A-Z]{2}$'},policyId:{anyOf:[uuid,{type:'null'}]}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'claims.write')) return;
    const raw=request.headers['if-match']; const expected=Number(String(raw??'').replaceAll('"',''));
    if(!Number.isInteger(expected)) throw fail(400,'If-Match version required.');
    const claim=await tx(request,async db=>{
      const before=result((await db.query('SELECT id,version FROM claims WHERE id=$1 FOR UPDATE',[request.params.claimId])).rows); if(!before) throw fail(404,'Claim not found.');
      if(before.version!==expected) throw fail(412,'Claim changed; refresh and retry.');
      const fields=request.body; if(!Object.keys(fields).length) throw fail(400,'At least one field is required.');
      if(fields.policyId && !result((await db.query('SELECT id FROM policies WHERE id=$1 AND client_id=(SELECT client_id FROM claims WHERE id=$2) AND property_id=(SELECT property_id FROM claims WHERE id=$2)',[fields.policyId,request.params.claimId])).rows)) throw fail(404,'Policy not found for claim.');
      const updated=result((await db.query(`UPDATE claims SET loss_type=COALESCE($3,loss_type),loss_date=COALESCE($4::date,loss_date),region=COALESCE($5,region),policy_id=CASE WHEN $6::boolean THEN $7::uuid ELSE policy_id END,version=version+1,updated_at=now() WHERE id=$1 AND version=$2 RETURNING id,client_id AS "clientId",property_id AS "propertyId",policy_id AS "policyId",loss_type AS "lossType",loss_date AS "lossDate",region,stage,status,version`,[request.params.claimId,expected,fields.lossType??null,fields.lossDate??null,fields.region??null,Object.hasOwn(fields,'policyId'),fields.policyId??null])).rows);
      await audit(db,request,'claim.updated','claim',updated.id,fields); return updated;
    }); reply.header('etag',`"${claim.version}"`); return claim;
  });
  app.post('/v1/claims/:claimId/assignments',{schema:{params:object({claimId:uuid},['claimId']),body:object({assigneeMembershipId:uuid},['assigneeMembershipId'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'claims.assign')) return;
    const expected=Number(String(request.headers['if-match']??'').replaceAll('"','')); if(!Number.isInteger(expected)) throw fail(400,'If-Match version required.');
    const claim=await tx(request,async db=>{
      const current=result((await db.query('SELECT id,region,version FROM claims WHERE id=$1 FOR UPDATE',[request.params.claimId])).rows); if(!current) throw fail(404,'Claim not found.'); if(current.version!==expected) throw fail(412,'Claim changed; refresh and retry.');
      const member=result((await db.query(`SELECT m.id,m.role FROM memberships m WHERE m.id=$1 AND m.status='active'`,[request.body.assigneeMembershipId])).rows); if(!member) throw fail(404,'Active member not found.');
      if(member.role==='adjuster'&&!result((await db.query(`SELECT id FROM adjuster_licenses WHERE membership_id=$1 AND region=$2 AND status='active' AND valid_from<=CURRENT_DATE AND expires_at>=CURRENT_DATE`,[member.id,current.region])).rows)) throw fail(409,'Assignee lacks an active license for this region.');
      const updated=result((await db.query(`UPDATE claims SET assignee_membership_id=$1,version=version+1,updated_at=now() WHERE id=$2 RETURNING id,stage,status,assignee_membership_id AS "assigneeMembershipId",version`,[member.id,current.id])).rows); await audit(db,request,'claim.assigned','claim',updated.id,{assigneeMembershipId:member.id}); return updated;
    }); reply.header('etag',`"${claim.version}"`); return claim;
  });
  app.post('/v1/claims/:claimId/transitions',{schema:{params:object({claimId:uuid},['claimId']),body:object({transitionKey:{type:'string',minLength:1,maxLength:80}},['transitionKey'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'claims.write')) return;
    const expected=Number(String(request.headers['if-match']??'').replaceAll('"','')); if(!Number.isInteger(expected)) throw fail(400,'If-Match version required.');
    const claim=await tx(request,async db=>{
      const current=result((await db.query(`SELECT c.id,c.stage,c.status,c.version,w.transitions FROM claims c JOIN claim_workflows w ON w.id=c.workflow_id AND w.version=c.workflow_version WHERE c.id=$1 FOR UPDATE OF c`,[request.params.claimId])).rows); if(!current) throw fail(404,'Claim not found.'); if(current.version!==expected) throw fail(412,'Claim changed; refresh and retry.');
      const transition=current.transitions.find(t=>t.key===request.body.transitionKey&&t.from===current.stage); if(!transition) throw fail(409,'Transition is not available from the current stage.');
      if((transition.requiredDocumentTypes??[]).length){const docs=(await db.query(`SELECT document_type FROM documents WHERE claim_id=$1 AND status IN ('available_internal','archived')`,[current.id])).rows.map(r=>r.document_type); const missing=transition.requiredDocumentTypes.filter(type=>!docs.includes(type)); if(missing.length) throw fail(422,'Required document metadata is missing.');}
      const updated=result((await db.query(`UPDATE claims SET stage=$1,status=CASE WHEN $1='closed' THEN 'closed' ELSE 'open' END,version=version+1,updated_at=now() WHERE id=$2 RETURNING id,stage,status,version`,[transition.to,current.id])).rows); await audit(db,request,'claim.transitioned','claim',updated.id,{from:current.stage,to:transition.to,key:transition.key}); return updated;
    }); reply.header('etag',`"${claim.version}"`); return claim;
  });
  app.post('/v1/tasks',{schema:{body:object({claimId:uuid,title:{type:'string',minLength:1,maxLength:200},assigneeMembershipId:uuid,dueAt:{type:['string','null'],format:'date-time'},priority:{type:'string',enum:['low','normal','high','urgent']}},['claimId','title','assigneeMembershipId','priority'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'tasks.write')) return;
    const id=randomUUID(); const row=await tx(request,async db=>{
      if(!result((await db.query('SELECT id FROM claims WHERE id=$1',[request.body.claimId])).rows)) throw fail(404,'Claim not found.');
      if(!result((await db.query("SELECT id FROM memberships WHERE id=$1 AND status='active'",[request.body.assigneeMembershipId])).rows)) throw fail(404,'Active member not found.');
      const task=result((await db.query(`INSERT INTO tasks(id,agency_id,claim_id,title,assignee_membership_id,due_at,priority,status,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,'open',$8) RETURNING id,claim_id AS "claimId",title,assignee_membership_id AS "assigneeMembershipId",due_at AS "dueAt",priority,status,version`,[id,request.actor.agencyId,request.body.claimId,request.body.title,request.body.assigneeMembershipId,request.body.dueAt??null,request.body.priority,request.actor.id])).rows); await audit(db,request,'task.created','task',id); return task;
    }); return reply.code(201).send(row);
  });
  app.post('/v1/claims/:claimId/documents',{schema:{params:object({claimId:uuid},['claimId']),body:object({fileName:{type:'string',minLength:1,maxLength:255},mediaType:{type:'string',minLength:1,maxLength:127},documentType:{type:'string',minLength:1,maxLength:80},byteSize:{type:['integer','null'],minimum:0,maximum:52428800},classification:{type:'string',enum:['internal','customer_shareable','restricted']},policyholderId:{anyOf:[uuid,{type:'null'}]}},['fileName','mediaType','documentType','classification'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'documents.write')) return;
    const id=randomUUID(); const doc=await tx(request,async db=>{
      if(!result((await db.query('SELECT id FROM claims WHERE id=$1',[request.params.claimId])).rows)) throw fail(404,'Claim not found.');
      if(request.body.policyholderId&&!result((await db.query('SELECT 1 FROM claim_policyholders WHERE claim_id=$1 AND policyholder_id=$2',[request.params.claimId,request.body.policyholderId])).rows)) throw fail(404,'Policyholder not linked to claim.');
      const row=result((await db.query(`INSERT INTO documents(id,agency_id,claim_id,document_type,file_name,media_type,byte_size,classification,scan_status,status,visibility,policyholder_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'not_uploaded','metadata_only','internal',$9,$10) RETURNING id,claim_id AS "claimId",document_type AS "documentType",file_name AS "fileName",media_type AS "mediaType",byte_size AS "byteSize",classification,scan_status AS "scanStatus",status,visibility`,[id,request.actor.agencyId,request.params.claimId,request.body.documentType,request.body.fileName,request.body.mediaType,request.body.byteSize??null,request.body.classification,request.body.policyholderId??null,request.actor.id])).rows); await audit(db,request,'document.metadata_registered','document',id,{status:'metadata_only',visibility:'internal'}); return row;
    }); return reply.code(201).send(doc);
  });
  app.get('/v1/activity',{schema:{querystring:object({limit:{type:'integer',minimum:1,maximum:100,default:25}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'activity.read')) return;
    return tx(request,async db=>({items:(await db.query(`SELECT id,event_type AS "eventType",object_type AS "objectType",object_id AS "objectId",result,occurred_at AS "occurredAt",changes FROM audit_events ORDER BY occurred_at DESC LIMIT $1`,[request.query.limit??25])).rows}));
  });
  app.addHook('onClose', async () => { if (!pool) await database.end(); });
  return app;
}
