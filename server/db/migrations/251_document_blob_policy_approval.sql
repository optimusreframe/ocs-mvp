BEGIN;

CREATE TABLE agency_retention_policy_approvals (
  id uuid NOT NULL,
  agency_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  data_class text NOT NULL CHECK (data_class='document_blob'),
  policy_version integer NOT NULL CHECK (policy_version>0),
  retention_days integer NOT NULL CHECK (retention_days BETWEEN 1 AND 36500),
  legal_basis text NOT NULL CHECK (length(btrim(legal_basis)) BETWEEN 1 AND 500 AND legal_basis !~ '[[:cntrl:]]'),
  approved_by uuid NOT NULL REFERENCES auth_principals(id) ON DELETE RESTRICT,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,draft_id,policy_version),
  FOREIGN KEY (agency_id,draft_id) REFERENCES agency_retention_policy_drafts(agency_id,id) ON DELETE RESTRICT
);

CREATE INDEX agency_retention_policy_approvals_version_idx
  ON agency_retention_policy_approvals(agency_id,draft_id,policy_version DESC);

ALTER TABLE agency_retention_policy_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_retention_policy_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_retention_policy_approvals
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
REVOKE ALL ON agency_retention_policy_approvals FROM PUBLIC,ocs_app;
GRANT SELECT ON agency_retention_policy_approvals TO ocs_app;

CREATE FUNCTION prevent_retention_policy_approval_mutation() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    RAISE EXCEPTION 'retention policy approvals are immutable' USING ERRCODE='55000';
  END
  $$;
CREATE TRIGGER agency_retention_policy_approvals_immutable
  BEFORE UPDATE OR DELETE ON agency_retention_policy_approvals
  FOR EACH ROW EXECUTE FUNCTION prevent_retention_policy_approval_mutation();

CREATE FUNCTION app_approve_document_blob_retention_policy(
  p_agency_id uuid,p_draft_id uuid,p_expected_version integer,p_approval_id uuid
) RETURNS TABLE(outcome text,approval_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; draft_row public.agency_retention_policy_drafts%ROWTYPE; approval_row public.agency_retention_policy_approvals%ROWTYPE;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR actor_id IS NULL
    OR p_draft_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_approval_id IS NULL THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    JOIN public.auth_principals principal ON principal.id=membership.user_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active' AND principal.status='active') THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN;
  END IF;
  SELECT draft.* INTO draft_row FROM public.agency_retention_policy_drafts draft
    WHERE draft.agency_id=p_agency_id AND draft.id=p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF draft_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,NULL::jsonb; RETURN; END IF;
  IF draft_row.data_class<>'document_blob' OR draft_row.retention_days IS NULL OR draft_row.legal_basis IS NULL THEN
    RETURN QUERY SELECT 'incomplete'::text,NULL::jsonb; RETURN;
  END IF;
  IF actor_id=draft_row.created_by OR actor_id=draft_row.updated_by THEN
    RETURN QUERY SELECT 'not_independent'::text,NULL::jsonb; RETURN;
  END IF;
  IF EXISTS(SELECT 1 FROM public.agency_retention_policy_approvals approval
    WHERE approval.agency_id=p_agency_id AND approval.draft_id=p_draft_id AND approval.policy_version=p_expected_version) THEN
    RETURN QUERY SELECT 'already_approved'::text,NULL::jsonb; RETURN;
  END IF;
  INSERT INTO public.agency_retention_policy_approvals(id,agency_id,draft_id,data_class,policy_version,retention_days,legal_basis,approved_by)
    VALUES(p_approval_id,p_agency_id,p_draft_id,draft_row.data_class,draft_row.version,draft_row.retention_days,draft_row.legal_basis,actor_id)
    RETURNING * INTO approval_row;
  RETURN QUERY SELECT 'approved'::text,jsonb_build_object(
    'id',approval_row.id,'draftId',approval_row.draft_id,'dataClass',approval_row.data_class,
    'policyVersion',approval_row.policy_version,'retentionDays',approval_row.retention_days,
    'legalBasis',approval_row.legal_basis,'approvedBy',approval_row.approved_by,
    'approvedAt',to_char(approval_row.approved_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END $$;

REVOKE ALL ON FUNCTION app_approve_document_blob_retention_policy(uuid,uuid,integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_approve_document_blob_retention_policy(uuid,uuid,integer,uuid) TO ocs_app;

COMMENT ON TABLE agency_retention_policy_approvals IS
  'Immutable second-administrator approval snapshots for one exact document_blob draft version. Approval alone never authorizes or executes deletion.';

COMMIT;
