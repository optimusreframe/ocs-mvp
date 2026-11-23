BEGIN;
ALTER TABLE document_template_artifact_sources ADD COLUMN source_binding_id uuid;
ALTER TABLE document_template_artifact_sources ADD COLUMN source_binding_sha256 char(64);
ALTER TABLE document_template_artifact_sources ADD COLUMN source_review_sha256 char(64);
ALTER TABLE document_template_artifact_sources ADD CONSTRAINT artifact_source_binding_tuple CHECK(
 (source_binding_id IS NULL AND source_binding_sha256 IS NULL AND source_review_sha256 IS NULL)
 OR(source_binding_id IS NOT NULL AND source_binding_sha256 IS NOT NULL AND source_review_sha256 IS NOT NULL AND source_binding_sha256 ~ '^[a-f0-9]{64}$' AND source_review_sha256 ~ '^[a-f0-9]{64}$'));
ALTER TABLE document_template_artifact_sources ADD CONSTRAINT artifact_source_binding_foreign FOREIGN KEY(agency_id,template_draft_id,source_binding_id) REFERENCES template_source_bindings(agency_id,draft_id,id);
GRANT SELECT(id,agency_id,claim_id,document_type,status,scan_status) ON documents TO ocs_template_binding_transition;
GRANT SELECT(id,agency_id,version) ON claims TO ocs_template_binding_transition;
CREATE FUNCTION public.guard_claim_source_template_provenance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE parent record; binding record; doc record; claim_version_now integer;
BEGIN
 IF TG_OP='UPDATE' AND OLD.source_binding_id IS NOT NULL THEN RAISE EXCEPTION 'source template provenance is immutable' USING ERRCODE='23514';END IF;
 SELECT d.render_mode,d.source_binding_id,d.version INTO parent FROM public.agency_document_template_drafts d WHERE d.agency_id=NEW.agency_id AND d.id=NEW.template_draft_id FOR SHARE;
 IF NEW.source_binding_id IS NULL THEN
  IF parent.render_mode='acroform-text-v1' OR NEW.template_snapshot ? 'sourceBinding' THEN RAISE EXCEPTION 'source template provenance is required' USING ERRCODE='23514';END IF;
  RETURN NEW;
 END IF;
 IF NEW.agency_id IS DISTINCT FROM public.app_current_agency() OR NEW.created_by IS DISTINCT FROM nullif(current_setting('ocs.actor_id',true),'')::uuid
 OR parent.render_mode<>'acroform-text-v1' OR parent.source_binding_id IS DISTINCT FROM NEW.source_binding_id OR parent.version<>NEW.template_version THEN RAISE EXCEPTION 'source template provenance changed' USING ERRCODE='23514';END IF;
 SELECT * INTO binding FROM public.template_source_bindings b WHERE b.agency_id=NEW.agency_id AND b.id=NEW.source_binding_id AND b.draft_id=NEW.template_draft_id AND b.template_version=NEW.template_version;
 IF NOT FOUND OR binding.binding_sha256<>NEW.source_binding_sha256 OR NEW.template_snapshot->'sourceBinding' IS DISTINCT FROM public.template_binding_projection(binding.id)
 OR NEW.template_snapshot->'fieldMappings' IS DISTINCT FROM binding.field_mappings THEN RAISE EXCEPTION 'source template binding snapshot changed' USING ERRCODE='23514';END IF;
 SELECT d.claim_id,d.document_type,d.status,d.scan_status INTO doc FROM public.documents d WHERE d.agency_id=NEW.agency_id AND d.id=NEW.document_id;
 SELECT c.version INTO claim_version_now FROM public.claims c WHERE c.agency_id=NEW.agency_id AND c.id=doc.claim_id;
 IF doc.document_type IS DISTINCT FROM 'generated_template' OR doc.status IS DISTINCT FROM 'quarantined' OR doc.scan_status IS DISTINCT FROM 'pending' OR claim_version_now IS DISTINCT FROM NEW.claim_version THEN RAISE EXCEPTION 'source template output requires current Claim and its own scan' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
ALTER FUNCTION public.guard_claim_source_template_provenance() OWNER TO ocs_template_binding_transition;
REVOKE ALL ON FUNCTION public.guard_claim_source_template_provenance() FROM PUBLIC;
CREATE TRIGGER claim_source_template_provenance_guard BEFORE INSERT OR UPDATE ON document_template_artifact_sources FOR EACH ROW EXECUTE FUNCTION public.guard_claim_source_template_provenance();
COMMIT;
