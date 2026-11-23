BEGIN;
-- Spent label-only restore keys survive response expiry, including no-op commits. No labels, roles or status fields.
-- Owner membership is retained as an opaque binding; current authority is rechecked in API transactions.
CREATE TABLE membership_label_restore_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 owner_membership_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 membership_id uuid NOT NULL,
 expected_version integer NOT NULL CHECK(expected_version>0),
 history_version integer NOT NULL CHECK(history_version>0 AND history_version<=999999999),
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$')
    OR(state='cancelled' AND request_hash IS NULL))
);
ALTER TABLE membership_label_restore_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE membership_label_restore_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY membership_label_restore_intent_actor ON membership_label_restore_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON membership_label_restore_intents TO ocs_app;
REVOKE UPDATE,DELETE ON membership_label_restore_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_membership_label_restore_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='agency.membership.label_restore_intent_cancelled' OR public.ocs_audit_type_before_membership_label_restore_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_membership_label_restore_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='agency.membership.label_restore_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_membership_label_restore_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_membership_label_restore_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='agency.membership.label_restore_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_membership_label_restore_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_membership_label_restore_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_membership_label_restore_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_membership_label_restore_intent(text,jsonb) FROM PUBLIC;
COMMIT;
