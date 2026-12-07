BEGIN;

CREATE TABLE public.provider_import_row_resolutions (
  id uuid NOT NULL UNIQUE,
  agency_id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  row_number integer NOT NULL CHECK (row_number BETWEEN 1 AND 100),
  target_proposal_id uuid NOT NULL CHECK (target_proposal_id <> proposal_id),
  target_row_number integer NOT NULL CHECK (target_row_number BETWEEN 1 AND 100),
  target_batch_version integer NOT NULL CHECK (target_batch_version > 0),
  target_checkpoint_version integer NOT NULL CHECK (target_checkpoint_version > 0),
  target_snapshot_generation integer NOT NULL CHECK (target_snapshot_generation > 0),
  resolved_by uuid NOT NULL,
  resolved_membership_id uuid NOT NULL,
  resolved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,proposal_id,row_number),
  FOREIGN KEY (agency_id,proposal_id) REFERENCES public.provider_import_review_conversions(agency_id,proposal_id),
  FOREIGN KEY (agency_id,target_proposal_id) REFERENCES public.provider_import_review_conversions(agency_id,proposal_id)
);
ALTER TABLE public.provider_import_row_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_import_row_resolutions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.provider_import_row_resolutions
  USING (agency_id=public.app_current_agency())
  WITH CHECK (agency_id=public.app_current_agency() AND resolved_by=nullif(current_setting('ocs.actor_id',true),'')::uuid);
REVOKE ALL ON public.provider_import_row_resolutions FROM PUBLIC,ocs_app,ocs_provider_sync_worker;
GRANT SELECT,INSERT ON public.provider_import_row_resolutions TO ocs_app;
COMMENT ON TABLE public.provider_import_row_resolutions IS
  'Original staff disposition of an omitted ordinal against an applied ordinal in a later reviewed conversion. Both batch identities derive from immutable conversion links.';

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_import_row_resolution;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='import_batch.row_resolved' OR public.ocs_audit_type_before_import_row_resolution(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_import_row_resolution;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='import_batch.row_resolved' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_import_row_resolution(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_import_row_resolution;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='import_batch.row_resolved' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_import_row_resolution(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_import_row_resolution(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_import_row_resolution(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_import_row_resolution(text,jsonb) FROM PUBLIC;
COMMIT;
