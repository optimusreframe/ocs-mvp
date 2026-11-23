BEGIN;

CREATE TABLE contact_challenge_key_registry_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_id text NOT NULL REFERENCES contact_challenge_key_registry(key_id),
  event_type text NOT NULL CHECK (event_type='key_registered'),
  operator_id uuid NOT NULL,
  reason_code text NOT NULL CHECK (reason_code IN ('initial_setup','planned_rotation','recovery_restore')),
  provider_kind text NOT NULL CHECK (provider_kind='local-environment'),
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON contact_challenge_key_registry_events FROM PUBLIC,ocs_app;

CREATE FUNCTION app_reject_contact_challenge_key_audit_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  RAISE EXCEPTION 'contact key registry audit entries are immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION app_reject_contact_challenge_key_audit_mutation() FROM PUBLIC;
CREATE TRIGGER contact_challenge_key_registry_events_immutable
  BEFORE UPDATE OR DELETE ON contact_challenge_key_registry_events
  FOR EACH ROW EXECUTE FUNCTION app_reject_contact_challenge_key_audit_mutation();

COMMENT ON TABLE contact_challenge_key_registry_events IS
  'Append-only local operator audit for key registrations. Contains IDs, controlled reason codes and provider kind; never key material, customer data, or credentials.';

COMMIT;
