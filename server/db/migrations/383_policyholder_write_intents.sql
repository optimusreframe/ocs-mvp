BEGIN;
-- Spent operation references survive parent/record erasure and snapshot retention.
-- DELETE retains its existing immutable terminal proof, never names or payloads.
CREATE TABLE policyholder_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),actor_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('create','update','delete')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 client_id uuid NOT NULL,target_id uuid,expected_version integer,
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),record_id uuid,result_version integer,result_updated_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,kind,key_hash),
 CHECK((kind='create' AND target_id IS NULL AND expected_version IS NULL) OR (kind IN ('update','delete') AND target_id IS NOT NULL AND expected_version IS NOT NULL AND expected_version>0)),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$' AND record_id IS NOT NULL) OR (state='cancelled' AND request_hash IS NULL AND record_id IS NULL)),
 CHECK(kind='create' OR state<>'committed' OR record_id=target_id),
 CHECK((kind='delete' AND state='committed' AND result_version IS NOT NULL AND result_version::bigint=expected_version::bigint+1 AND result_updated_at IS NOT NULL) OR ((kind<>'delete' OR state<>'committed') AND result_version IS NULL AND result_updated_at IS NULL))
);
ALTER TABLE policyholder_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE policyholder_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY policyholder_write_intent_actor ON policyholder_write_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON policyholder_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON policyholder_write_intents FROM PUBLIC,ocs_app;
COMMIT;
