BEGIN;
-- Service-only private projection. HTTP must additionally authorize the current
-- parent and the historical snapshot. FORCE RLS applies to this restricted owner.
CREATE FUNCTION public.app_read_document_version_content(p_document_id uuid,p_artifact_id uuid)
RETURNS TABLE(artifact_id uuid,document_id uuid,file_name text,media_type text,byte_size bigint,document_type text,classification text,storage_key text,content_sha256 text,scan_outcome text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app' THEN
  RAISE EXCEPTION 'historical content service is unavailable' USING ERRCODE='42501';
 END IF;
 IF public.app_current_agency() IS NULL OR nullif(current_setting('ocs.actor_id',true),'') IS NULL OR p_document_id IS NULL OR p_artifact_id IS NULL THEN
  RAISE EXCEPTION 'historical content scope is invalid' USING ERRCODE='22023';
 END IF;
 RETURN QUERY SELECT v.id,v.document_id,v.file_name,v.media_type,v.byte_size,v.document_type,v.classification,v.storage_key,v.content_sha256,
   (SELECT CASE WHEN bool_or(s.outcome='rejected') THEN 'rejected' WHEN bool_or(s.outcome='clean') THEN 'clean' ELSE 'unavailable' END
    FROM public.document_version_scan_results s WHERE s.agency_id=v.agency_id AND s.document_id=v.document_id AND s.artifact_id=v.id)
 FROM public.document_versions v WHERE v.agency_id=public.app_current_agency() AND v.document_id=p_document_id AND v.id=p_artifact_id;
END $$;
ALTER FUNCTION public.app_read_document_version_content(uuid,uuid) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_read_document_version_content(uuid,uuid) FROM PUBLIC,ocs_app,ocs_scanner;
GRANT EXECUTE ON FUNCTION public.app_read_document_version_content(uuid,uuid) TO ocs_app;
COMMENT ON FUNCTION public.app_read_document_version_content(uuid,uuid) IS 'Private exact artifact lookup under tenant FORCE RLS; never a public download authorization. Clean is terminal for an immutable artifact; prior unavailable retries do not certify or override it, conflicting rejection fails closed. No legacy AV inference or digest-based inheritance.';

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_before_version_content;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='document.version_content_downloaded' OR p_event_type='document.version_content_integrity_failed' OR public.ocs_audit_event_type_before_version_content(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_version_content;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_version_content;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(CASE WHEN p_event_type='document.version_content_downloaded' OR p_event_type='document.version_content_integrity_failed' THEN
   jsonb_typeof(p_changes)='object' AND jsonb_typeof(p_changes->'artifactId')='string'
   AND (p_changes->>'artifactId')~*'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   AND CASE WHEN p_event_type='document.version_content_downloaded' THEN
     p_changes-ARRAY['artifactId','byteSize']='{}'::jsonb AND
     CASE WHEN jsonb_typeof(p_changes->'byteSize')='number' AND (p_changes->>'byteSize')~'^[1-9][0-9]{0,7}$' THEN (p_changes->>'byteSize')::numeric<=52428800 ELSE false END
   ELSE p_changes-'artifactId'='{}'::jsonb END
 ELSE public.ocs_audit_shape_before_version_content(p_event_type,p_changes) END,false)
$$;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(CASE WHEN p_event_type='document.version_content_downloaded' OR p_event_type='document.version_content_integrity_failed' THEN
   jsonb_typeof(p_changes)='object' AND jsonb_typeof(p_changes->'artifactId')='string'
   AND (p_changes->>'artifactId')~*'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   AND CASE WHEN p_event_type='document.version_content_downloaded' THEN
     p_changes-ARRAY['artifactId','byteSize']='{}'::jsonb AND
     CASE WHEN jsonb_typeof(p_changes->'byteSize')='number' AND (p_changes->>'byteSize')~'^[1-9][0-9]{0,7}$' THEN (p_changes->>'byteSize')::numeric<=52428800 ELSE false END
   ELSE p_changes-'artifactId'='{}'::jsonb END
 ELSE public.ocs_audit_changes_before_version_content(p_event_type,p_changes) END,false)
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_event_type_before_version_content(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_version_content(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_version_content(text,jsonb) FROM PUBLIC;
COMMIT;
