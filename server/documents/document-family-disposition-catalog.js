import {createDocumentFamilyInventorySnapshot as snapshot} from './document-family-retention-inventory.js';
/** Schema observations only. The caller owns its transaction; this never reads business rows. */
export async function readDocumentFamilyDispositionCatalog(db) {
 if(typeof db?.query!=='function')throw TypeError('A private transaction is required.');
 try {
 const foreignKeys=(await db.query(`WITH RECURSIVE lineage(oid) AS (
 SELECT 'public.documents'::regclass::oid UNION
 SELECT c.conrelid FROM pg_catalog.pg_constraint c JOIN lineage l ON l.oid=c.confrelid
 JOIN pg_catalog.pg_class r ON r.oid=c.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace
 WHERE c.contype='f' AND n.nspname='public'
 ) SELECT r.relname AS "table",p.relname AS "parent",c.conname AS "foreignKey",c.confdeltype::text AS "onDelete",
 ARRAY(SELECT a.attname::text FROM unnest(c.conkey)WITH ORDINALITY k(num,ord) JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num ORDER BY k.ord) AS "columns",
 ARRAY(SELECT a.attname::text FROM unnest(c.confkey)WITH ORDINALITY k(num,ord) JOIN pg_catalog.pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num ORDER BY k.ord) AS "parentColumns",
 c.condeferrable AS "deferrable",c.condeferred AS "initiallyDeferred",c.convalidated AS "validated"
 FROM pg_catalog.pg_constraint c JOIN lineage l ON l.oid=c.confrelid
 JOIN pg_catalog.pg_class r ON r.oid=c.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace
 JOIN pg_catalog.pg_class p ON p.oid=c.confrelid WHERE c.contype='f' AND n.nspname='public'
 ORDER BY r.relname COLLATE "C",c.conname COLLATE "C" LIMIT 257`)).rows;
 const logicalColumns=(await db.query(`SELECT r.relname AS "table",a.attname AS "column",pg_catalog.format_type(a.atttypid,a.atttypmod) AS "type"
 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class r ON r.oid=a.attrelid
 JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='public' AND r.relkind IN('r','p')
 AND a.attnum>0 AND NOT a.attisdropped AND a.attname IN('document_id','applied_document_id','source_document_id','artifact_id')
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.contype='f' AND c.conrelid=r.oid AND a.attnum=ANY(c.conkey))
 ORDER BY r.relname COLLATE "C",a.attname COLLATE "C" LIMIT 129`)).rows;
 if(foreignKeys.length>256||logicalColumns.length>128)throw Object.assign(Error('Document family disposition catalog is unavailable.'),{code:'DOCUMENT_FAMILY_DISPOSITION_CATALOG_TOO_LARGE'});
 return snapshot({kind:'ocs-document-family-disposition-catalog-v1',foreignKeys,logicalColumns}).inventory;
 } catch(error) {throw Object.assign(Error('Document family disposition catalog is unavailable.'),{code:error?.code==='DOCUMENT_FAMILY_DISPOSITION_CATALOG_TOO_LARGE'?'DOCUMENT_FAMILY_DISPOSITION_CATALOG_TOO_LARGE':'DOCUMENT_FAMILY_DISPOSITION_CATALOG_UNAVAILABLE'});}
}
