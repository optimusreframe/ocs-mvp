BEGIN;

CREATE TABLE agency_retention_holds (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  data_class text NOT NULL CHECK (data_class=ANY(ARRAY[
    'idempotency_snapshot','claim_export','claim_export_job','policy_extraction_job','policy_extraction_draft',
    'claim_document_extraction_draft','document_metadata','document_blob','document_template_provenance','import_staging',
    'import_source_map','approval_record','portal_request','claim_note','finance_annotation','automation_preview_run',
    'custom_field_backfill','calendar_event','support_ticket','mitigation_request','client_record','policyholder_record',
    'property_record','policy_record','claim_record','task_record','task_checklist_record','mortgage_record',
    'portal_identity_binding','mitigation_identity_binding','mitigation_share_record','auth_principal','auth_identity_binding',
    'agency_record','auth_session','worker_identity','platform_operator','platform_operator_event','support_access_grant',
    'support_access_grant_event','support_access_grant_idempotency','audit_event','staff_session','portal_session',
    'stepup_challenge','portal_delivery_outbox','portal_provider_credential_verification_job','client_contact_verification_challenge','cryptographic_key_registry',
    'oidc_login_transaction','rate_limit_window','relationship_history','configuration_history','adjuster_license_record',
    'agency_configuration','ai_usage_ledger','agency_membership','claim_relationship_record','claim_workflow',
    'communication_match','finance_source_mirror','mitigation_partner_record','retention_policy_draft'
  ]::text[])),
  reference text NOT NULL CHECK (length(reference) BETWEEN 1 AND 160 AND reference !~ '[[:cntrl:]]'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','released')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL,
  released_by uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  released_at timestamptz,
  PRIMARY KEY (agency_id,id),
  CHECK ((status='active' AND released_by IS NULL AND released_at IS NULL)
      OR (status='released' AND released_by IS NOT NULL AND released_at IS NOT NULL))
);

CREATE UNIQUE INDEX agency_retention_holds_active_reference_idx
  ON agency_retention_holds(agency_id,data_class,reference) WHERE status='active';
CREATE INDEX agency_retention_holds_class_status_idx
  ON agency_retention_holds(agency_id,data_class,status,created_at DESC,id);

CREATE TABLE agency_retention_hold_events (
  event_id uuid PRIMARY KEY,
  agency_id uuid NOT NULL,
  hold_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('created','released')),
  prior_status text CHECK (prior_status IS NULL OR prior_status IN ('active','released')),
  next_status text NOT NULL CHECK (next_status IN ('active','released')),
  next_version integer NOT NULL CHECK (next_version>0),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (agency_id,hold_id) REFERENCES agency_retention_holds(agency_id,id) ON DELETE RESTRICT,
  CHECK ((event_type='created' AND prior_status IS NULL AND next_status='active' AND next_version=1)
      OR (event_type='released' AND prior_status='active' AND next_status='released' AND next_version>1)),
  UNIQUE (agency_id,hold_id,next_version)
);

ALTER TABLE agency_retention_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_retention_holds FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_retention_holds
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
ALTER TABLE agency_retention_hold_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_retention_hold_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_retention_hold_events
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
REVOKE ALL ON agency_retention_holds,agency_retention_hold_events FROM PUBLIC,ocs_app;
GRANT SELECT ON agency_retention_holds,agency_retention_hold_events TO ocs_app;

CREATE FUNCTION app_create_retention_hold(p_agency_id uuid,p_hold_id uuid,p_data_class text,p_reference text,p_event_id uuid)
RETURNS TABLE(outcome text,hold_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; created_row public.agency_retention_holds%ROWTYPE;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR actor_id IS NULL
    OR p_hold_id IS NULL OR p_event_id IS NULL OR p_data_class IS NULL OR p_reference IS NULL
    OR length(btrim(p_reference)) NOT BETWEEN 1 AND 160 OR p_reference ~ '[[:cntrl:]]' THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    JOIN public.auth_principals principal ON principal.id=membership.user_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active' AND principal.status='active') THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':'||p_data_class||':'||btrim(p_reference),0));
  IF EXISTS(SELECT 1 FROM public.agency_retention_holds hold WHERE hold.agency_id=p_agency_id
    AND hold.data_class=p_data_class AND hold.reference=btrim(p_reference) AND hold.status='active') THEN
    RETURN QUERY SELECT 'duplicate'::text,NULL::jsonb; RETURN;
  END IF;
  INSERT INTO public.agency_retention_holds(id,agency_id,data_class,reference,created_by)
    VALUES(p_hold_id,p_agency_id,p_data_class,btrim(p_reference),actor_id) RETURNING * INTO created_row;
  INSERT INTO public.agency_retention_hold_events(event_id,agency_id,hold_id,actor_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,p_agency_id,created_row.id,actor_id,'created',NULL,'active',1);
  RETURN QUERY SELECT 'created'::text,jsonb_build_object('id',created_row.id,'dataClass',created_row.data_class,'scope','data_class',
    'reference',created_row.reference,'status',created_row.status,'version',created_row.version,
    'createdBy',created_row.created_by,'releasedBy',created_row.released_by,'createdAt',created_row.created_at,'releasedAt',created_row.released_at);
END $$;

CREATE FUNCTION app_release_retention_hold(p_agency_id uuid,p_hold_id uuid,p_expected_version integer,p_event_id uuid)
RETURNS TABLE(outcome text,hold_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; current_row public.agency_retention_holds%ROWTYPE; updated_row public.agency_retention_holds%ROWTYPE;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR actor_id IS NULL
    OR p_hold_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_event_id IS NULL THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    JOIN public.auth_principals principal ON principal.id=membership.user_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active' AND principal.status='active') THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN;
  END IF;
  SELECT hold.* INTO current_row FROM public.agency_retention_holds hold
    WHERE hold.agency_id=p_agency_id AND hold.id=p_hold_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.status<>'active' THEN RETURN QUERY SELECT 'not_active'::text,NULL::jsonb; RETURN; END IF;
  UPDATE public.agency_retention_holds hold SET status='released',version=hold.version+1,released_by=actor_id,
    released_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE hold.agency_id=p_agency_id AND hold.id=p_hold_id RETURNING hold.* INTO updated_row;
  INSERT INTO public.agency_retention_hold_events(event_id,agency_id,hold_id,actor_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,p_agency_id,updated_row.id,actor_id,'released',current_row.status,updated_row.status,updated_row.version);
  RETURN QUERY SELECT 'released'::text,jsonb_build_object('id',updated_row.id,'dataClass',updated_row.data_class,'scope','data_class',
    'reference',updated_row.reference,'status',updated_row.status,'version',updated_row.version,
    'createdBy',updated_row.created_by,'releasedBy',updated_row.released_by,'createdAt',updated_row.created_at,'releasedAt',updated_row.released_at);
END $$;

REVOKE ALL ON FUNCTION app_create_retention_hold(uuid,uuid,text,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_release_retention_hold(uuid,uuid,integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_create_retention_hold(uuid,uuid,text,text,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_release_retention_hold(uuid,uuid,integer,uuid) TO ocs_app;

COMMENT ON TABLE agency_retention_holds IS
  'Tenant-scoped, class-wide hold markers. An active marker conservatively holds every item in its data class; it does not itself authorize deletion or imply legal validity.';
COMMENT ON TABLE agency_retention_hold_events IS
  'Append-only, tenant-scoped retention hold lifecycle; references are deliberately excluded from events.';

COMMIT;
