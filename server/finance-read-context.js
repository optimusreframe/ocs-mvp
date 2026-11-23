import {createHash}from'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,revision=/^[A-Za-z0-9_-]{43}$/,date=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const fail=(statusCode,message)=>Object.assign(Error(message),{statusCode,safe:true});
export function validateFinanceReadReferences(cursor,header){if(cursor&&(!uuid.test(cursor.i)||!revision.test(cursor.c)||!date(cursor.d)))throw fail(400,'The financial cursor is invalid.');if(header!==undefined&&(typeof header!=='string'||!/^f1\.[A-Za-z0-9_-]{43}$/.test(header)))throw fail(400,'The financial read context is invalid.');}
export function financeReadContextSchema(object){return object({token:{type:'string',pattern:'^f1\\.[A-Za-z0-9_-]{43}$'},observedAt:{type:'string',format:'date-time'},agencyDate:{type:'string',format:'date'},agencyTimeZone:{type:'string',minLength:1,maxLength:80},sourceSnapshots:{type:'integer',minimum:0},dateWindow:object({mode:{type:'string',enum:['all','7d','30d']},fromDate:{anyOf:[{type:'string',format:'date'},{type:'null'}]},throughDate:{anyOf:[{type:'string',format:'date'},{type:'null'}]},inclusive:{type:'boolean',const:true}},['mode','fromDate','throughDate','inclusive']),provenance:object({kind:{type:'string',const:'local_synthetic_mirror'},connected:{type:'boolean',const:false},capturedAt:{type:'null'},synchronizedAt:{type:'null'}},['kind','connected','capturedAt','synchronizedAt'])},['token','observedAt','agencyDate','agencyTimeZone','sourceSnapshots','provenance']);}
/** One statement supplies rows, summary, full-projection revision and local observation.
 * The revision is HMAC-derived by the existing scoped cursor codec; never a grant.
 * This reports no provider capture/sync evidence and performs no source writes. */
export async function readFinanceContextPage(db,{agencyId,sourceSheet,q,date:window,match,type,sort,cursor,limit,projection,seal,expectedContext}={}){
 if(!['newest','oldest'].includes(sort)||!Number.isInteger(limit)||limit<1||limit>100||typeof projection!=='string'||typeof seal!=='function')throw TypeError('A bounded authorized finance reader is required.');validateFinanceReadReferences(cursor,expectedContext);
 const direction=sort==='oldest'?'ASC':'DESC',comparator=sort==='oldest'?'>':'<';
 const value=(await db.query(`WITH agency_context AS MATERIALIZED (
  SELECT time_zone AS zone,to_char(statement_timestamp() AT TIME ZONE time_zone,'YYYY-MM-DD') AS agency_date,to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS observed_at FROM agencies WHERE id=$1
 ), filtered AS MATERIALIZED (
  SELECT ${projection} FROM finance_source_rows sr LEFT JOIN finance_reconciliation_annotations a ON a.agency_id=sr.agency_id AND a.source_row_id=sr.id CROSS JOIN agency_context ac
  WHERE sr.agency_id=$1 AND ($2::text IS NULL OR sr.source_sheet=$2) AND ($3::text IS NULL OR sr.source_reference ILIKE '%'||$3||'%' OR sr.customer_label ILIKE '%'||$3||'%' OR sr.claim_reference ILIKE '%'||$3||'%' OR sr.description ILIKE '%'||$3||'%')
   AND ($4::text='all' OR (sr.source_date>=ac.agency_date::date-CASE $4 WHEN '7d' THEN 7 WHEN '30d' THEN 30 END AND sr.source_date<=ac.agency_date::date))
   AND ($5::text='all' OR ($5='matched' AND sr.source_match='matched') OR ($5='review' AND (sr.source_match='review' OR a.status='review'))) AND ($6::text='all' OR sr.entry_type=$6)
 ), aggregate AS MATERIALIZED (
  SELECT count(*)::int AS total,bool_and(currency='USD') AS supported_currency,COALESCE(sum("amountCents") FILTER(WHERE "entryType"='carrier-payment'),0)::text AS carrier_payments,
   count(*) FILTER(WHERE "sourceMatch"='matched')::int AS matched_count,count(*) FILTER(WHERE "sourceMatch"='review' OR annotation->>'status'='review')::int AS review_count,
   count(DISTINCT("sourceSnapshotId","sourceSheet","sourceVersion"))::int AS source_snapshots,
   encode(sha256(convert_to(COALESCE(string_agg(encode(sha256(convert_to(to_jsonb(f)::text,'UTF8')),'hex'),'' ORDER BY id),''),'UTF8')),'hex') AS revision FROM filtered f
 ), position AS (SELECT "sourceDate","sourceReference",id FROM filtered WHERE id=$7::uuid), page AS (
  SELECT f.* FROM filtered f WHERE $7::uuid IS NULL OR (f."sourceDate"::date,f."sourceReference",f.id)${comparator}(SELECT "sourceDate"::date,"sourceReference",id FROM position)
  ORDER BY f."sourceDate" ${direction},f."sourceReference" ${direction},f.id ${direction} LIMIT $8
 ) SELECT ac.*,a.*,CASE WHEN $4::text='all' THEN NULL ELSE to_char(ac.agency_date::date-CASE $4 WHEN '7d' THEN 7 WHEN '30d' THEN 30 END,'YYYY-MM-DD') END AS window_from,CASE WHEN $4::text='all' THEN NULL ELSE ac.agency_date END AS window_through,COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p."sourceDate" ${direction},p."sourceReference" ${direction},p.id ${direction}) FROM page p),'[]'::jsonb) AS items,
 ($7::uuid IS NULL OR EXISTS(SELECT 1 FROM position)) AS position_exists FROM agency_context ac CROSS JOIN aggregate a`,[agencyId,sourceSheet,q,window,match,type,cursor?.i??null,limit+1])).rows[0];
 if(!value)throw fail(404,'Agency not found.');if(value.total>0&&!value.supported_currency)throw fail(409,'The financial source currency cannot be verified by this mirror.');const amount=BigInt(value.carrier_payments);if(amount>BigInt(Number.MAX_SAFE_INTEGER)||amount<BigInt(Number.MIN_SAFE_INTEGER))throw Error('Finance summary exceeds the safe JSON integer range.');
 const revisionToken=createHash('sha256').update(seal({r:value.revision,d:value.agency_date,z:value.zone})).digest('base64url'),token='f1.'+revisionToken;
 if(cursor&&(cursor.c!==revisionToken||cursor.d!==value.agency_date||!value.position_exists))throw fail(409,'The financial source or date window changed. Start a new read.');if(expectedContext!==undefined&&expectedContext!==token)throw fail(412,'The financial read context changed. Start a new read.');
 const items=value.items,more=items.length>limit;if(more)items.pop();const last=items.at(-1),nextCursor=more&&last?seal({i:last.id,c:revisionToken,d:value.agency_date}):null;
 if(nextCursor!==null&&nextCursor.length>500)throw Error('The bounded financial cursor cannot be encoded.');
 return {items,nextCursor,summary:{total:value.total,carrierPaymentsCents:Number(amount),matchedCount:value.matched_count,reviewCount:value.review_count},readContext:{token,observedAt:value.observed_at,agencyDate:value.agency_date,agencyTimeZone:value.zone,sourceSnapshots:value.source_snapshots,dateWindow:{mode:window,fromDate:value.window_from,throughDate:value.window_through,inclusive:true},provenance:{kind:'local_synthetic_mirror',connected:false,capturedAt:null,synchronizedAt:null}}};
}
