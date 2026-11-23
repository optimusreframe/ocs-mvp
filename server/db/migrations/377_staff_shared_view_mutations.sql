BEGIN;
CREATE TABLE staff_shared_view_grant_creation_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 owner_membership_id uuid NOT NULL,
 owner_actor_id uuid NOT NULL,
 entity_type text NOT NULL CHECK(entity_type IN ('claim','client')),
 view_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN ('created','cancelled')),
 grant_id uuid,
 request_hash char(64),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,view_id,owner_membership_id,key_hash),
 FOREIGN KEY(agency_id,view_id,owner_membership_id,owner_actor_id,entity_type) REFERENCES staff_shared_views(agency_id,id,owner_membership_id,owner_actor_id,entity_type),
 FOREIGN KEY(agency_id,grant_id) REFERENCES staff_shared_view_grants(agency_id,id),
 CHECK((state='created' AND grant_id IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$') OR (state='cancelled' AND grant_id IS NULL AND request_hash IS NULL)),
 CHECK(state<>'created' OR request_hash IS NOT NULL)
);
ALTER TABLE staff_shared_view_grant_creation_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_shared_view_grant_creation_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY shared_grant_intent_owner ON staff_shared_view_grant_creation_intents USING(
 agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
 AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type)) WITH CHECK(
 agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
 AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type));
GRANT SELECT,INSERT ON staff_shared_view_grant_creation_intents TO ocs_app;
REVOKE UPDATE,DELETE ON staff_shared_view_grant_creation_intents FROM PUBLIC,ocs_app;
CREATE FUNCTION public.ocs_guard_staff_shared_view_grant_intent() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':staff_shared_view',0));
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':'||NEW.owner_membership_id::text||':'||NEW.view_id::text||':staff_shared_view_grant_nonce:'||NEW.key_hash,0));
 IF NEW.state='cancelled' THEN
  IF EXISTS(SELECT 1 FROM staff_shared_view_grants WHERE agency_id=NEW.agency_id AND view_id=NEW.view_id AND owner_membership_id=NEW.owner_membership_id AND creation_key_hash=NEW.key_hash) THEN RAISE EXCEPTION 'Shared grant nonce already created' USING ERRCODE='23514'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM staff_shared_view_grants WHERE agency_id=NEW.agency_id AND view_id=NEW.view_id AND owner_membership_id=NEW.owner_membership_id AND owner_actor_id=NEW.owner_actor_id AND entity_type=NEW.entity_type AND id=NEW.grant_id AND creation_key_hash=NEW.key_hash AND creation_request_hash=NEW.request_hash) THEN RAISE EXCEPTION 'Shared grant receipt does not match its grant' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER staff_shared_view_grant_intent_guard BEFORE INSERT ON staff_shared_view_grant_creation_intents FOR EACH ROW EXECUTE FUNCTION public.ocs_guard_staff_shared_view_grant_intent();
REVOKE ALL ON FUNCTION public.ocs_guard_staff_shared_view_grant_intent() FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.ocs_guard_staff_shared_view_grant() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.agency_id,NEW.id,NEW.view_id,NEW.owner_membership_id,NEW.owner_actor_id,NEW.entity_type,NEW.recipient_membership_id,NEW.recipient_actor_id,NEW.creation_key_hash,NEW.creation_request_hash,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.agency_id,OLD.id,OLD.view_id,OLD.owner_membership_id,OLD.owner_actor_id,OLD.entity_type,OLD.recipient_membership_id,OLD.recipient_actor_id,OLD.creation_key_hash,OLD.creation_request_hash,OLD.created_at)
   OR OLD.status='revoked' OR NEW.status<>'revoked' OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Invalid shared view grant mutation' USING ERRCODE='23514'; END IF;
  -- Revocation is metadata-preserving and must work even under a content hold.
  NEW.updated_at:=clock_timestamp();
 ELSE
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':staff_shared_view',0));
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':'||NEW.owner_membership_id::text||':'||NEW.view_id::text||':staff_shared_view_grant_nonce:'||NEW.creation_key_hash,0));
  IF EXISTS(SELECT 1 FROM staff_shared_view_grant_creation_intents WHERE agency_id=NEW.agency_id AND view_id=NEW.view_id AND owner_membership_id=NEW.owner_membership_id AND key_hash=NEW.creation_key_hash) THEN RAISE EXCEPTION 'Shared grant creation nonce is spent' USING ERRCODE='23514'; END IF;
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
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_shared_mutation;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type IN ('staff_shared_view.updated','staff_shared_view.deleted','staff_shared_view.grant_created','staff_shared_view.grant_creation_intent_cancelled') OR public.ocs_audit_type_before_shared_mutation(p_event_type)
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_shared_mutation;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type IN ('staff_shared_view.updated','staff_shared_view.deleted','staff_shared_view.grant_created','staff_shared_view.grant_creation_intent_cancelled') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_shared_mutation(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_shared_mutation;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type IN ('staff_shared_view.updated','staff_shared_view.deleted','staff_shared_view.grant_created','staff_shared_view.grant_creation_intent_cancelled') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_shared_mutation(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
COMMIT;
