BEGIN;

ALTER TABLE clients
  ADD COLUMN email_verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (email_verification_status IN ('unverified','simulated','verified')),
  ADD COLUMN email_verified_at timestamptz,
  ADD COLUMN email_verified_fingerprint bytea,
  ADD COLUMN email_verification_key_id text,
  ADD COLUMN phone_verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (phone_verification_status IN ('unverified','simulated','verified')),
  ADD COLUMN phone_verified_at timestamptz,
  ADD COLUMN phone_verified_fingerprint bytea,
  ADD COLUMN phone_verification_key_id text;

ALTER TABLE clients
  ADD CONSTRAINT clients_email_verification_shape_check CHECK (
    (email_verification_status='unverified' AND email_verified_at IS NULL AND email_verified_fingerprint IS NULL AND email_verification_key_id IS NULL)
    OR (email_verification_status IN ('simulated','verified') AND email IS NOT NULL AND email_verified_at IS NOT NULL
      AND email_verified_fingerprint IS NOT NULL AND octet_length(email_verified_fingerprint)=32
      AND email_verification_key_id IS NOT NULL AND email_verification_key_id ~ '^[A-Za-z0-9._-]{1,32}$')
  ),
  ADD CONSTRAINT clients_phone_verification_shape_check CHECK (
    (phone_verification_status='unverified' AND phone_verified_at IS NULL AND phone_verified_fingerprint IS NULL AND phone_verification_key_id IS NULL)
    OR (phone_verification_status IN ('simulated','verified') AND phone IS NOT NULL AND phone_verified_at IS NOT NULL
      AND phone_verified_fingerprint IS NOT NULL AND octet_length(phone_verified_fingerprint)=32
      AND phone_verification_key_id IS NOT NULL AND phone_verification_key_id ~ '^[A-Za-z0-9._-]{1,32}$')
  );

CREATE FUNCTION app_invalidate_client_contact_verification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    NEW.email_verification_status:='unverified';
    NEW.email_verified_at:=NULL;
    NEW.email_verified_fingerprint:=NULL;
    NEW.email_verification_key_id:=NULL;
  END IF;
  IF NEW.phone IS DISTINCT FROM OLD.phone THEN
    NEW.phone_verification_status:='unverified';
    NEW.phone_verified_at:=NULL;
    NEW.phone_verified_fingerprint:=NULL;
    NEW.phone_verification_key_id:=NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_invalidate_client_contact_verification() FROM PUBLIC;
CREATE TRIGGER clients_invalidate_contact_verification
  BEFORE UPDATE OF email,phone ON clients
  FOR EACH ROW EXECUTE FUNCTION app_invalidate_client_contact_verification();

-- The application can still edit ordinary client fields, but only a future
-- reviewed verification transition may write these four attestation fields.
REVOKE INSERT,UPDATE ON clients FROM ocs_app;
GRANT INSERT (id,agency_id,display_name,email,phone,custom_values,status,created_by) ON clients TO ocs_app;
GRANT UPDATE (display_name,email,phone,custom_values,status,version,updated_at) ON clients TO ocs_app;

COMMENT ON COLUMN clients.email_verification_status IS
  'unverified by default; simulated is demo-only and never authorizes provider delivery; verified is reserved for a trusted proof flow.';
COMMENT ON COLUMN clients.phone_verification_status IS
  'unverified by default; simulated is demo-only and never authorizes provider delivery; verified is reserved for a trusted proof flow.';
COMMENT ON COLUMN clients.email_verified_fingerprint IS 'HMAC-SHA-256 of the canonical email, never an unkeyed contact hash.';
COMMENT ON COLUMN clients.phone_verified_fingerprint IS 'HMAC-SHA-256 of the canonical E.164 phone, never an unkeyed contact hash.';

COMMIT;
