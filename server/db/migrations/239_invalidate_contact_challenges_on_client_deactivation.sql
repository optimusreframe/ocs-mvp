BEGIN;

CREATE FUNCTION app_invalidate_contact_challenges_on_client_deactivation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF OLD.status='active' AND NEW.status<>'active' THEN
    UPDATE public.client_contact_verification_challenges
      SET status='invalidated'
      WHERE agency_id=OLD.agency_id AND client_id=OLD.id AND status='pending';
  END IF;
  RETURN NEW;
END
$$;

ALTER FUNCTION app_invalidate_contact_challenges_on_client_deactivation() OWNER TO ocs_client_contact_transition;
REVOKE ALL ON FUNCTION app_invalidate_contact_challenges_on_client_deactivation() FROM PUBLIC,ocs_app,ocs_client_contact_transition;

CREATE TRIGGER clients_invalidate_contact_challenges_on_deactivation
  AFTER UPDATE OF status ON public.clients
  FOR EACH ROW EXECUTE FUNCTION app_invalidate_contact_challenges_on_client_deactivation();

COMMENT ON FUNCTION app_invalidate_contact_challenges_on_client_deactivation() IS
  'A client leaving active status invalidates every pending contact challenge in the same agency; the terminal-state trigger scrubs code and contact digests in the same transaction.';

COMMIT;
