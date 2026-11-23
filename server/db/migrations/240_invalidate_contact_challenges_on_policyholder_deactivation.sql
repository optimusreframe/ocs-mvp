BEGIN;

-- The local step-up challenge and its delivery intent share only an opaque
-- idempotency digest. This keeps challenge invalidation scoped to the exact
-- policyholder without storing or exposing the delivery destination.
GRANT SELECT (agency_id,policyholder_id,kind,idempotency_digest)
  ON public.portal_delivery_outbox TO ocs_client_contact_transition;
GRANT SELECT (idempotency_digest)
  ON public.client_contact_verification_challenges TO ocs_client_contact_transition;

CREATE FUNCTION public.app_invalidate_contact_challenges_on_policyholder_deactivation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF OLD.status='active' AND NEW.status<>'active' THEN
    UPDATE public.client_contact_verification_challenges AS c
      SET status='invalidated'
      FROM public.portal_delivery_outbox AS o
      WHERE o.agency_id=OLD.agency_id
        AND o.policyholder_id=OLD.id
        AND o.kind='portal_step_up'
        AND c.agency_id=o.agency_id
        AND c.idempotency_digest=o.idempotency_digest
        AND c.status='pending';
  END IF;
  RETURN NEW;
END
$$;

ALTER FUNCTION public.app_invalidate_contact_challenges_on_policyholder_deactivation()
  OWNER TO ocs_client_contact_transition;
REVOKE ALL ON FUNCTION public.app_invalidate_contact_challenges_on_policyholder_deactivation()
  FROM PUBLIC,ocs_app,ocs_client_contact_transition;

CREATE TRIGGER policyholders_invalidate_contact_challenges_on_deactivation
  AFTER UPDATE OF status ON public.policyholders
  FOR EACH ROW EXECUTE FUNCTION public.app_invalidate_contact_challenges_on_policyholder_deactivation();

COMMENT ON FUNCTION public.app_invalidate_contact_challenges_on_policyholder_deactivation() IS
  'A policyholder leaving active status invalidates only its pending local portal step-up challenges by matching opaque outbox idempotency digests; the terminal-state trigger scrubs one-time secrets.';

COMMIT;
