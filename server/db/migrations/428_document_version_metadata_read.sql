BEGIN;
-- The service projection exposes metadata, never the private storage identity.
-- Its owner remains subject to FORCE RLS on both tenant tables.
GRANT SELECT(media_type) ON documents TO ocs_backup_retention_guard;
CREATE VIEW public.document_version_metadata WITH(security_barrier=true) AS
 SELECT v.agency_id,v.id,v.document_id,v.blob_ordinal,v.document_revision,
   v.byte_size,v.media_type,v.file_name,v.document_type,v.classification,v.origin,v.observed_at,
   (v.blob_ordinal=(SELECT max(latest.blob_ordinal) FROM public.document_versions latest
       WHERE latest.agency_id=v.agency_id AND latest.document_id=v.document_id)
    AND v.storage_key IS NOT DISTINCT FROM d.storage_key
    AND v.content_sha256 IS NOT DISTINCT FROM d.content_sha256
    AND v.byte_size IS NOT DISTINCT FROM d.byte_size
    AND v.media_type IS NOT DISTINCT FROM d.media_type) AS is_current
 FROM public.document_versions v JOIN public.documents d ON d.agency_id=v.agency_id AND d.id=v.document_id;
ALTER VIEW public.document_version_metadata OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON public.document_version_metadata FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT ON public.document_version_metadata TO ocs_app;
COMMENT ON VIEW public.document_version_metadata IS 'Tenant-scoped service projection; HTTP must authorize the current parent and each snapshot. Internal ordinal is for server pagination only. is_current is a reference match, not AV or physical availability. No private key, digest or actor is projected.';
COMMIT;
