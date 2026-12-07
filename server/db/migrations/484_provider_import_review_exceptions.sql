BEGIN;

CREATE TABLE public.provider_import_review_exceptions (
  id uuid NOT NULL UNIQUE,
  agency_id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  row_number integer NOT NULL CHECK (row_number BETWEEN 1 AND 100),
  classification text NOT NULL CHECK (classification IN ('invalid','conflict')),
  checkpoint_version integer NOT NULL CHECK (checkpoint_version > 0),
  snapshot_generation integer NOT NULL CHECK (snapshot_generation > 0),
  mapping_version integer NOT NULL CHECK (mapping_version > 0),
  has_mortgage boolean NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_membership_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,proposal_id,row_number),
  FOREIGN KEY (agency_id,proposal_id) REFERENCES public.provider_import_review_proposals(agency_id,id)
);
ALTER TABLE public.provider_import_review_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_import_review_exceptions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.provider_import_review_exceptions
  USING (agency_id=public.app_current_agency())
  WITH CHECK (agency_id=public.app_current_agency() AND recorded_by=nullif(current_setting('ocs.actor_id',true),'')::uuid);
REVOKE ALL ON public.provider_import_review_exceptions FROM PUBLIC,ocs_app,ocs_provider_sync_worker;
GRANT SELECT,INSERT ON public.provider_import_review_exceptions TO ocs_app;
COMMENT ON TABLE public.provider_import_review_exceptions IS
  'Immutable Staff admission of a reviewed exception. Only ordinal, classification, revision, sensitivity and recording authority are retained.';

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_provider_review_exception;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='import_batch.review_exception_recorded' OR public.ocs_audit_type_before_provider_review_exception(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_provider_review_exception;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='import_batch.review_exception_recorded' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_provider_review_exception(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_provider_review_exception;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='import_batch.review_exception_recorded' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_provider_review_exception(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_provider_review_exception(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_provider_review_exception(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_provider_review_exception(text,jsonb) FROM PUBLIC;
COMMIT;
