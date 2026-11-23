BEGIN;

ALTER TABLE clients
  DROP CONSTRAINT clients_email_verification_shape_check,
  DROP CONSTRAINT clients_phone_verification_shape_check;

UPDATE clients SET email_verified_fingerprint=NULL,email_verification_key_id=NULL
WHERE email_verification_status='simulated';
UPDATE clients SET phone_verified_fingerprint=NULL,phone_verification_key_id=NULL
WHERE phone_verification_status='simulated';

ALTER TABLE clients
  ADD CONSTRAINT clients_email_verification_shape_check CHECK (
    (email_verification_status='unverified' AND email_verified_at IS NULL AND email_verified_fingerprint IS NULL AND email_verification_key_id IS NULL)
    OR (email_verification_status='simulated' AND email IS NOT NULL AND email_verified_at IS NOT NULL
      AND email_verified_fingerprint IS NULL AND email_verification_key_id IS NULL)
    OR (email_verification_status='verified' AND email IS NOT NULL AND email_verified_at IS NOT NULL
      AND email_verified_fingerprint IS NOT NULL AND octet_length(email_verified_fingerprint)=32
      AND email_verification_key_id IS NOT NULL AND email_verification_key_id ~ '^[A-Za-z0-9._-]{1,32}$')
  ),
  ADD CONSTRAINT clients_phone_verification_shape_check CHECK (
    (phone_verification_status='unverified' AND phone_verified_at IS NULL AND phone_verified_fingerprint IS NULL AND phone_verification_key_id IS NULL)
    OR (phone_verification_status='simulated' AND phone IS NOT NULL AND phone_verified_at IS NOT NULL
      AND phone_verified_fingerprint IS NULL AND phone_verification_key_id IS NULL)
    OR (phone_verification_status='verified' AND phone IS NOT NULL AND phone_verified_at IS NOT NULL
      AND phone_verified_fingerprint IS NOT NULL AND octet_length(phone_verified_fingerprint)=32
      AND phone_verification_key_id IS NOT NULL AND phone_verification_key_id ~ '^[A-Za-z0-9._-]{1,32}$')
  );

CREATE FUNCTION app_scrub_simulated_client_contact_fingerprints()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.email_verification_status='simulated' THEN
    NEW.email_verified_fingerprint:=NULL;
    NEW.email_verification_key_id:=NULL;
  END IF;
  IF NEW.phone_verification_status='simulated' THEN
    NEW.phone_verified_fingerprint:=NULL;
    NEW.phone_verification_key_id:=NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_scrub_simulated_client_contact_fingerprints() FROM PUBLIC;
CREATE TRIGGER clients_scrub_simulated_contact_fingerprints
  BEFORE INSERT OR UPDATE ON clients
  FOR EACH ROW EXECUTE FUNCTION app_scrub_simulated_client_contact_fingerprints();

COMMENT ON FUNCTION app_scrub_simulated_client_contact_fingerprints() IS
  'Simulated contact status carries no contact fingerprint or key reference; only trusted verified status may retain a keyed proof fingerprint.';

COMMIT;
