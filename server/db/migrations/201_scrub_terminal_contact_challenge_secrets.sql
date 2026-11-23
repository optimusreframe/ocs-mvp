BEGIN;

ALTER TABLE client_contact_verification_challenges
  ALTER COLUMN contact_fingerprint DROP NOT NULL,
  ALTER COLUMN fingerprint_key_id DROP NOT NULL,
  ALTER COLUMN code_digest DROP NOT NULL;

UPDATE client_contact_verification_challenges
SET contact_fingerprint=NULL,fingerprint_key_id=NULL,code_digest=NULL
WHERE status<>'pending';

ALTER TABLE client_contact_verification_challenges
  ADD CONSTRAINT client_contact_challenges_secrets_match_status
  CHECK (
    (status='pending' AND contact_fingerprint IS NOT NULL AND fingerprint_key_id IS NOT NULL AND code_digest IS NOT NULL)
    OR
    (status<>'pending' AND contact_fingerprint IS NULL AND fingerprint_key_id IS NULL AND code_digest IS NULL)
  );

CREATE FUNCTION app_scrub_terminal_contact_challenge_secrets()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.status<>'pending' THEN
    NEW.contact_fingerprint:=NULL;
    NEW.fingerprint_key_id:=NULL;
    NEW.code_digest:=NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_scrub_terminal_contact_challenge_secrets() FROM PUBLIC;
CREATE TRIGGER client_contact_challenge_scrub_terminal_secrets_on_insert
  BEFORE INSERT ON client_contact_verification_challenges
  FOR EACH ROW EXECUTE FUNCTION app_scrub_terminal_contact_challenge_secrets();
CREATE TRIGGER client_contact_challenge_scrub_terminal_secrets_on_transition
  BEFORE UPDATE OF status ON client_contact_verification_challenges
  FOR EACH ROW EXECUTE FUNCTION app_scrub_terminal_contact_challenge_secrets();

COMMENT ON CONSTRAINT client_contact_challenges_secrets_match_status ON client_contact_verification_challenges IS
  'Only live pending challenges retain contact fingerprints and one-time code digests; terminal states scrub them immediately.';

COMMIT;
