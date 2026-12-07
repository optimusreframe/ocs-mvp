BEGIN;

CREATE TABLE public.provider_import_exception_corrections (
  id uuid NOT NULL UNIQUE,
  agency_id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  row_number integer NOT NULL CHECK (row_number BETWEEN 1 AND 100),
  target_proposal_id uuid NOT NULL CHECK (target_proposal_id <> proposal_id),
  target_row_number integer NOT NULL CHECK (target_row_number BETWEEN 1 AND 100),
  target_batch_version integer NOT NULL CHECK (target_batch_version > 0),
  target_checkpoint_version integer NOT NULL CHECK (target_checkpoint_version > 0),
  target_snapshot_generation integer NOT NULL CHECK (target_snapshot_generation > 0),
  target_has_mortgage boolean NOT NULL,
  corrected_by uuid NOT NULL,
  corrected_membership_id uuid NOT NULL,
  corrected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,proposal_id,row_number),
  FOREIGN KEY (agency_id,proposal_id,row_number) REFERENCES public.provider_import_review_exceptions(agency_id,proposal_id,row_number),
  FOREIGN KEY (agency_id,target_proposal_id) REFERENCES public.provider_import_review_conversions(agency_id,proposal_id)
);
ALTER TABLE public.provider_import_exception_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_import_exception_corrections FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.provider_import_exception_corrections
  USING (agency_id=public.app_current_agency())
  WITH CHECK (agency_id=public.app_current_agency() AND corrected_by=nullif(current_setting('ocs.actor_id',true),'')::uuid);
REVOKE ALL ON public.provider_import_exception_corrections FROM PUBLIC,ocs_app,ocs_provider_sync_worker;
GRANT SELECT,INSERT ON public.provider_import_exception_corrections TO ocs_app;
COMMENT ON TABLE public.provider_import_exception_corrections IS
  'Immutable correction of a recorded exception using one later applied review. The original exception is preserved and the target batch derives from its immutable conversion link.';

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_exception_correction;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='import_batch.review_exception_corrected' OR public.ocs_audit_type_before_exception_correction(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_exception_correction;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='import_batch.review_exception_corrected' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_exception_correction(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_exception_correction;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='import_batch.review_exception_corrected' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_exception_correction(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_exception_correction(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_exception_correction(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_exception_correction(text,jsonb) FROM PUBLIC;
COMMIT;
