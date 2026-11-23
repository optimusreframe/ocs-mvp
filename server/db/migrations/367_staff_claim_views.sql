BEGIN;

-- Configuration is sensitive even when it contains no result rows. This
-- foundation exposes no HTTP route and grants no claim/field access.
CREATE FUNCTION public.ocs_staff_claim_view_configuration_safe(value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE keys text[];
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  SELECT array_agg(key ORDER BY key) INTO keys FROM jsonb_object_keys(value) key;
  IF keys IS DISTINCT FROM ARRAY['clientId','columns','q','schemaVersion','sort','status']::text[] THEN RETURN false; END IF;
  IF value->'schemaVersion' IS DISTINCT FROM '1'::jsonb
    OR jsonb_typeof(value->'q') IS DISTINCT FROM 'string'
    OR length(value->>'q')>100 OR (value->>'q') ~ '[[:cntrl:]]'
    OR jsonb_typeof(value->'status') IS DISTINCT FROM 'string' OR value->>'status' NOT IN ('','open','closed')
    OR jsonb_typeof(value->'sort') IS DISTINCT FROM 'string' OR value->>'sort' NOT IN ('updated_desc','loss_date_desc','loss_date_asc','client_asc')
    OR NOT (value->'clientId'='null'::jsonb OR (jsonb_typeof(value->'clientId')='string' AND value->>'clientId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'))
    OR jsonb_typeof(value->'columns') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(value->'columns') NOT BETWEEN 1 AND 7 THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(value->'columns') item WHERE jsonb_typeof(item)<>'string') THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(value->'columns') item WHERE item NOT IN ('claimNumber','clientName','lossType','lossDate','region','stage','status')) THEN RETURN false; END IF;
  RETURN (SELECT count(*)=count(DISTINCT item) FROM jsonb_array_elements_text(value->'columns') item);
END $$;

CREATE TABLE staff_claim_views (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  id uuid NOT NULL,
  owner_membership_id uuid NOT NULL,
  owner_actor_id uuid NOT NULL,
  name text,
  configuration jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleted')),
  creation_key_hash char(64) NOT NULL CHECK (creation_key_hash ~ '^[a-f0-9]{64}$'),
  creation_request_hash char(64) NOT NULL CHECK (creation_request_hash ~ '^[a-f0-9]{64}$'),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,owner_membership_id,creation_key_hash),
  FOREIGN KEY (agency_id,owner_membership_id) REFERENCES memberships(agency_id,id),
  FOREIGN KEY (agency_id,owner_actor_id) REFERENCES memberships(agency_id,user_id),
  CHECK ((status='active' AND name IS NOT NULL AND name=btrim(name) AND length(name) BETWEEN 1 AND 80
    AND name !~ '[[:cntrl:]]' AND configuration IS NOT NULL AND public.ocs_staff_claim_view_configuration_safe(configuration))
    OR (status='deleted' AND name IS NULL AND configuration IS NULL))
);
CREATE INDEX staff_claim_views_owner_idx ON staff_claim_views(agency_id,owner_membership_id,status,updated_at DESC,id DESC);
ALTER TABLE staff_claim_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_claim_views FORCE ROW LEVEL SECURITY;
CREATE POLICY personal_membership_scope ON staff_claim_views
  USING (agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM memberships m JOIN agencies a ON a.id=m.agency_id
      LEFT JOIN agency_role_capabilities rc ON rc.agency_id=m.agency_id AND rc.role=m.role
      WHERE m.agency_id=staff_claim_views.agency_id AND m.id=staff_claim_views.owner_membership_id
        AND m.user_id=staff_claim_views.owner_actor_id AND m.status='active' AND a.status='active'
        AND (m.role='agency_admin' OR 'claims.read'=ANY(rc.capabilities))))
  WITH CHECK (agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM memberships m JOIN agencies a ON a.id=m.agency_id
      LEFT JOIN agency_role_capabilities rc ON rc.agency_id=m.agency_id AND rc.role=m.role
      WHERE m.agency_id=staff_claim_views.agency_id AND m.id=staff_claim_views.owner_membership_id
        AND m.user_id=staff_claim_views.owner_actor_id AND m.status='active' AND a.status='active'
        AND (m.role='agency_admin' OR 'claims.read'=ANY(rc.capabilities))));
GRANT SELECT,INSERT,UPDATE ON staff_claim_views TO ocs_app;
REVOKE DELETE ON staff_claim_views FROM PUBLIC,ocs_app;

CREATE FUNCTION public.ocs_guard_staff_claim_view_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  -- Serialize with the existing class-wide hold operation before any erasure.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':staff_claim_view',0));
  IF TG_OP='UPDATE' THEN
    IF ROW(NEW.agency_id,NEW.id,NEW.owner_membership_id,NEW.owner_actor_id,NEW.creation_key_hash,NEW.creation_request_hash,NEW.created_at)
      IS DISTINCT FROM ROW(OLD.agency_id,OLD.id,OLD.owner_membership_id,OLD.owner_actor_id,OLD.creation_key_hash,OLD.creation_request_hash,OLD.created_at)
      OR OLD.status='deleted' OR NEW.version<>OLD.version+1 THEN
      RAISE EXCEPTION 'Invalid saved view mutation' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM agency_retention_holds WHERE agency_id=NEW.agency_id AND data_class='staff_claim_view' AND status='active') THEN
      RAISE EXCEPTION 'Saved view is retained by an active hold' USING ERRCODE='23514';
    END IF;
    NEW.updated_at:=clock_timestamp();
  ELSE
    NEW.created_at:=clock_timestamp();
    NEW.updated_at:=NEW.created_at;
    IF NEW.version<>1 OR NEW.status<>'active' THEN RAISE EXCEPTION 'Invalid saved view creation' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':'||NEW.owner_membership_id::text||':staff_claim_view_quota',0));
    IF (SELECT count(*) FROM staff_claim_views WHERE agency_id=NEW.agency_id AND owner_membership_id=NEW.owner_membership_id AND status='active')>=100 THEN
      RAISE EXCEPTION 'Saved view limit reached' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER staff_claim_view_mutation_guard BEFORE INSERT OR UPDATE ON staff_claim_views
  FOR EACH ROW EXECUTE FUNCTION public.ocs_guard_staff_claim_view_mutation();
REVOKE ALL ON FUNCTION public.ocs_guard_staff_claim_view_mutation(),public.ocs_staff_claim_view_configuration_safe(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ocs_staff_claim_view_configuration_safe(jsonb) TO ocs_app;
ALTER TABLE agency_retention_policy_drafts DROP CONSTRAINT agency_retention_policy_drafts_data_class_check;
ALTER TABLE agency_retention_policy_drafts
  ADD CONSTRAINT agency_retention_policy_drafts_data_class_check CHECK (data_class IN (
    'idempotency_snapshot',
    'claim_export',
    'claim_export_job',
    'policy_extraction_job',
    'policy_extraction_draft',
    'claim_document_extraction_draft',
    'document_metadata',
    'document_blob',
    'document_template_provenance',
    'import_staging',
    'import_source_map',
    'approval_record',
    'portal_request',
    'claim_note',
    'finance_annotation',
    'automation_preview_run',
    'custom_field_backfill',
    'calendar_event',
    'staff_claim_view',
    'support_ticket',
    'mitigation_request',
    'client_record',
    'policyholder_record',
    'property_record',
    'policy_record',
    'claim_record',
    'task_record',
    'task_checklist_record',
    'mortgage_record',
    'portal_identity_binding',
    'mitigation_identity_binding',
    'mitigation_share_record',
    'auth_principal',
    'auth_identity_binding',
    'agency_record',
    'auth_session',
    'worker_identity',
    'platform_operator',
    'platform_operator_event',
    'support_access_grant',
    'support_access_grant_event',
    'support_access_grant_idempotency',
    'audit_event',
    'staff_session',
    'portal_session',
    'stepup_challenge',
    'portal_delivery_outbox',
    'portal_provider_credential_verification_job',
    'client_contact_verification_challenge',
    'cryptographic_key_registry',
    'oidc_login_transaction',
    'rate_limit_window',
    'relationship_history',
    'configuration_history',
    'adjuster_license_record',
    'agency_configuration',
    'ai_usage_ledger',
    'agency_membership',
    'claim_relationship_record',
    'claim_workflow',
    'communication_match',
    'integration_inbox_event',
    'integration_inbox_draft',
    'finance_source_mirror',
    'mitigation_partner_record',
    'retention_policy_draft',
    'email_attachment_quarantine'
  ));

ALTER TABLE agency_retention_holds DROP CONSTRAINT agency_retention_holds_data_class_check;
ALTER TABLE agency_retention_holds ADD CONSTRAINT agency_retention_holds_data_class_check CHECK (data_class=ANY(ARRAY[
    'idempotency_snapshot',
    'claim_export',
    'claim_export_job',
    'policy_extraction_job',
    'policy_extraction_draft',
    'claim_document_extraction_draft',
    'document_metadata',
    'document_blob',
    'document_template_provenance',
    'import_staging',
    'import_source_map',
    'approval_record',
    'portal_request',
    'claim_note',
    'finance_annotation',
    'automation_preview_run',
    'custom_field_backfill',
    'calendar_event',
    'staff_claim_view',
    'support_ticket',
    'mitigation_request',
    'client_record',
    'policyholder_record',
    'property_record',
    'policy_record',
    'claim_record',
    'task_record',
    'task_checklist_record',
    'mortgage_record',
    'portal_identity_binding',
    'mitigation_identity_binding',
    'mitigation_share_record',
    'auth_principal',
    'auth_identity_binding',
    'agency_record',
    'auth_session',
    'worker_identity',
    'platform_operator',
    'platform_operator_event',
    'support_access_grant',
    'support_access_grant_event',
    'support_access_grant_idempotency',
    'audit_event',
    'staff_session',
    'portal_session',
    'stepup_challenge',
    'portal_delivery_outbox',
    'portal_provider_credential_verification_job',
    'client_contact_verification_challenge',
    'cryptographic_key_registry',
    'oidc_login_transaction',
    'rate_limit_window',
    'relationship_history',
    'configuration_history',
    'adjuster_license_record',
    'agency_configuration',
    'ai_usage_ledger',
    'agency_membership',
    'claim_relationship_record',
    'claim_workflow',
    'communication_match',
    'integration_inbox_event',
    'integration_inbox_draft',
    'finance_source_mirror',
    'mitigation_partner_record',
    'retention_policy_draft',
    'email_attachment_quarantine'
  ]::text[]));


COMMIT;
