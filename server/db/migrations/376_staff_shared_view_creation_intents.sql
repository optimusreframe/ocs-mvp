BEGIN;
CREATE TABLE staff_shared_view_creation_cancellations (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 owner_membership_id uuid NOT NULL,
 owner_actor_id uuid NOT NULL,
 entity_type text NOT NULL CHECK(entity_type IN ('claim','client')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,owner_membership_id,entity_type,key_hash),
 FOREIGN KEY(agency_id,owner_membership_id) REFERENCES memberships(agency_id,id),
 FOREIGN KEY(agency_id,owner_actor_id) REFERENCES memberships(agency_id,user_id)
);
ALTER TABLE staff_shared_view_creation_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_shared_view_creation_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY shared_view_intent_owner ON staff_shared_view_creation_cancellations USING(
 agency_id=public.app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
 AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type)) WITH CHECK(
 agency_id=public.app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
 AND public.ocs_staff_shared_view_member_active(agency_id,owner_membership_id,owner_actor_id,entity_type));
GRANT SELECT,INSERT ON staff_shared_view_creation_cancellations TO ocs_app;
REVOKE UPDATE,DELETE ON staff_shared_view_creation_cancellations FROM PUBLIC,ocs_app;
CREATE FUNCTION public.ocs_guard_staff_shared_view_creation_fence() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':staff_shared_view',0));
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':'||NEW.owner_membership_id::text||':'||NEW.entity_type||':staff_shared_view_nonce:'||NEW.key_hash,0));
 IF EXISTS(SELECT 1 FROM staff_shared_views WHERE agency_id=NEW.agency_id AND owner_membership_id=NEW.owner_membership_id AND entity_type=NEW.entity_type AND creation_key_hash=NEW.key_hash) THEN
  RAISE EXCEPTION 'Shared view nonce already has a publication' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER staff_shared_view_creation_fence_guard BEFORE INSERT ON staff_shared_view_creation_cancellations FOR EACH ROW EXECUTE FUNCTION public.ocs_guard_staff_shared_view_creation_fence();
REVOKE ALL ON FUNCTION public.ocs_guard_staff_shared_view_creation_fence() FROM PUBLIC;

-- Locks only eligible target membership and principal rows in the current
-- agency; the caller must itself be active Staff with this entity read scope.
CREATE FUNCTION public.app_lock_staff_shared_view_recipient(p_member uuid,p_entity text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE agency uuid:=public.app_current_agency();actor uuid:=nullif(current_setting('ocs.actor_id',true),'')::uuid;target_role text;capability text;
BEGIN
 IF agency IS NULL OR actor IS NULL OR p_entity NOT IN ('claim','client') OR NOT EXISTS(
  SELECT 1 FROM public.memberships own WHERE own.agency_id=agency AND own.user_id=actor AND own.role IN ('agency_admin','adjuster','assistant','accounting')
   AND public.ocs_staff_shared_view_member_active(agency,own.id,actor,p_entity)) THEN RETURN false; END IF;
 SELECT m.role INTO target_role FROM public.memberships m JOIN public.agencies a ON a.id=m.agency_id JOIN public.auth_principals p ON p.id=m.user_id
 WHERE m.agency_id=agency AND m.id=p_member AND m.user_id<>actor AND m.status='active' AND a.status='active' AND p.status='active'
  AND m.role IN ('agency_admin','adjuster','assistant','accounting') FOR SHARE OF m,a,p;
 IF NOT FOUND THEN RETURN false; END IF;
 IF target_role='agency_admin' THEN RETURN true; END IF;
 capability:=CASE p_entity WHEN 'claim' THEN 'claims.read' ELSE 'clients.read' END;
 PERFORM 1 FROM public.agency_role_capabilities WHERE agency_id=agency AND role=target_role AND capability=ANY(capabilities) FOR SHARE;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.app_lock_staff_shared_view_recipient(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_lock_staff_shared_view_recipient(uuid,text) TO ocs_app;
CREATE OR REPLACE FUNCTION public.ocs_guard_staff_shared_view_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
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
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':'||NEW.owner_membership_id::text||':'||NEW.entity_type||':staff_shared_view_nonce:'||NEW.creation_key_hash,0));
  IF EXISTS(SELECT 1 FROM staff_shared_view_creation_cancellations WHERE agency_id=NEW.agency_id AND owner_membership_id=NEW.owner_membership_id AND entity_type=NEW.entity_type AND key_hash=NEW.creation_key_hash) THEN RAISE EXCEPTION 'Shared view creation nonce is cancelled' USING ERRCODE='23514'; END IF;
  IF NEW.status<>'active' OR NEW.version<>1 THEN RAISE EXCEPTION 'Invalid shared view creation' USING ERRCODE='23514'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':'||NEW.owner_membership_id::text||':staff_shared_view_quota',0));
  IF(SELECT count(*) FROM staff_shared_views WHERE agency_id=NEW.agency_id AND owner_membership_id=NEW.owner_membership_id AND status='active')>=100 THEN
   RAISE EXCEPTION 'Shared view limit reached' USING ERRCODE='23514'; END IF;
  NEW.created_at:=clock_timestamp();NEW.updated_at:=NEW.created_at;
 END IF;
 RETURN NEW;
END $$;
-- Audit publication and access changes without names, configuration, recipient
-- identities, raw keys or request bodies in the changes payload.
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_shared_view;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type IN ('staff_shared_view.created','staff_shared_view.creation_intent_cancelled','staff_shared_view.grant_revoked') OR public.ocs_audit_type_before_shared_view(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_shared_view;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type IN ('staff_shared_view.created','staff_shared_view.creation_intent_cancelled','staff_shared_view.grant_revoked') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_shared_view(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_shared_view;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type IN ('staff_shared_view.created','staff_shared_view.creation_intent_cancelled','staff_shared_view.grant_revoked') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_shared_view(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_shared_view(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_shared_view(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_shared_view(text,jsonb) FROM PUBLIC;
COMMIT;
