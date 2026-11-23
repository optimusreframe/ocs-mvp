BEGIN;
-- Spent Support PATCH keys and future fences; only opaque refs. No subject, description, owner labels or command payload.
-- Owner membership is retained as an opaque binding; current authority is rechecked in API transactions.
CREATE TABLE support_update_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 owner_membership_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 ticket_id uuid NOT NULL,
 requires_assign boolean NOT NULL,
 expected_version integer NOT NULL CHECK(expected_version>0),
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$')
    OR(state='cancelled' AND request_hash IS NULL))
);
ALTER TABLE support_update_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_update_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY support_update_write_intent_actor ON support_update_write_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON support_update_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON support_update_write_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_support_update_write_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='support_ticket.update_intent_cancelled' OR public.ocs_audit_type_before_support_update_write_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_support_update_write_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='support_ticket.update_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_support_update_write_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_support_update_write_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='support_ticket.update_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_support_update_write_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_support_update_write_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_support_update_write_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_support_update_write_intent(text,jsonb) FROM PUBLIC;
COMMIT;
