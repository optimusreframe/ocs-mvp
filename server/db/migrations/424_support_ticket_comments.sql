BEGIN;
CREATE TABLE agency_support_ticket_comments (
 id uuid NOT NULL,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 ticket_id uuid NOT NULL,
 body text NOT NULL CHECK(length(body) BETWEEN 1 AND 4000 AND length(btrim(body))>0),
 author_actor_id uuid NOT NULL,
 author_membership_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id),
 FOREIGN KEY(agency_id,ticket_id) REFERENCES agency_support_tickets(agency_id,id)
);
CREATE INDEX support_ticket_comments_history_idx ON agency_support_ticket_comments(agency_id,ticket_id,created_at,id);
ALTER TABLE agency_support_ticket_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_support_ticket_comments FORCE ROW LEVEL SECURITY;
CREATE POLICY support_comment_tenant ON agency_support_ticket_comments
 USING(agency_id=app_current_agency())
 WITH CHECK(agency_id=app_current_agency() AND author_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON agency_support_ticket_comments TO ocs_app;
REVOKE UPDATE,DELETE ON agency_support_ticket_comments FROM PUBLIC,ocs_app;
-- No content/target FK: spent identities outlive content erasure by an approved future retention path.
CREATE TABLE support_comment_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 owner_membership_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 ticket_id uuid NOT NULL,
 expected_version integer NOT NULL CHECK(expected_version>0),
 state text NOT NULL CHECK(state IN('committed','cancelled')),
 request_hash char(64),
 record_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$' AND record_id IS NOT NULL)
 OR(state='cancelled' AND request_hash IS NULL AND record_id IS NULL))
);
ALTER TABLE support_comment_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_comment_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY support_comment_intent_actor ON support_comment_write_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON support_comment_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON support_comment_write_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_support_comments;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type IN('support_ticket.comment_created','support_ticket.comment_intent_cancelled') OR public.ocs_audit_type_before_support_comments(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_support_comments;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type IN('support_ticket.comment_created','support_ticket.comment_intent_cancelled') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_support_comments(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_support_comments;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type IN('support_ticket.comment_created','support_ticket.comment_intent_cancelled') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_support_comments(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_support_comments(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_support_comments(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_support_comments(text,jsonb) FROM PUBLIC;
COMMIT;
