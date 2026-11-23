BEGIN;

CREATE TABLE public.import_sync_page_reviews (
  agency_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('ClaimWizard','Airtable','Google Sheets')),
  checkpoint_cursor text NOT NULL CHECK (checkpoint_cursor ~ '^fixture-[A-Za-z0-9._:-]{1,120}$'),
  checkpoint_version integer NOT NULL CHECK (checkpoint_version > 0),
  page_key text NOT NULL CHECK (page_key ~ '^fixture-[A-Za-z0-9._:-]{1,120}$'),
  source_version text NOT NULL CHECK (source_version ~ '^rev-[0-9]{1,8}$'),
  version_state text NOT NULL CHECK (version_state IN ('new_revision','same_revision','baseline_revision_missing','source_revision_missing')),
  status text NOT NULL CHECK (status IN ('pending_review','ready_to_advance','advanced','abandoned')),
  version integer NOT NULL CHECK (version > 0),
  counts jsonb NOT NULL CHECK (jsonb_typeof(counts)='object' AND counts ?& ARRAY['unchanged','sourceOnly','ocsOnly','converged','conflicts','review'] AND counts - ARRAY['unchanged','sourceOnly','ocsOnly','converged','conflicts','review']='{}'::jsonb),
  fields jsonb NOT NULL CHECK (jsonb_typeof(fields)='array' AND jsonb_array_length(fields) BETWEEN 1 AND 20),
  decisions jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(decisions)='object' AND decisions - ARRAY['loss_type','assignment_status']='{}'::jsonb),
  pending_field_count integer NOT NULL CHECK (pending_field_count BETWEEN 0 AND 20),
  resolved_field_count integer NOT NULL CHECK (resolved_field_count BETWEEN 0 AND 20),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  PRIMARY KEY (agency_id,source,checkpoint_cursor),
  UNIQUE (agency_id,source,page_key),
  FOREIGN KEY (agency_id,source) REFERENCES public.import_sync_checkpoints(agency_id,source) ON DELETE CASCADE,
  CHECK (pending_field_count + resolved_field_count <= jsonb_array_length(fields)),
  CHECK ((status='pending_review' AND pending_field_count>0) OR (status='ready_to_advance' AND pending_field_count=0) OR status IN ('advanced','abandoned'))
);

ALTER TABLE public.import_sync_page_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_sync_page_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.import_sync_page_reviews
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON public.import_sync_page_reviews TO ocs_app;

COMMENT ON TABLE public.import_sync_page_reviews IS
  'Tenant-scoped field-state summaries for synthetic import pages. Stores no baseline/source/OCS field values and never applies them to claims.';

COMMIT;
