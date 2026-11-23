BEGIN;
-- Private review input only. No lifecycle clock, storage inspection or deletion authority is inferred.
GRANT SELECT(visibility,visibility_revision) ON documents TO ocs_backup_retention_guard;
CREATE FUNCTION public.app_read_document_family_retention_inventory(p_agency_id uuid,p_document_id uuid,p_limit integer DEFAULT 1000)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE worker_actor uuid; parent record; observation_count integer; observations jsonb; objects jsonb;
 inventory jsonb;
BEGIN
 IF (session_user<>'ocs_document_blob_retention_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_document_blob_retention_worker')
  OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR p_document_id IS NULL
  OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10000 OR current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'family retention inventory is not authorized' USING ERRCODE='42501';
 END IF;
 SELECT i.worker_actor_id INTO worker_actor FROM public.document_blob_retention_worker_identities i
  WHERE i.agency_id=p_agency_id AND i.db_role=session_user AND i.status='active' FOR SHARE;
 IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker_actor::text THEN
  RAISE EXCEPTION 'family retention worker identity is not active' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.agencies a WHERE a.id=p_agency_id AND a.status='active') THEN RETURN NULL; END IF;
 PERFORM public.app_lock_storage_scope_retention(p_agency_id,'document_blob');
 SELECT d.content_version,d.visibility_revision,d.status,d.visibility,d.storage_key,d.content_sha256,d.byte_size
  INTO parent FROM public.documents d WHERE d.agency_id=p_agency_id AND d.id=p_document_id FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT count(*)::integer INTO observation_count FROM(SELECT 1 FROM public.document_versions v
  WHERE v.agency_id=p_agency_id AND v.document_id=p_document_id LIMIT p_limit+1)bounded;
 IF observation_count>p_limit OR length(parent.storage_key)>1024 OR EXISTS(SELECT 1 FROM public.document_versions v
  WHERE v.agency_id=p_agency_id AND v.document_id=p_document_id AND length(v.storage_key)>1024) THEN
  RAISE EXCEPTION 'family retention inventory exceeds its bounded scope' USING ERRCODE='54000';
 END IF;
 WITH observation_snapshot AS (SELECT COALESCE(jsonb_agg(jsonb_build_object('artifactId',v.id,'ordinal',v.blob_ordinal,'documentRevision',v.document_revision,
  'storageKey',v.storage_key,'contentSha256',v.content_sha256,'byteSize',v.byte_size,'mediaType',v.media_type,'origin',v.origin)
  ORDER BY v.blob_ordinal,v.id),'[]'::jsonb) AS value
  FROM public.document_versions v WHERE v.agency_id=p_agency_id AND v.document_id=p_document_id),
 refs AS (
  SELECT v.storage_key,v.content_sha256,v.byte_size,v.id AS artifact_id,v.blob_ordinal,false AS is_current
   FROM public.document_versions v WHERE v.agency_id=p_agency_id AND v.document_id=p_document_id
  UNION ALL SELECT parent.storage_key,parent.content_sha256,parent.byte_size,NULL::uuid,NULL::integer,true
   WHERE parent.storage_key IS NOT NULL
 ), grouped AS (
  SELECT r.storage_key,count(DISTINCT (r.content_sha256,r.byte_size))>1 AS conflict,
   min(r.content_sha256) AS sha,min(r.byte_size) AS bytes,bool_or(r.is_current) AS is_current,
   COALESCE(jsonb_agg(r.artifact_id ORDER BY r.blob_ordinal,r.artifact_id)FILTER(WHERE r.artifact_id IS NOT NULL),'[]'::jsonb) AS artifact_ids
  FROM refs r GROUP BY r.storage_key
 )
 , object_snapshot AS (SELECT COALESCE(jsonb_agg(jsonb_build_object('storageKey',g.storage_key,'locatorSupported',split_part(g.storage_key,'/',1)=p_agency_id::text AND g.storage_key ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[a-f0-9]{64}\.quarantine$','identityConflict',g.conflict,
  'contentSha256',CASE WHEN NOT g.conflict THEN g.sha END,'byteSize',CASE WHEN NOT g.conflict THEN g.bytes END,
  'hasCurrentReference',g.is_current,'artifactIds',g.artifact_ids,
  'foreignCurrentDocumentCount',(SELECT count(*) FROM public.documents d WHERE d.agency_id=p_agency_id AND d.id<>p_document_id AND md5(d.storage_key)=md5(g.storage_key) AND d.storage_key=g.storage_key),
  'foreignVersionObservationCount',(SELECT count(*) FROM public.document_versions v WHERE v.agency_id=p_agency_id AND v.document_id<>p_document_id AND md5(v.storage_key)=md5(g.storage_key) AND v.storage_key=g.storage_key),
  'foreignExportCount',(SELECT count(*) FROM public.claim_exports e WHERE e.agency_id=p_agency_id AND md5(e.storage_key)=md5(g.storage_key) AND e.storage_key=g.storage_key)
 )ORDER BY g.storage_key COLLATE "C"),'[]'::jsonb) AS value FROM grouped g),
 policy_snapshot AS (SELECT jsonb_build_object('draftId',d.id,'policyVersion',d.version,'retentionDays',d.retention_days,
  'hasLegalBasis',d.legal_basis IS NOT NULL AND length(btrim(d.legal_basis))>0,'approvalId',a.id,'approved',a.id IS NOT NULL)
  AS value FROM public.agency_retention_policy_drafts d LEFT JOIN public.agency_retention_policy_approvals a
   ON a.agency_id=d.agency_id AND a.draft_id=d.id AND a.data_class='document_blob' AND a.policy_version=d.version
    AND a.retention_days=d.retention_days AND a.legal_basis=d.legal_basis
  WHERE d.agency_id=p_agency_id AND d.data_class='document_blob'),
 hold_snapshot AS (SELECT COALESCE(jsonb_object_agg(q.data_class,q.n),'{}'::jsonb)AS value FROM(
  SELECT h.data_class,count(*) AS n FROM public.agency_retention_holds h WHERE h.agency_id=p_agency_id AND h.status='active' GROUP BY h.data_class)q),
 intent_snapshot AS (SELECT COALESCE(jsonb_object_agg(q.status,q.n),'{}'::jsonb)AS value FROM(
  SELECT i.status,count(*) AS n FROM public.document_blob_deletion_intents i WHERE i.agency_id=p_agency_id AND i.document_id=p_document_id GROUP BY i.status)q),
 dependency_snapshot AS (SELECT COALESCE(jsonb_agg(jsonb_build_object('table',r.relname,'foreignKey',c.conname,'onDelete',c.confdeltype::text)
  ORDER BY r.relname,c.conname),'[]'::jsonb)AS value FROM pg_catalog.pg_constraint c
  JOIN pg_catalog.pg_class r ON r.oid=c.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace
  WHERE c.contype='f' AND c.confrelid='public.documents'::regclass AND n.nspname='public')
 SELECT jsonb_build_object('agencyId',p_agency_id,'documentId',p_document_id,'documentVersion',parent.content_version,
  'visibilityRevision',parent.visibility_revision,'status',parent.status,'visibility',parent.visibility,
  'coverage','observed_only','observations',(SELECT value FROM observation_snapshot),'objects',(SELECT value FROM object_snapshot),'policy',(SELECT value FROM policy_snapshot),'activeHolds',(SELECT value FROM hold_snapshot),
  'legacyIntentStates',(SELECT value FROM intent_snapshot),'foreignKeyDependents',(SELECT value FROM dependency_snapshot),'metadataDisposition','review_required',
  'unboundReceiptTables',jsonb_build_array('claim_document_metadata_creation_receipts','document_version_receive_receipts'),
  'retentionClock','unverified','storageInspection','not_performed','executionAllowed',false) INTO inventory;
 RETURN inventory;
END $$;
ALTER FUNCTION public.app_read_document_family_retention_inventory(uuid,uuid,integer) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_read_document_family_retention_inventory(uuid,uuid,integer) FROM PUBLIC,ocs_app,ocs_scanner,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_read_document_family_retention_inventory(uuid,uuid,integer) TO ocs_document_blob_retention_worker;
COMMENT ON FUNCTION public.app_read_document_family_retention_inventory(uuid,uuid,integer) IS 'Private bounded inventory of all known family observations/current objects and tenant references under the class fence. Review input only: no verified retention clock, physical inspection, object version, deletion or metadata-erasure authority.';
COMMIT;
