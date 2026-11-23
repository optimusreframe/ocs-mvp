BEGIN;
-- Binary observations are independent of mutable documents.content_version.
-- This ledger is private infrastructure, not a new read/download permission.
CREATE TABLE document_versions (
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 agency_id uuid NOT NULL REFERENCES agencies(id),
 document_id uuid NOT NULL,
 blob_ordinal integer NOT NULL CHECK(blob_ordinal>0),
 document_revision integer NOT NULL CHECK(document_revision>0),
 storage_key text NOT NULL CHECK(storage_key !~ '(^/|(^|/)\.\.?(/|$)|\\)'),
 content_sha256 text NOT NULL CHECK(content_sha256 ~ '^[a-f0-9]{64}$'),
 byte_size bigint NOT NULL CHECK(byte_size>0 AND byte_size<=52428800),
 media_type text NOT NULL CHECK(length(media_type) BETWEEN 1 AND 127),
 file_name text NOT NULL CHECK(length(file_name) BETWEEN 1 AND 255),
 document_type text NOT NULL CHECK(length(document_type) BETWEEN 1 AND 80),
 classification text NOT NULL CHECK(classification IN('internal','customer_shareable','restricted')),
 origin text NOT NULL CHECK(origin IN('write_observation','migration_observation')),
 recorded_actor_id uuid,
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id),
 UNIQUE(agency_id,document_id,blob_ordinal),
 FOREIGN KEY(agency_id,document_id) REFERENCES documents(agency_id,id) ON DELETE CASCADE,
 CHECK(origin<>'migration_observation' OR recorded_actor_id IS NULL)
);
ALTER TABLE document_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY document_version_tenant ON document_versions
 USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON document_versions FROM PUBLIC,ocs_app,ocs_scanner,ocs_backup_retention_guard;
GRANT SELECT,INSERT ON document_versions TO ocs_backup_retention_guard;

CREATE FUNCTION public.guard_document_version_artifact_immutable() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 -- Only the existing parent's actual deletion can cascade the row. No separate
 -- expiry, purge approval or physical-object removal is introduced here.
 IF TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM public.documents WHERE agency_id=OLD.agency_id AND id=OLD.document_id) THEN
  RETURN OLD;
 END IF;
 RAISE EXCEPTION 'Document version artifacts are immutable' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION public.guard_document_version_artifact_immutable() FROM PUBLIC,ocs_app,ocs_scanner;
CREATE TRIGGER document_version_artifact_immutable BEFORE UPDATE OR DELETE ON document_versions
 FOR EACH ROW EXECUTE FUNCTION public.guard_document_version_artifact_immutable();

-- Existing bytes are observed now, not reconstructed or certified as uploaded
-- at created_at. Ordinal 1 is the first observation, not complete prior history.
INSERT INTO document_versions(agency_id,document_id,blob_ordinal,document_revision,storage_key,content_sha256,byte_size,media_type,file_name,document_type,classification,origin)
 SELECT agency_id,id,1,content_version,storage_key,content_sha256,byte_size,media_type,file_name,document_type,classification,'migration_observation'
 FROM documents WHERE storage_key IS NOT NULL AND content_sha256 IS NOT NULL AND byte_size>0;

CREATE FUNCTION public.capture_document_version_artifact() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE previous_scope text:=current_setting('ocs.agency_id',true); previous_artifact public.document_versions%ROWTYPE; observed_actor uuid;
BEGIN
 IF NEW.storage_key IS NULL OR NEW.content_sha256 IS NULL OR NEW.byte_size IS NULL OR NEW.byte_size<=0 THEN RETURN NEW; END IF;
 -- Trigger input is the actual protected Document row; no caller arguments.
 -- The Document row lock serializes observations from concurrent writers.
 IF previous_scope=NEW.agency_id::text THEN observed_actor:=nullif(current_setting('ocs.actor_id',true),'')::uuid; END IF;
 PERFORM set_config('ocs.agency_id',NEW.agency_id::text,true);
 SELECT * INTO previous_artifact FROM public.document_versions
  WHERE agency_id=NEW.agency_id AND document_id=NEW.id ORDER BY blob_ordinal DESC LIMIT 1;
 IF previous_artifact.id IS NULL OR
   (previous_artifact.storage_key,previous_artifact.content_sha256,previous_artifact.byte_size,previous_artifact.media_type)
    IS DISTINCT FROM(NEW.storage_key,NEW.content_sha256,NEW.byte_size,NEW.media_type) THEN
  INSERT INTO public.document_versions(agency_id,document_id,blob_ordinal,document_revision,storage_key,content_sha256,byte_size,media_type,file_name,document_type,classification,origin,recorded_actor_id)
   VALUES(NEW.agency_id,NEW.id,coalesce(previous_artifact.blob_ordinal,0)+1,NEW.content_version,NEW.storage_key,NEW.content_sha256,NEW.byte_size,NEW.media_type,NEW.file_name,NEW.document_type,NEW.classification,'write_observation',observed_actor);
 END IF;
 PERFORM set_config('ocs.agency_id',coalesce(previous_scope,''),true);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM set_config('ocs.agency_id',coalesce(previous_scope,''),true);
 RAISE;
END $$;
ALTER FUNCTION public.capture_document_version_artifact() OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.capture_document_version_artifact() FROM PUBLIC,ocs_app,ocs_scanner;
CREATE TRIGGER document_version_artifact_capture AFTER INSERT OR UPDATE ON documents
 FOR EACH ROW EXECUTE FUNCTION public.capture_document_version_artifact();
COMMENT ON TABLE document_versions IS 'Immutable private observations of binary artifacts. First legacy observation is not complete historical provenance or AV/availability evidence. No app/Portal grants; inherits parent metadata lifecycle, never authorizes object retention or deletion.';
COMMENT ON COLUMN document_versions.document_revision IS 'Observed lifecycle/metadata revision at capture, independent of blob_ordinal.';
COMMENT ON COLUMN document_versions.recorded_actor_id IS 'Transaction actor observed in the matching tenant context, nullable; not an inferred historical uploader.';
COMMIT;
