BEGIN;
-- Configuration publication is separate from private preferences. No result
-- rows, contact data, agency-wide sharing, or claim/field permissions are stored.
CREATE FUNCTION public.ocs_staff_shared_view_member_active(agency uuid,member uuid,actor uuid,entity text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT entity IN ('claim','client') AND EXISTS(
  SELECT 1 FROM memberships m JOIN agencies a ON a.id=m.agency_id
  LEFT JOIN agency_role_capabilities rc ON rc.agency_id=m.agency_id AND rc.role=m.role
  WHERE m.agency_id=agency AND m.id=member AND m.user_id=actor AND m.status='active' AND a.status='active'
   AND public.app_auth_principal_is_active(m.user_id)
   AND (m.role='agency_admin' OR (CASE entity WHEN 'claim' THEN 'claims.read' ELSE 'clients.read' END)=ANY(rc.capabilities)))
$$;
CREATE TABLE staff_shared_views (
 agency_id uuid NOT NULL REFERENCES agencies(id),id uuid NOT NULL,
 owner_membership_id uuid NOT NULL,owner_actor_id uuid NOT NULL,
 entity_type text NOT NULL CHECK(entity_type IN ('claim','client')),
 name text,configuration jsonb,status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','deleted')),
 creation_key_hash char(64) NOT NULL CHECK(creation_key_hash ~ '^[a-f0-9]{64}$'),
 creation_request_hash char(64) NOT NULL CHECK(creation_request_hash ~ '^[a-f0-9]{64}$'),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id),UNIQUE(agency_id,owner_membership_id,creation_key_hash),
 UNIQUE(agency_id,id,owner_membership_id,owner_actor_id,entity_type),
 FOREIGN KEY(agency_id,owner_membership_id) REFERENCES memberships(agency_id,id),
 FOREIGN KEY(agency_id,owner_actor_id) REFERENCES memberships(agency_id,user_id),
 CHECK((status='active' AND name IS NOT NULL AND name=btrim(name) AND length(name) BETWEEN 1 AND 80 AND name !~ '[[:cntrl:]]'
  AND configuration IS NOT NULL AND CASE entity_type WHEN 'claim' THEN public.ocs_staff_claim_view_configuration_safe(configuration) ELSE public.ocs_staff_client_view_configuration_safe(configuration) END)
  OR(status='deleted' AND name IS NULL AND configuration IS NULL))
);
CREATE TABLE staff_shared_view_grants (
 agency_id uuid NOT NULL,id uuid NOT NULL,view_id uuid NOT NULL,
 owner_membership_id uuid NOT NULL,owner_actor_id uuid NOT NULL,entity_type text NOT NULL,
 recipient_membership_id uuid NOT NULL,recipient_actor_id uuid NOT NULL,
 creation_key_hash char(64) NOT NULL CHECK(creation_key_hash ~ '^[a-f0-9]{64}$'),
 creation_request_hash char(64) NOT NULL CHECK(creation_request_hash ~ '^[a-f0-9]{64}$'),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id),UNIQUE(agency_id,view_id,recipient_membership_id,creation_key_hash),
 FOREIGN KEY(agency_id,view_id,owner_membership_id,owner_actor_id,entity_type) REFERENCES staff_shared_views(agency_id,id,owner_membership_id,owner_actor_id,entity_type),
 FOREIGN KEY(agency_id,recipient_membership_id) REFERENCES memberships(agency_id,id),
 FOREIGN KEY(agency_id,recipient_actor_id) REFERENCES memberships(agency_id,user_id),
 CHECK(owner_membership_id<>recipient_membership_id)
);
CREATE UNIQUE INDEX staff_shared_view_one_active_recipient ON staff_shared_view_grants(agency_id,view_id,recipient_membership_id) WHERE status='active';
CREATE INDEX staff_shared_views_owner_idx ON staff_shared_views(agency_id,owner_membership_id,status,updated_at DESC,id DESC);
CREATE INDEX staff_shared_view_grants_recipient_idx ON staff_shared_view_grants(agency_id,recipient_membership_id,status,view_id);
ALTER TABLE staff_shared_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_shared_views FORCE ROW LEVEL SECURITY;
ALTER TABLE staff_shared_view_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_shared_view_grants FORCE ROW LEVEL SECURITY;
-- ACL policies never query the parent, avoiding recursive RLS evaluation.
CREATE POLICY shared_grant_read ON staff_shared_view_grants FOR SELECT USING(
 agency_id=app_current_agency() AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type)
 AND(owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid OR
  (recipient_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid AND public.ocs_staff_shared_view_member_active(agency_id,recipient_membership_id,recipient_actor_id,entity_type))));
CREATE POLICY shared_grant_insert ON staff_shared_view_grants FOR INSERT WITH CHECK(
 agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
 AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type));
CREATE POLICY shared_grant_update ON staff_shared_view_grants FOR UPDATE USING(
 agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
 AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type)) WITH CHECK(
 agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
 AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type));
CREATE POLICY shared_view_read ON staff_shared_views FOR SELECT USING(
 agency_id=app_current_agency() AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type)
 AND(owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid OR(status='active' AND EXISTS(
  SELECT 1 FROM staff_shared_view_grants g WHERE g.agency_id=staff_shared_views.agency_id AND g.view_id=staff_shared_views.id AND g.status='active'
   AND g.recipient_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
   AND public.ocs_staff_shared_view_member_active(g.agency_id,g.recipient_membership_id,g.recipient_actor_id,g.entity_type)))));
CREATE POLICY shared_view_insert ON staff_shared_views FOR INSERT WITH CHECK(
 agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
 AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type));
CREATE POLICY shared_view_update ON staff_shared_views FOR UPDATE USING(
 agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
 AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type)) WITH CHECK(
 agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
 AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type));
GRANT SELECT,INSERT,UPDATE ON staff_shared_views,staff_shared_view_grants TO ocs_app;
REVOKE DELETE ON staff_shared_views,staff_shared_view_grants FROM PUBLIC,ocs_app;
CREATE FUNCTION public.ocs_guard_staff_shared_view_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':staff_shared_view',0));
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.agency_id,NEW.id,NEW.owner_membership_id,NEW.owner_actor_id,NEW.entity_type,NEW.creation_key_hash,NEW.creation_request_hash,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.agency_id,OLD.id,OLD.owner_membership_id,OLD.owner_actor_id,OLD.entity_type,OLD.creation_key_hash,OLD.creation_request_hash,OLD.created_at)
   OR OLD.status='deleted' OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Invalid shared view mutation' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM agency_retention_holds WHERE agency_id=NEW.agency_id AND data_class='staff_shared_view' AND status='active') THEN
   RAISE EXCEPTION 'Shared configuration retained by active hold' USING ERRCODE='23514'; END IF;
  NEW.updated_at:=clock_timestamp();
 ELSE
  IF NEW.status<>'active' OR NEW.version<>1 THEN RAISE EXCEPTION 'Invalid shared view creation' USING ERRCODE='23514'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':'||NEW.owner_membership_id::text||':staff_shared_view_quota',0));
  IF(SELECT count(*) FROM staff_shared_views WHERE agency_id=NEW.agency_id AND owner_membership_id=NEW.owner_membership_id AND status='active')>=100 THEN
   RAISE EXCEPTION 'Shared view limit reached' USING ERRCODE='23514'; END IF;
  NEW.created_at:=clock_timestamp();NEW.updated_at:=NEW.created_at;
 END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION public.ocs_guard_staff_shared_view_grant() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.agency_id,NEW.id,NEW.view_id,NEW.owner_membership_id,NEW.owner_actor_id,NEW.entity_type,NEW.recipient_membership_id,NEW.recipient_actor_id,NEW.creation_key_hash,NEW.creation_request_hash,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.agency_id,OLD.id,OLD.view_id,OLD.owner_membership_id,OLD.owner_actor_id,OLD.entity_type,OLD.recipient_membership_id,OLD.recipient_actor_id,OLD.creation_key_hash,OLD.creation_request_hash,OLD.created_at)
   OR OLD.status='revoked' OR NEW.status<>'revoked' OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Invalid shared view grant mutation' USING ERRCODE='23514'; END IF;
  -- Revocation is metadata-preserving and must work even under a content hold.
  NEW.updated_at:=clock_timestamp();
 ELSE
  IF NEW.status<>'active' OR NEW.version<>1 OR NOT public.ocs_staff_shared_view_member_active(NEW.agency_id,NEW.recipient_membership_id,NEW.recipient_actor_id,NEW.entity_type) THEN
   RAISE EXCEPTION 'Invalid shared view recipient' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM staff_shared_views WHERE agency_id=NEW.agency_id AND id=NEW.view_id AND status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shared configuration unavailable' USING ERRCODE='23514'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':'||NEW.view_id::text||':staff_shared_view_recipients',0));
  IF(SELECT count(*) FROM staff_shared_view_grants WHERE agency_id=NEW.agency_id AND view_id=NEW.view_id AND status='active')>=25 THEN
   RAISE EXCEPTION 'Shared recipient limit reached' USING ERRCODE='23514'; END IF;
  NEW.created_at:=clock_timestamp();NEW.updated_at:=NEW.created_at;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER staff_shared_view_mutation_guard BEFORE INSERT OR UPDATE ON staff_shared_views FOR EACH ROW EXECUTE FUNCTION public.ocs_guard_staff_shared_view_mutation();
CREATE TRIGGER staff_shared_view_grant_guard BEFORE INSERT OR UPDATE ON staff_shared_view_grants FOR EACH ROW EXECUTE FUNCTION public.ocs_guard_staff_shared_view_grant();
REVOKE ALL ON FUNCTION public.ocs_staff_shared_view_member_active(uuid,uuid,uuid,text),public.ocs_guard_staff_shared_view_mutation(),public.ocs_guard_staff_shared_view_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ocs_staff_shared_view_member_active(uuid,uuid,uuid,text) TO ocs_app;
ALTER TABLE agency_retention_policy_drafts DROP CONSTRAINT agency_retention_policy_drafts_data_class_check;
ALTER TABLE agency_retention_policy_drafts ADD CONSTRAINT agency_retention_policy_drafts_data_class_check CHECK (data_class IN (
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
    'staff_client_view',
    'staff_shared_view',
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
    'staff_client_view',
    'staff_shared_view',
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
