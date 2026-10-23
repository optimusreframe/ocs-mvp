import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { demoActorFromRequest } from './actors.js';
import { assertLoopbackDatabaseUrl, localAppDatabaseUrl } from './db/local-config.js';

const permissions = {
  agency_admin: ['clients.read','clients.write','claims.read','claims.write','claims.assign','tasks.read','tasks.write','documents.read','documents.write','activity.read','audit.read_all'],
  adjuster: ['clients.read','claims.read','claims.write','claims.assign','tasks.read','tasks.write','documents.read','documents.write','activity.read'],
  assistant: ['clients.read','claims.read','claims.write','tasks.read','tasks.write','documents.read','documents.write','activity.read'],
  accounting: ['clients.read'],
};

const uuid = { type: 'string', format: 'uuid' };
const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });
const result = (rows) => rows[0] ?? null;
const canReadClaimInDemoScope = (actor, claim) => actor.role==='agency_admin'||claim.assigneeMembershipId===actor.membershipId||claim.createdBy===actor.id;
const problem = (request, status, title, detail) => ({
  type: 'about:blank', title, status, ...(detail ? { detail } : {}), traceId: request.id,
});
const encodeCursor = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function decodeCursor(request, token, keys) {
  if (!token) return null;
  try {
    if (token.length > 500) throw new Error('too long');
    const parsed = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).sort().join(',') !== [...keys].sort().join(',')) throw new Error('shape');
    if (keys.some((key) => typeof parsed[key] !== 'string' || parsed[key].length > 255)) throw new Error('value');
    return parsed;
  } catch { throw Object.assign(new Error('The cursor is invalid.'), { statusCode: 400, safe: true }); }
}

export function buildApp({ pool, resolveActor = demoActorFromRequest } = {}) {
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('This API is restricted to OCS_RUNTIME=local-development.');
  const database = pool ?? new Pool({ connectionString: assertLoopbackDatabaseUrl(localAppDatabaseUrl()).href, max: 5, application_name: 'ocs-local-api' });
  const app = Fastify({ logger: false, genReqId: () => randomUUID(), bodyLimit: 64 * 1024, trustProxy: false });
  app.addContentTypeParser('application/merge-patch+json', { parseAs: 'string' }, (request, body, done) => {
    try { done(null, JSON.parse(body)); } catch (error) { done(error); }
  });
  app.decorate('db', database);
  app.register(helmet, { contentSecurityPolicy: false });
  app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
  app.setNotFoundHandler((request, reply) => reply.type('application/problem+json').code(404).send(problem(request,404,'Not Found')));

  app.addHook('preHandler', async (request, reply) => {
    if (request.url === '/healthz') return;
    const actor = await resolveActor(request);
    if (!actor) return reply.type('application/problem+json').code(401).send(problem(request,401,'Unauthorized','A fixed local demo actor is required.'));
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
  function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
    return JSON.stringify(value);
  }
  async function idempotentTx(request, operation, successStatus, fn) {
    const key=request.headers['idempotency-key'];
    if(typeof key!=='string'||key.length<16||key.length>128) throw fail(400,'A valid Idempotency-Key header is required.');
    const requestHash=createHash('sha256').update(canonical({method:request.method,route:request.routeOptions.url,params:request.params,ifMatch:request.headers['if-match']??null,body:request.body??null})).digest('hex');
    return tx(request,async db=>{
      const lockScope=`${request.actor.agencyId}:${request.actor.id}:${operation}:${key}`;
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[lockScope]);
      await db.query('DELETE FROM idempotency_records WHERE agency_id=$1 AND expires_at<=now()',[request.actor.agencyId]);
      // The advisory transaction lock serializes identical actor/tenant/key scopes.
      const prior=result((await db.query(`SELECT request_hash AS "requestHash",response_status AS "responseStatus",response_body AS "responseBody" FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=$4`,[request.actor.agencyId,request.actor.id,operation,key])).rows);
      if(prior){
        if(prior.requestHash!==requestHash) throw fail(409,'Idempotency-Key was already used with a different request.');
        return {status:prior.responseStatus,body:prior.responseBody,replayed:true};
      }
      const body=await fn(db);
      await db.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,now()+interval '24 hours')`,[request.actor.agencyId,request.actor.id,operation,key,requestHash,successStatus,JSON.stringify(body)]);
      return {status:successStatus,body,replayed:false};
    });
  }
  function requirePermission(request, reply, permission) {
    if (!permissions[request.actor.role]?.includes(permission)) {
      reply.type('application/problem+json').code(403).send(problem(request,403,'Forbidden')); return false;
    }
    return true;
  }
  const audit = async (db, request, eventType, objectType, objectId, changes = {}) => db.query(
    `INSERT INTO audit_events(id, agency_id, actor_id, event_type, object_type, object_id, result, changes, request_id)
     VALUES($1,$2,$3,$4,$5,$6,'success',$7::jsonb,$8)`,
    [randomUUID(), request.actor.agencyId, request.actor.id, eventType, objectType, objectId, JSON.stringify(changes), request.id]);
  const fail = (status, message) => Object.assign(new Error(message), { statusCode: status, safe: true });
  app.setErrorHandler((error, request, reply) => {
    if (error.validation) return reply.type('application/problem+json').code(400).send(problem(request,400,'Bad Request','The request does not match the accepted schema.'));
    if (error.safe) return reply.type('application/problem+json').code(error.statusCode).send(problem(request,error.statusCode,error.title ?? ({400:'Bad Request',404:'Not Found',409:'Conflict',412:'Precondition Failed',422:'Unprocessable Content'}[error.statusCode] ?? 'Request Failed'),error.message));
    if (error.code === '23505') return reply.type('application/problem+json').code(409).send(problem(request,409,'Conflict','A record with the same unique value already exists.'));
    if (error.code === '23514') return reply.type('application/problem+json').code(422).send(problem(request,422,'Unprocessable Content','A business rule rejected the change.'));
    request.log.error({ err: error, requestId: request.id }, 'Request failed');
    return reply.type('application/problem+json').code(500).send(problem(request,500,'Internal Server Error'));
  });

  app.get('/healthz', async () => ({ status: 'ok', runtime: 'local-development', externalServices: false }));
  app.get('/v1/agency', async (request, reply) => {
    if (!requirePermission(request, reply, 'clients.read')) return;
    return tx(request, async db => result((await db.query('SELECT id, display_name AS "displayName", status FROM agencies')).rows));
  });
  app.get('/v1/clients', { schema: { querystring: object({ q:{type:'string',maxLength:100}, cursor:{type:'string',maxLength:500}, limit:{type:'integer',minimum:1,maximum:100,default:25} }), response:{200:{type:'object',required:['items','nextCursor'],properties:{items:{type:'array',items:{type:'object',required:['id','displayName','status','version'],properties:{id:uuid,displayName:{type:'string'},email:{type:['string','null']},phone:{type:['string','null']},status:{type:'string'},version:{type:'integer'},createdAt:{type:'string',format:'date-time'}}}},nextCursor:{type:['string','null']}}}} } }, async (request, reply) => {
    if (!requirePermission(request, reply, 'clients.read')) return;
    const cursor=decodeCursor(request,request.query.cursor,['name','id']);
    return tx(request, async db => {
      const rows=(await db.query(`SELECT id, display_name AS "displayName", email, phone, status,version,created_at AS "createdAt" FROM clients WHERE status<>'deleted' AND ($1::text IS NULL OR display_name ILIKE '%'||$1||'%') AND ($2::text IS NULL OR (display_name,id)>($2,$3::uuid)) ORDER BY display_name,id LIMIT $4`, [request.query.q??null,cursor?.name??null,cursor?.id??null,(request.query.limit??25)+1])).rows;
      const hasMore=rows.length>(request.query.limit??25); if(hasMore) rows.pop();
      const last=rows.at(-1); return {items:rows,nextCursor:hasMore&&last?encodeCursor({name:last.displayName,id:last.id}):null};
    });
  });
  app.post('/v1/clients', { schema: { body: object({ displayName:{type:'string',minLength:1,maxLength:200}, email:{anyOf:[{type:'string',format:'email',maxLength:254},{type:'null'}]}, phone:{anyOf:[{type:'string',maxLength:40},{type:'null'}]} }, ['displayName']), response:{201:{type:'object',required:['id','displayName','status','version'],properties:{id:uuid,displayName:{type:'string'},email:{type:['string','null']},phone:{type:['string','null']},status:{type:'string'},version:{type:'integer'},createdAt:{type:'string',format:'date-time'}}}} } }, async (request, reply) => {
    if (!requirePermission(request, reply, 'clients.write')) return;
    const id = randomUUID();
    const outcome = await idempotentTx(request,'client.create',201, async db => {
      const row = result((await db.query(`INSERT INTO clients(id,agency_id,display_name,email,phone,status) VALUES($1,$2,$3,$4,$5,'active') RETURNING id,display_name AS "displayName",email,phone,status,version,created_at AS "createdAt"`, [id,request.actor.agencyId,request.body.displayName,request.body.email ?? null,request.body.phone ?? null])).rows);
      await db.query(`INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$1,$3,'active')`, [id,request.actor.agencyId,request.body.displayName]);
      await audit(db,request,'client.created','client',id);
      return row;
    });
    return reply.code(outcome.status).send(outcome.body);
  });
  app.get('/v1/clients/:clientId',{schema:{params:object({clientId:uuid},['clientId'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'clients.read')) return;
    const client=await tx(request,async db=>result((await db.query(`SELECT id,display_name AS "displayName",email,phone,status,version,created_at AS "createdAt",updated_at AS "updatedAt" FROM clients WHERE id=$1 AND status<>'deleted'`,[request.params.clientId])).rows));
    if(!client) throw fail(404,'Client not found.'); reply.header('etag',`"${client.version}"`); return client;
  });
  app.patch('/v1/clients/:clientId',{schema:{params:object({clientId:uuid},['clientId']),body:object({displayName:{type:'string',minLength:1,maxLength:200},email:{anyOf:[{type:'string',format:'email',maxLength:254},{type:'null'}]},phone:{anyOf:[{type:'string',maxLength:40},{type:'null'}]}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'clients.write')) return;
    const expected=Number(String(request.headers['if-match']??'').replaceAll('"',''));if(!Number.isInteger(expected))throw fail(400,'If-Match version required.');
    const client=await tx(request,async db=>{
      const current=result((await db.query('SELECT id,version FROM clients WHERE id=$1 AND status<>\'deleted\' FOR UPDATE',[request.params.clientId])).rows);if(!current)throw fail(404,'Client not found.');if(current.version!==expected)throw fail(412,'Client changed; refresh and retry.');
      if(!Object.keys(request.body).length)throw fail(400,'At least one field is required.');
      const fields=request.body;
      const updated=result((await db.query(`UPDATE clients SET display_name=COALESCE($3,display_name),email=CASE WHEN $4::boolean THEN $5::text ELSE email END,phone=CASE WHEN $6::boolean THEN $7::text ELSE phone END,version=version+1,updated_at=now() WHERE id=$1 AND version=$2 RETURNING id,display_name AS "displayName",email,phone,status,version,created_at AS "createdAt",updated_at AS "updatedAt"`,[request.params.clientId,expected,fields.displayName??null,Object.hasOwn(fields,'email'),fields.email??null,Object.hasOwn(fields,'phone'),fields.phone??null])).rows);
      await audit(db,request,'client.updated','client',updated.id,{changedFields:Object.keys(fields)});return updated;
    });reply.header('etag',`"${client.version}"`);return client;
  });
  app.delete('/v1/clients/:clientId',{schema:{params:object({clientId:uuid},['clientId'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'clients.write')) return;
    const expected=Number(String(request.headers['if-match']??'').replaceAll('"',''));if(!Number.isInteger(expected))throw fail(400,'If-Match version required.');
    const deleted=await tx(request,async db=>{
      const current=result((await db.query("SELECT id,version FROM clients WHERE id=$1 AND status<>'deleted' FOR UPDATE",[request.params.clientId])).rows);if(!current)throw fail(404,'Client not found.');if(current.version!==expected)throw fail(412,'Client changed; refresh and retry.');
      const updated=result((await db.query("UPDATE clients SET status='deleted',version=version+1,updated_at=now() WHERE id=$1 RETURNING id,status,version",[request.params.clientId])).rows);await audit(db,request,'client.deleted','client',updated.id,{mode:'soft-delete'});return updated;
    });reply.header('etag',`"${deleted.version}"`);return deleted;
  });
  app.post('/v1/properties', { schema:{body:object({clientId:uuid,addressLine1:{type:'string',minLength:1,maxLength:200},city:{type:'string',minLength:1,maxLength:100},region:{type:'string',pattern:'^[A-Z]{2}$'},postalCode:{type:'string',minLength:1,maxLength:16}},['clientId','addressLine1','city','region','postalCode'])} }, async (request,reply) => {
    if(!requirePermission(request,reply,'clients.write')) return;
    const id=randomUUID();
    const outcome=await idempotentTx(request,'property.create',201,async db=>{
      if(!result((await db.query("SELECT id FROM clients WHERE id=$1 AND status='active'",[request.body.clientId])).rows)) throw fail(404,'Client not found.');
      const created=result((await db.query(`INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,$4,$5,$6,$7,'active') RETURNING id,client_id AS "clientId",address_line1 AS "addressLine1",city,region,postal_code AS "postalCode",status,version,created_at AS "createdAt",updated_at AS "updatedAt"`,[id,request.actor.agencyId,request.body.clientId,request.body.addressLine1,request.body.city,request.body.region,request.body.postalCode])).rows);
      await audit(db,request,'property.created','property',id); return created;
    });
    reply.header('etag',`"${outcome.body.version}"`);
    return reply.code(outcome.status).send(outcome.body);
  });
  app.get('/v1/claims/:claimId/documents',{schema:{params:object({claimId:uuid},['claimId']),querystring:object({documentType:{type:'string',maxLength:80},status:{type:'string',enum:['metadata_only','quarantined','available_internal','archived']},classification:{type:'string',enum:['internal','customer_shareable','restricted']},q:{type:'string',maxLength:100},cursor:{type:'string',maxLength:500},limit:{type:'integer',minimum:1,maximum:100,default:25}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'documents.read'))return;
    const cursor=decodeCursor(request,request.query.cursor,['createdAt','id']);
    if(cursor&&(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.createdAt)||!Number.isFinite(Date.parse(cursor.createdAt))||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor.id)))throw fail(400,'The cursor is invalid.');
    return tx(request,async db=>{
      const claim=result((await db.query('SELECT id,assignee_membership_id AS "assigneeMembershipId",created_by AS "createdBy" FROM claims WHERE id=$1',[request.params.claimId])).rows);
      if(!claim||!canReadClaimInDemoScope(request.actor,claim))throw fail(404,'Claim not found.');
      const rows=(await db.query(`SELECT d.id,d.claim_id AS "claimId",d.document_type AS "documentType",d.file_name AS "fileName",d.media_type AS "mediaType",d.byte_size AS "byteSize",d.classification,d.scan_status AS "scanStatus",d.status,d.visibility,d.content_version AS version,d.visibility_revision AS "visibilityRevision",d.created_at AS "createdAt",d.updated_at AS "updatedAt",to_char(d.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorCreatedAt" FROM documents d WHERE d.claim_id=$1 AND ($2::text IS NULL OR d.document_type=$2) AND ($3::text IS NULL OR d.status=$3) AND ($4::text IS NULL OR d.classification=$4) AND ($5::text IS NULL OR d.file_name ILIKE '%'||$5||'%') AND ($6::timestamptz IS NULL OR (d.created_at,d.id)<($6::timestamptz,$7::uuid)) ORDER BY d.created_at DESC,d.id DESC LIMIT $8`,[request.params.claimId,request.query.documentType??null,request.query.status??null,request.query.classification??null,request.query.q??null,cursor?.createdAt??null,cursor?.id??null,(request.query.limit??25)+1])).rows;
      const hasMore=rows.length>(request.query.limit??25);if(hasMore)rows.pop();
      const last=rows.at(-1);return {items:rows.map(({cursorCreatedAt,...item})=>item),nextCursor:hasMore&&last?encodeCursor({createdAt:last.cursorCreatedAt,id:last.id}):null};
    });
  });
  app.get('/v1/claims/:claimId/documents/:documentId',{schema:{params:object({claimId:uuid,documentId:uuid},['claimId','documentId'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'documents.read'))return;
    const document=await tx(request,async db=>{
      const row=result((await db.query(`SELECT d.id,d.claim_id AS "claimId",c.assignee_membership_id AS "assigneeMembershipId",c.created_by AS "claimCreatedBy",d.document_type AS "documentType",d.file_name AS "fileName",d.media_type AS "mediaType",d.byte_size AS "byteSize",d.classification,d.scan_status AS "scanStatus",d.status,d.visibility,d.content_version AS version,d.visibility_revision AS "visibilityRevision",d.created_at AS "createdAt",d.updated_at AS "updatedAt" FROM documents d JOIN claims c ON c.agency_id=d.agency_id AND c.id=d.claim_id WHERE d.claim_id=$1 AND d.id=$2`,[request.params.claimId,request.params.documentId])).rows);
      if(!row||!canReadClaimInDemoScope(request.actor,{assigneeMembershipId:row.assigneeMembershipId,createdBy:row.claimCreatedBy}))throw fail(404,'Document not found.');
      const {assigneeMembershipId,claimCreatedBy,...visible}=row;return visible;
    });
    reply.header('etag',`"${document.version}-${document.visibilityRevision}"`);
    return document;
  });
  app.get('/v1/properties',{schema:{querystring:object({clientId:uuid,region:{type:'string',pattern:'^[A-Z]{2}$'},status:{type:'string',enum:['active','archived']},q:{type:'string',maxLength:100},cursor:{type:'string',maxLength:500},limit:{type:'integer',minimum:1,maximum:100,default:25}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'clients.read')) return;
    const cursor=decodeCursor(request,request.query.cursor,['updatedAt','id']);
    if(cursor&&(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.updatedAt)||!Number.isFinite(Date.parse(cursor.updatedAt))||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor.id))) throw fail(400,'The cursor is invalid.');
    if(cursor&&(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.updatedAt)||!Number.isFinite(Date.parse(cursor.updatedAt))||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor.id))) throw fail(400,'The cursor is invalid.');
    return tx(request,async db=>{
      const rows=(await db.query(`SELECT id,client_id AS "clientId",address_line1 AS "addressLine1",city,region,postal_code AS "postalCode",status,version,created_at AS "createdAt",to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt" FROM properties WHERE status IN ('active','archived') AND ($1::uuid IS NULL OR client_id=$1) AND ($2::text IS NULL OR region=$2) AND ($3::text IS NULL OR status=$3) AND ($4::text IS NULL OR address_line1 ILIKE '%'||$4||'%' OR city ILIKE '%'||$4||'%' OR postal_code ILIKE '%'||$4||'%') AND ($5::timestamptz IS NULL OR (updated_at,id)<($5::timestamptz,$6::uuid)) ORDER BY updated_at DESC,id DESC LIMIT $7`,[request.query.clientId??null,request.query.region??null,request.query.status??null,request.query.q??null,cursor?.updatedAt??null,cursor?.id??null,(request.query.limit??25)+1])).rows;
      const hasMore=rows.length>(request.query.limit??25);if(hasMore)rows.pop();
      const last=rows.at(-1);return {items:rows,nextCursor:hasMore&&last?encodeCursor({updatedAt:last.updatedAt,id:last.id}):null};
    });
  });
  app.get('/v1/properties/:propertyId',{schema:{params:object({propertyId:uuid},['propertyId'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'clients.read')) return;
    const property=await tx(request,async db=>result((await db.query(`SELECT id,client_id AS "clientId",address_line1 AS "addressLine1",city,region,postal_code AS "postalCode",status,version,created_at AS "createdAt",updated_at AS "updatedAt" FROM properties WHERE id=$1 AND status<>'deleted'`,[request.params.propertyId])).rows));
    if(!property) throw fail(404,'Property not found.');
    reply.header('etag',`"${property.version}"`);return property;
  });
  app.patch('/v1/properties/:propertyId',{schema:{params:object({propertyId:uuid},['propertyId']),body:object({addressLine1:{type:'string',minLength:1,maxLength:200},city:{type:'string',minLength:1,maxLength:100},region:{type:'string',pattern:'^[A-Z]{2}$'},postalCode:{type:'string',minLength:1,maxLength:16},status:{type:'string',enum:['active','archived']}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'clients.write')) return;
    const expected=Number(String(request.headers['if-match']??'').replaceAll('"',''));if(!Number.isInteger(expected))throw fail(400,'If-Match version required.');
    const outcome=await idempotentTx(request,'property.update',200,async db=>{
      const current=result((await db.query("SELECT id,status,version FROM properties WHERE id=$1 AND status<>'deleted' FOR UPDATE",[request.params.propertyId])).rows);
      if(!current)throw fail(404,'Property not found.');if(current.version!==expected)throw fail(412,'Property changed; refresh and retry.');
      const fields=request.body;if(!Object.keys(fields).length)throw fail(400,'At least one field is required.');
      const updated=result((await db.query(`UPDATE properties SET address_line1=COALESCE($3,address_line1),city=COALESCE($4,city),region=COALESCE($5,region),postal_code=COALESCE($6,postal_code),status=COALESCE($7,status),version=version+1,updated_at=now() WHERE id=$1 AND version=$2 RETURNING id,client_id AS "clientId",address_line1 AS "addressLine1",city,region,postal_code AS "postalCode",status,version,created_at AS "createdAt",updated_at AS "updatedAt"`,[request.params.propertyId,expected,fields.addressLine1??null,fields.city??null,fields.region??null,fields.postalCode??null,fields.status??null])).rows);
      await audit(db,request,updated.status==='archived'&&current.status!=='archived'?'property.archived':'property.updated','property',updated.id,{changedFields:Object.keys(fields),previousStatus:current.status,status:updated.status});return updated;
    });
    reply.header('etag',`"${outcome.body.version}"`);return reply.code(outcome.status).send(outcome.body);
  });
  app.post('/v1/policies', { schema:{body:object({clientId:uuid,propertyId:uuid,carrierName:{type:'string',minLength:1,maxLength:120},policyNumber:{type:'string',minLength:1,maxLength:100},effectiveDate:{type:'string',format:'date'},expirationDate:{type:'string',format:'date'}},['clientId','propertyId','carrierName','policyNumber','effectiveDate'])} }, async (request,reply) => {
    if(!requirePermission(request,reply,'clients.write')) return;
    const id=randomUUID();
    const outcome=await idempotentTx(request,'policy.create',201,async db=>{
      const exists=result((await db.query(`SELECT p.id FROM properties p JOIN clients c ON c.agency_id=p.agency_id AND c.id=p.client_id WHERE p.id=$1 AND p.client_id=$2 AND p.status='active' AND c.status='active'`,[request.body.propertyId,request.body.clientId])).rows);
      if(!exists) throw fail(404,'Property not found.');
      const created=result((await db.query(`INSERT INTO policies(id,agency_id,client_id,property_id,carrier_name,policy_number,effective_date,expiration_date,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'active') RETURNING id,client_id AS "clientId",property_id AS "propertyId",carrier_name AS "carrierName",effective_date AS "effectiveDate",expiration_date AS "expirationDate",status,version,created_at AS "createdAt",updated_at AS "updatedAt"`,[id,request.actor.agencyId,request.body.clientId,request.body.propertyId,request.body.carrierName,request.body.policyNumber,request.body.effectiveDate,request.body.expirationDate??null])).rows);
      await audit(db,request,'policy.created','policy',id); return created;
    }); return reply.code(outcome.status).send(outcome.body);
  });
  app.get('/v1/policies',{schema:{querystring:object({clientId:uuid,propertyId:uuid,status:{type:'string',enum:['active','archived']},q:{type:'string',maxLength:100},cursor:{type:'string',maxLength:500},limit:{type:'integer',minimum:1,maximum:100,default:25}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'clients.read')) return;
    const cursor=decodeCursor(request,request.query.cursor,['updatedAt','id']);
    if(cursor&&(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.updatedAt)||!Number.isFinite(Date.parse(cursor.updatedAt))||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor.id))) throw fail(400,'The cursor is invalid.');
    return tx(request,async db=>{
      const rows=(await db.query(`SELECT id,client_id AS "clientId",property_id AS "propertyId",carrier_name AS "carrierName",effective_date AS "effectiveDate",expiration_date AS "expirationDate",status,version,created_at AS "createdAt",to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt" FROM policies WHERE status IN ('active','archived') AND ($1::uuid IS NULL OR client_id=$1) AND ($2::uuid IS NULL OR property_id=$2) AND ($3::text IS NULL OR status=$3) AND ($4::text IS NULL OR carrier_name ILIKE '%'||$4||'%') AND ($5::timestamptz IS NULL OR (updated_at,id)<($5::timestamptz,$6::uuid)) ORDER BY updated_at DESC,id DESC LIMIT $7`,[request.query.clientId??null,request.query.propertyId??null,request.query.status??null,request.query.q??null,cursor?.updatedAt??null,cursor?.id??null,(request.query.limit??25)+1])).rows;
      const hasMore=rows.length>(request.query.limit??25);if(hasMore)rows.pop();
      const last=rows.at(-1);return {items:rows,nextCursor:hasMore&&last?encodeCursor({updatedAt:last.updatedAt,id:last.id}):null};
    });
  });
  app.get('/v1/policies/:policyId',{schema:{params:object({policyId:uuid},['policyId'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'clients.read')) return;
    const policy=await tx(request,async db=>result((await db.query(`SELECT id,client_id AS "clientId",property_id AS "propertyId",carrier_name AS "carrierName",effective_date AS "effectiveDate",expiration_date AS "expirationDate",status,version,created_at AS "createdAt",updated_at AS "updatedAt" FROM policies WHERE id=$1 AND status<>'deleted'`,[request.params.policyId])).rows));
    if(!policy)throw fail(404,'Policy not found.');
    reply.header('etag',`"${policy.version}"`);return policy;
  });
  app.patch('/v1/policies/:policyId',{schema:{params:object({policyId:uuid},['policyId']),body:object({carrierName:{type:'string',minLength:1,maxLength:120},policyNumber:{type:'string',minLength:1,maxLength:100},effectiveDate:{type:'string',format:'date'},expirationDate:{anyOf:[{type:'string',format:'date'},{type:'null'}]},status:{type:'string',enum:['active','archived']}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'clients.write'))return;
    const expected=Number(String(request.headers['if-match']??'').replaceAll('"',''));if(!Number.isInteger(expected))throw fail(400,'If-Match version required.');
    const outcome=await idempotentTx(request,'policy.update',200,async db=>{
      const current=result((await db.query("SELECT id,status,version FROM policies WHERE id=$1 AND status<>'deleted' FOR UPDATE",[request.params.policyId])).rows);
      if(!current)throw fail(404,'Policy not found.');if(current.version!==expected)throw fail(412,'Policy changed; refresh and retry.');
      const fields=request.body;if(!Object.keys(fields).length)throw fail(400,'At least one field is required.');
      const updated=result((await db.query(`UPDATE policies SET carrier_name=COALESCE($3,carrier_name),policy_number=CASE WHEN $4::boolean THEN $5::text ELSE policy_number END,effective_date=COALESCE($6::date,effective_date),expiration_date=CASE WHEN $7::boolean THEN $8::date ELSE expiration_date END,status=COALESCE($9,status),version=version+1,updated_at=now() WHERE id=$1 AND version=$2 RETURNING id,client_id AS "clientId",property_id AS "propertyId",carrier_name AS "carrierName",effective_date AS "effectiveDate",expiration_date AS "expirationDate",status,version,created_at AS "createdAt",updated_at AS "updatedAt"`,[request.params.policyId,expected,fields.carrierName??null,Object.hasOwn(fields,'policyNumber'),fields.policyNumber??null,fields.effectiveDate??null,Object.hasOwn(fields,'expirationDate'),fields.expirationDate??null,fields.status??null])).rows);
      await audit(db,request,updated.status==='archived'&&current.status!=='archived'?'policy.archived':'policy.updated','policy',updated.id,{changedFields:Object.keys(fields),previousStatus:current.status,status:updated.status});return updated;
    });
    reply.header('etag',`"${outcome.body.version}"`);return reply.code(outcome.status).send(outcome.body);
  });
  app.get('/v1/claims', {
    schema: { querystring: object({ status: {type:'string',enum:['open','closed']}, q: {type:'string',maxLength:100}, cursor:{type:'string',maxLength:500}, limit: {type:'integer',minimum:1,maximum:100,default:25} }) }
  }, async (request,reply)=>{
    if(!requirePermission(request,reply,'claims.read')) return;
    const cursor=decodeCursor(request,request.query.cursor,['updatedAt','id']);
    return tx(request,async db=>{
      const rows=(await db.query(`SELECT c.id,c.client_id AS "clientId", cl.display_name AS "clientName",c.property_id AS "propertyId",c.policy_id AS "policyId",(SELECT COALESCE(json_agg(cph.policyholder_id ORDER BY cph.policyholder_id),'[]'::json) FROM claim_policyholders cph WHERE cph.claim_id=c.id) AS "policyholderIds",c.loss_type AS "lossType",c.loss_date AS "lossDate",c.region,c.stage,c.status,c.assignee_membership_id AS "assigneeMembershipId",c.version,c.created_at AS "createdAt",to_char(c.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt" FROM claims c JOIN clients cl ON cl.agency_id=c.agency_id AND cl.id=c.client_id WHERE ($1::text IS NULL OR c.status=$1) AND ($2::text IS NULL OR cl.display_name ILIKE '%'||$2||'%' OR c.id::text ILIKE '%'||$2||'%') AND ($3::timestamptz IS NULL OR (c.updated_at,c.id)<($3::timestamptz,$4::uuid)) ORDER BY c.updated_at DESC,c.id DESC LIMIT $5`,[request.query.status??null,request.query.q??null,cursor?.updatedAt??null,cursor?.id??null,(request.query.limit??25)+1])).rows;
      const hasMore=rows.length>(request.query.limit??25); if(hasMore) rows.pop();
      const last=rows.at(-1); return {items:rows.map(({updatedAt,...item})=>item),nextCursor:hasMore&&last?encodeCursor({updatedAt:last.updatedAt,id:last.id}):null};
    });
  });
  app.post('/v1/claims',{schema:{body:object({clientId:uuid,propertyId:uuid,policyId:{anyOf:[uuid,{type:'null'}]},policyholderIds:{type:'array',items:uuid,minItems:1,maxItems:10},lossType:{type:'string',enum:['water','mold','wind','hurricane','fire','other']},lossDate:{type:'string',format:'date'},region:{type:'string',pattern:'^[A-Z]{2}$'}},['clientId','propertyId','policyholderIds','lossType','lossDate','region'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'claims.write')) return;
    const id=randomUUID();
    const outcome=await idempotentTx(request,'claim.create',201,async db=>{
      const related=result((await db.query(`SELECT p.id,p.client_id FROM properties p JOIN clients c ON c.agency_id=p.agency_id AND c.id=p.client_id WHERE p.id=$1 AND p.client_id=$2 AND p.status='active' AND c.status='active'`,[request.body.propertyId,request.body.clientId])).rows);
      if(!related) throw fail(404,'Property not found for client.');
      if(request.body.policyId && !result((await db.query(`SELECT id FROM policies WHERE id=$1 AND client_id=$2 AND property_id=$3 AND status='active'`,[request.body.policyId,request.body.clientId,request.body.propertyId])).rows)) throw fail(404,'Policy not found for client and property.');
      const holders=(await db.query(`SELECT id FROM policyholders WHERE id=ANY($1::uuid[]) AND client_id=$2 AND status='active'`,[request.body.policyholderIds,request.body.clientId])).rows;
      if(holders.length!==new Set(request.body.policyholderIds).size) throw fail(404,'Policyholder not found for client.');
      const workflow=result((await db.query("SELECT id,version,initial_stage FROM claim_workflows WHERE status='published' ORDER BY version DESC LIMIT 1")).rows);
      if(!workflow) throw fail(409,'No published claim workflow.');
      const row=result((await db.query(`INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'open',$10,$11,$12) RETURNING id,client_id AS "clientId",property_id AS "propertyId",policy_id AS "policyId",loss_type AS "lossType",loss_date AS "lossDate",region,stage,status,version,created_at AS "createdAt"`,[id,request.actor.agencyId,request.body.clientId,request.body.propertyId,request.body.policyId??null,request.body.lossType,request.body.lossDate,request.body.region,workflow.initial_stage,workflow.id,workflow.version,request.actor.id])).rows);
      for(const policyholderId of request.body.policyholderIds) await db.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[request.actor.agencyId,id,policyholderId]);
      row.policyholderIds=request.body.policyholderIds;
      await audit(db,request,'claim.created','claim',id,{stage:workflow.initial_stage}); return row;
    }); return reply.code(outcome.status).send(outcome.body);
  });
  app.get('/v1/claims/:claimId',{schema:{params:object({claimId:uuid},['claimId'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'claims.read')) return;
    const claim=await tx(request,async db=>result((await db.query(`SELECT c.id,c.client_id AS "clientId",c.property_id AS "propertyId",c.policy_id AS "policyId",(SELECT COALESCE(json_agg(cph.policyholder_id ORDER BY cph.policyholder_id),'[]'::json) FROM claim_policyholders cph WHERE cph.claim_id=c.id) AS "policyholderIds",c.loss_type AS "lossType",c.loss_date AS "lossDate",c.region,c.stage,c.status,c.assignee_membership_id AS "assigneeMembershipId",c.version,c.created_at AS "createdAt" FROM claims c WHERE c.id=$1`,[request.params.claimId])).rows));
    if(!claim) throw fail(404,'Claim not found.'); reply.header('etag',`"${claim.version}"`); return claim;
  });
  app.get('/v1/claims/:claimId/activity',{schema:{params:object({claimId:uuid},['claimId']),querystring:object({cursor:{type:'string',maxLength:500},limit:{type:'integer',minimum:1,maximum:100,default:25}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'claims.read')||!requirePermission(request,reply,'activity.read'))return;
    const cursor=decodeCursor(request,request.query.cursor,['occurredAt','id']);
    if(cursor&&(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.occurredAt)||!Number.isFinite(Date.parse(cursor.occurredAt))||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor.id)))throw fail(400,'The cursor is invalid.');
    return tx(request,async db=>{
      const claim=result((await db.query('SELECT id,assignee_membership_id AS "assigneeMembershipId",created_by AS "createdBy" FROM claims WHERE id=$1',[request.params.claimId])).rows);
      if(!claim||!canReadClaimInDemoScope(request.actor,claim))throw fail(404,'Claim not found.');
      const rows=(await db.query(`SELECT e.id,e.event_type AS "eventType",e.object_type AS "objectType",e.object_id AS "objectId",e.result,to_char(e.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "occurredAt" FROM audit_events e WHERE ((e.object_type='claim' AND e.object_id=$1) OR (e.object_type='task' AND EXISTS(SELECT 1 FROM tasks t WHERE t.id=e.object_id AND t.claim_id=$1)) OR (e.object_type='document' AND EXISTS(SELECT 1 FROM documents d WHERE d.id=e.object_id AND d.claim_id=$1))) AND ($2::timestamptz IS NULL OR (e.occurred_at,e.id)<($2::timestamptz,$3::uuid)) ORDER BY e.occurred_at DESC,e.id DESC LIMIT $4`,[request.params.claimId,cursor?.occurredAt??null,cursor?.id??null,(request.query.limit??25)+1])).rows;
      const hasMore=rows.length>(request.query.limit??25);if(hasMore)rows.pop();const last=rows.at(-1);
      return {items:rows,nextCursor:hasMore&&last?encodeCursor({occurredAt:last.occurredAt,id:last.id}):null};
    });
  });
  app.patch('/v1/claims/:claimId',{schema:{params:object({claimId:uuid},['claimId']),body:object({lossType:{type:'string',enum:['water','mold','wind','hurricane','fire','other']},lossDate:{type:'string',format:'date'},region:{type:'string',pattern:'^[A-Z]{2}$'},policyId:{anyOf:[uuid,{type:'null'}]}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'claims.write')) return;
    const raw=request.headers['if-match']; const expected=Number(String(raw??'').replaceAll('"',''));
    if(!Number.isInteger(expected)) throw fail(400,'If-Match version required.');
    const outcome=await idempotentTx(request,'claim.update',200,async db=>{
      const before=result((await db.query('SELECT id,version FROM claims WHERE id=$1 FOR UPDATE',[request.params.claimId])).rows); if(!before) throw fail(404,'Claim not found.');
      if(before.version!==expected) throw fail(412,'Claim changed; refresh and retry.');
      const fields=request.body; if(!Object.keys(fields).length) throw fail(400,'At least one field is required.');
      if(fields.policyId && !result((await db.query('SELECT id FROM policies WHERE id=$1 AND client_id=(SELECT client_id FROM claims WHERE id=$2) AND property_id=(SELECT property_id FROM claims WHERE id=$2)',[fields.policyId,request.params.claimId])).rows)) throw fail(404,'Policy not found for claim.');
      const updated=result((await db.query(`UPDATE claims SET loss_type=COALESCE($3,loss_type),loss_date=COALESCE($4::date,loss_date),region=COALESCE($5,region),policy_id=CASE WHEN $6::boolean THEN $7::uuid ELSE policy_id END,version=version+1,updated_at=now() WHERE id=$1 AND version=$2 RETURNING id,client_id AS "clientId",property_id AS "propertyId",policy_id AS "policyId",loss_type AS "lossType",loss_date AS "lossDate",region,stage,status,version,created_at AS "createdAt"`,[request.params.claimId,expected,fields.lossType??null,fields.lossDate??null,fields.region??null,Object.hasOwn(fields,'policyId'),fields.policyId??null])).rows);
      updated.policyholderIds=(await db.query(`SELECT policyholder_id FROM claim_policyholders WHERE claim_id=$1 ORDER BY policyholder_id`,[request.params.claimId])).rows.map(item=>item.policyholder_id);
      await audit(db,request,'claim.updated','claim',updated.id,fields); return updated;
    }); reply.header('etag',`"${outcome.body.version}"`); return reply.code(outcome.status).send(outcome.body);
  });
  app.post('/v1/claims/:claimId/assignments',{schema:{params:object({claimId:uuid},['claimId']),body:object({assigneeMembershipId:uuid},['assigneeMembershipId'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'claims.assign')) return;
    const expected=Number(String(request.headers['if-match']??'').replaceAll('"','')); if(!Number.isInteger(expected)) throw fail(400,'If-Match version required.');
    const outcome=await idempotentTx(request,'claim.assign',200,async db=>{
      const current=result((await db.query('SELECT id,region,version FROM claims WHERE id=$1 FOR UPDATE',[request.params.claimId])).rows); if(!current) throw fail(404,'Claim not found.'); if(current.version!==expected) throw fail(412,'Claim changed; refresh and retry.');
      const member=result((await db.query(`SELECT m.id,m.role FROM memberships m WHERE m.id=$1 AND m.status='active'`,[request.body.assigneeMembershipId])).rows); if(!member) throw fail(404,'Active member not found.');
      if(member.role==='adjuster'&&!result((await db.query(`SELECT id FROM adjuster_licenses WHERE membership_id=$1 AND region=$2 AND status='active' AND valid_from<=CURRENT_DATE AND expires_at>=CURRENT_DATE`,[member.id,current.region])).rows)) throw fail(409,'Assignee lacks an active license for this region.');
      const updated=result((await db.query(`UPDATE claims SET assignee_membership_id=$1,version=version+1,updated_at=now() WHERE id=$2 RETURNING id,stage,status,assignee_membership_id AS "assigneeMembershipId",version`,[member.id,current.id])).rows); await audit(db,request,'claim.assigned','claim',updated.id,{assigneeMembershipId:member.id}); return updated;
    }); reply.header('etag',`"${outcome.body.version}"`); return reply.code(outcome.status).send(outcome.body);
  });
  app.post('/v1/claims/:claimId/transitions',{schema:{params:object({claimId:uuid},['claimId']),body:object({transitionKey:{type:'string',minLength:1,maxLength:80}},['transitionKey'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'claims.write')) return;
    const expected=Number(String(request.headers['if-match']??'').replaceAll('"','')); if(!Number.isInteger(expected)) throw fail(400,'If-Match version required.');
    const outcome=await idempotentTx(request,'claim.transition',200,async db=>{
      const current=result((await db.query(`SELECT c.id,c.stage,c.status,c.version,w.transitions FROM claims c JOIN claim_workflows w ON w.id=c.workflow_id AND w.version=c.workflow_version WHERE c.id=$1 FOR UPDATE OF c`,[request.params.claimId])).rows); if(!current) throw fail(404,'Claim not found.'); if(current.version!==expected) throw fail(412,'Claim changed; refresh and retry.');
      const transition=current.transitions.find(t=>t.key===request.body.transitionKey&&t.from===current.stage); if(!transition) throw fail(409,'Transition is not available from the current stage.');
      if((transition.requiredDocumentTypes??[]).length){const docs=(await db.query(`SELECT document_type FROM documents WHERE claim_id=$1 AND status IN ('available_internal','archived')`,[current.id])).rows.map(r=>r.document_type); const missing=transition.requiredDocumentTypes.filter(type=>!docs.includes(type)); if(missing.length) throw fail(422,'Required document metadata is missing.');}
      const updated=result((await db.query(`UPDATE claims SET stage=$1,status=CASE WHEN $1='closed' THEN 'closed' ELSE 'open' END,version=version+1,updated_at=now() WHERE id=$2 RETURNING id,stage,status,version`,[transition.to,current.id])).rows); await audit(db,request,'claim.transitioned','claim',updated.id,{from:current.stage,to:transition.to,key:transition.key}); return updated;
    }); reply.header('etag',`"${outcome.body.version}"`); return reply.code(outcome.status).send(outcome.body);
  });
  app.post('/v1/tasks',{schema:{body:object({claimId:uuid,title:{type:'string',minLength:1,maxLength:200},assigneeMembershipId:uuid,dueAt:{type:['string','null'],format:'date-time'},priority:{type:'string',enum:['low','normal','high','urgent']}},['claimId','title','assigneeMembershipId','priority'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'tasks.write')) return;
    const id=randomUUID(); const outcome=await idempotentTx(request,'task.create',201,async db=>{
      const claim=result((await db.query('SELECT id,assignee_membership_id AS "assigneeMembershipId",created_by AS "createdBy" FROM claims WHERE id=$1',[request.body.claimId])).rows);
      if(!claim) throw fail(404,'Claim not found.');
      if(request.actor.role!=='agency_admin'&&claim.assigneeMembershipId!==request.actor.membershipId&&claim.createdBy!==request.actor.id) throw fail(404,'Claim not found.');
      if(!result((await db.query("SELECT id FROM memberships WHERE id=$1 AND status='active'",[request.body.assigneeMembershipId])).rows)) throw fail(404,'Active member not found.');
      const task=result((await db.query(`INSERT INTO tasks(id,agency_id,claim_id,title,assignee_membership_id,due_at,priority,status,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,'open',$8) RETURNING id,claim_id AS "claimId",title,assignee_membership_id AS "assigneeMembershipId",due_at AS "dueAt",priority,status,version,created_at AS "createdAt"`,[id,request.actor.agencyId,request.body.claimId,request.body.title,request.body.assigneeMembershipId,request.body.dueAt??null,request.body.priority,request.actor.id])).rows); await audit(db,request,'task.created','task',id); return task;
    }); return reply.code(outcome.status).send(outcome.body);
  });
  app.get('/v1/tasks',{schema:{querystring:object({claimId:uuid,status:{type:'string',enum:['open','in_progress','blocked','done','cancelled']},assigneeMembershipId:uuid,q:{type:'string',maxLength:100},cursor:{type:'string',maxLength:500},limit:{type:'integer',minimum:1,maximum:100,default:25}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'tasks.read')) return;
    const cursor=decodeCursor(request,request.query.cursor,['updatedAt','id']);
    if(cursor&&(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.updatedAt)||!Number.isFinite(Date.parse(cursor.updatedAt))||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor.id))) throw fail(400,'The cursor is invalid.');
    return tx(request,async db=>{
      const rows=(await db.query(`SELECT t.id,t.claim_id AS "claimId",t.title,t.assignee_membership_id AS "assigneeMembershipId",t.due_at AS "dueAt",t.priority,t.status,t.version,t.created_at AS "createdAt",to_char(t.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt" FROM tasks t WHERE ($1::uuid IS NULL OR t.claim_id=$1) AND ($2::text IS NULL OR t.status=$2) AND ($3::uuid IS NULL OR t.assignee_membership_id=$3) AND ($4::text IS NULL OR t.title ILIKE '%'||$4||'%') AND ($5::boolean OR t.assignee_membership_id=$6 OR t.created_by=$7) AND ($8::timestamptz IS NULL OR (t.updated_at,t.id)<($8::timestamptz,$9::uuid)) ORDER BY t.updated_at DESC,t.id DESC LIMIT $10`,[request.query.claimId??null,request.query.status??null,request.query.assigneeMembershipId??null,request.query.q??null,request.actor.role==='agency_admin',request.actor.membershipId,request.actor.id,cursor?.updatedAt??null,cursor?.id??null,(request.query.limit??25)+1])).rows;
      const hasMore=rows.length>(request.query.limit??25);if(hasMore)rows.pop();
      const last=rows.at(-1);return {items:rows.map(({updatedAt,...item})=>item),nextCursor:hasMore&&last?encodeCursor({updatedAt:last.updatedAt,id:last.id}):null};
    });
  });
  app.get('/v1/tasks/:taskId',{schema:{params:object({taskId:uuid},['taskId'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'tasks.read')) return;
    const task=await tx(request,async db=>result((await db.query(`SELECT id,claim_id AS "claimId",title,assignee_membership_id AS "assigneeMembershipId",due_at AS "dueAt",priority,status,version,created_at AS "createdAt",updated_at AS "updatedAt",created_by AS "createdBy" FROM tasks WHERE id=$1`,[request.params.taskId])).rows));
    if(!task||(request.actor.role!=='agency_admin'&&task.assigneeMembershipId!==request.actor.membershipId&&task.createdBy!==request.actor.id)) throw fail(404,'Task not found.');
    const {createdBy,...visible}=task;
    reply.header('etag',`"${visible.version}"`);
    return visible;
  });
  app.patch('/v1/tasks/:taskId',{schema:{params:object({taskId:uuid},['taskId']),body:object({title:{type:'string',minLength:1,maxLength:200},assigneeMembershipId:uuid,dueAt:{type:['string','null'],format:'date-time'},priority:{type:'string',enum:['low','normal','high','urgent']},status:{type:'string',enum:['open','in_progress','blocked','done','cancelled']}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'tasks.write')) return;
    const expected=Number(String(request.headers['if-match']??'').replaceAll('"','')); if(!Number.isInteger(expected)) throw fail(400,'If-Match version required.');
    const outcome=await idempotentTx(request,'task.update',200,async db=>{
      const current=result((await db.query('SELECT id,status,version,assignee_membership_id AS "assigneeMembershipId",created_by AS "createdBy" FROM tasks WHERE id=$1 FOR UPDATE',[request.params.taskId])).rows);
      if(!current) throw fail(404,'Task not found.');
      if(request.actor.role!=='agency_admin'&&current.assigneeMembershipId!==request.actor.membershipId&&current.createdBy!==request.actor.id) throw fail(404,'Task not found.');
      if(current.version!==expected) throw fail(412,'Task changed; refresh and retry.');
      const fields=request.body;
      if(!Object.keys(fields).length) throw fail(400,'At least one field is required.');
      if(fields.assigneeMembershipId&&!result((await db.query("SELECT id FROM memberships WHERE id=$1 AND status='active'",[fields.assigneeMembershipId])).rows)) throw fail(404,'Active member not found.');
      if(fields.status&&fields.status!==current.status){
        const allowed={open:['in_progress','blocked','cancelled'],blocked:['open','in_progress']}[current.status]??[];
        if(fields.status==='done') throw fail(422,'Task completion is unavailable until checklist preconditions are implemented.');
        if(!allowed.includes(fields.status)) throw fail(409,'Task status transition is not available from the current state.');
      }
      const updated=result((await db.query(`UPDATE tasks SET title=COALESCE($3,title),assignee_membership_id=COALESCE($4,assignee_membership_id),due_at=CASE WHEN $5::boolean THEN $6::timestamptz ELSE due_at END,priority=COALESCE($7,priority),status=COALESCE($8,status),version=version+1,updated_at=now() WHERE id=$1 AND version=$2 RETURNING id,claim_id AS "claimId",title,assignee_membership_id AS "assigneeMembershipId",due_at AS "dueAt",priority,status,version,created_at AS "createdAt",updated_at AS "updatedAt"`,[request.params.taskId,expected,fields.title??null,fields.assigneeMembershipId??null,Object.hasOwn(fields,'dueAt'),fields.dueAt??null,fields.priority??null,fields.status??null])).rows);
      await audit(db,request,'task.updated','task',updated.id,{changedFields:Object.keys(fields),previousStatus:current.status,status:updated.status});
      return updated;
    });
    reply.header('etag',`"${outcome.body.version}"`);
    return reply.code(outcome.status).send(outcome.body);
  });
  app.post('/v1/claims/:claimId/documents',{schema:{params:object({claimId:uuid},['claimId']),body:object({fileName:{type:'string',minLength:1,maxLength:255},mediaType:{type:'string',minLength:1,maxLength:127},documentType:{type:'string',minLength:1,maxLength:80},byteSize:{type:['integer','null'],minimum:0,maximum:52428800},classification:{type:'string',enum:['internal','customer_shareable','restricted']},policyholderId:{anyOf:[uuid,{type:'null'}]}},['fileName','mediaType','documentType','classification'])}},async(request,reply)=>{
    if(!requirePermission(request,reply,'documents.write')) return;
    const id=randomUUID(); const outcome=await idempotentTx(request,'document.metadata.create',201,async db=>{
      if(!result((await db.query('SELECT id FROM claims WHERE id=$1',[request.params.claimId])).rows)) throw fail(404,'Claim not found.');
      if(request.body.policyholderId&&!result((await db.query('SELECT 1 FROM claim_policyholders WHERE claim_id=$1 AND policyholder_id=$2',[request.params.claimId,request.body.policyholderId])).rows)) throw fail(404,'Policyholder not linked to claim.');
      const row=result((await db.query(`INSERT INTO documents(id,agency_id,claim_id,document_type,file_name,media_type,byte_size,classification,scan_status,status,visibility,policyholder_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'not_uploaded','metadata_only','internal',$9,$10) RETURNING id,claim_id AS "claimId",document_type AS "documentType",file_name AS "fileName",media_type AS "mediaType",byte_size AS "byteSize",classification,scan_status AS "scanStatus",status,visibility,content_version AS version,visibility_revision AS "visibilityRevision",created_at AS "createdAt",updated_at AS "updatedAt"`,[id,request.actor.agencyId,request.params.claimId,request.body.documentType,request.body.fileName,request.body.mediaType,request.body.byteSize??null,request.body.classification,request.body.policyholderId??null,request.actor.id])).rows); await audit(db,request,'document.metadata_registered','document',id,{status:'metadata_only',visibility:'internal'}); return row;
    }); return reply.code(outcome.status).send(outcome.body);
  });
  app.get('/v1/activity',{schema:{querystring:object({cursor:{type:'string',maxLength:500},limit:{type:'integer',minimum:1,maximum:100,default:25}})}},async(request,reply)=>{
    if(!requirePermission(request,reply,'audit.read_all')) return;
    const cursor=decodeCursor(request,request.query.cursor,['occurredAt','id']);
    if(cursor&&(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.occurredAt)||!Number.isFinite(Date.parse(cursor.occurredAt))||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor.id))) throw fail(400,'The cursor is invalid.');
    return tx(request,async db=>{
      const rows=(await db.query(`SELECT id,event_type AS "eventType",object_type AS "objectType",object_id AS "objectId",result,to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "occurredAt" FROM audit_events WHERE ($1::timestamptz IS NULL OR (occurred_at,id)<($1::timestamptz,$2::uuid)) ORDER BY occurred_at DESC,id DESC LIMIT $3`,[cursor?.occurredAt??null,cursor?.id??null,(request.query.limit??25)+1])).rows;
      const hasMore=rows.length>(request.query.limit??25);if(hasMore)rows.pop();const last=rows.at(-1);
      return {items:rows,nextCursor:hasMore&&last?encodeCursor({occurredAt:last.occurredAt,id:last.id}):null};
    });
  });
  app.addHook('onClose', async () => { if (!pool) await database.end(); });
  return app;
}
