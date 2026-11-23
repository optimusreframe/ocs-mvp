BEGIN;

-- Older provider_unavailable failures did not distinguish safe rejection from
-- a timeout after acceptance. Preserve those messages for manual reconciliation.
DO $$
DECLARE constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid='public.portal_delivery_outbox'::regclass AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%failure_code%'
  LOOP
    EXECUTE format('ALTER TABLE public.portal_delivery_outbox DROP CONSTRAINT %I',constraint_name);
  END LOOP;
END
$$;
ALTER TABLE public.portal_delivery_outbox
  DROP CONSTRAINT IF EXISTS portal_delivery_outbox_status_check;

UPDATE public.portal_delivery_outbox
SET status='review_required',failure_code='provider_ambiguous',
    lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
WHERE delivery_mode='provider' AND status IN ('queued','retry') AND failure_code='provider_unavailable';

ALTER TABLE public.portal_delivery_outbox
  ADD CONSTRAINT portal_delivery_outbox_status_check
    CHECK (status IN ('queued','processing','delivered','simulated','retry','failed','cancelled','review_required')),
  ADD CONSTRAINT portal_delivery_outbox_failure_code_check
    CHECK (failure_code IN ('provider_ambiguous','provider_rejected','provider_retryable','attempts_exhausted','cancelled')),
  ADD CONSTRAINT portal_delivery_outbox_status_failure_check
    CHECK ((status IN ('queued','retry') AND (failure_code IS NULL OR failure_code='provider_retryable'))
      OR (status='processing' AND failure_code IS NULL)
      OR (status='delivered' AND failure_code IS NULL)
      OR (status='failed' AND failure_code IN ('provider_rejected','attempts_exhausted'))
      OR (status='review_required' AND failure_code='provider_ambiguous')
      OR (status='cancelled' AND failure_code='cancelled')
      OR (status='simulated' AND failure_code IS NULL));

ALTER TABLE public.portal_delivery_outbox
  ADD CONSTRAINT portal_delivery_outbox_payload_shape_check
  CHECK ((delivery_mode='provider' AND status<>'simulated'
      AND destination_fingerprint IS NOT NULL AND octet_length(destination_fingerprint)=32
      AND fingerprint_key_id IS NOT NULL AND encryption_key_id IS NOT NULL
      AND encryption_nonce IS NOT NULL AND octet_length(encryption_nonce)=12
      AND encryption_tag IS NOT NULL AND octet_length(encryption_tag)=16
      AND encrypted_payload IS NOT NULL AND octet_length(encrypted_payload) BETWEEN 1 AND 8192)
    OR (delivery_mode='local_capture' AND status='simulated'
      AND destination_fingerprint IS NULL AND fingerprint_key_id IS NULL AND encryption_key_id IS NULL
      AND encryption_nonce IS NULL AND encryption_tag IS NULL AND encrypted_payload IS NULL
      AND attempts=0 AND lease_actor_id IS NULL AND lease_token IS NULL AND lease_expires_at IS NULL
      AND failure_code IS NULL AND provider_receipt IS NULL)
  );

DROP INDEX public.portal_delivery_outbox_queue_idx;
CREATE INDEX portal_delivery_outbox_queue_idx
  ON public.portal_delivery_outbox(agency_id,status,available_at,created_at,id)
  WHERE status IN ('queued','processing','retry');

COMMENT ON COLUMN public.portal_delivery_outbox.status IS
  'review_required means external acceptance is ambiguous and must be reconciled; it is never eligible for automatic retry.';
COMMENT ON COLUMN public.portal_delivery_outbox.failure_code IS
  'provider_ambiguous requires review; provider_retryable is an explicit non-acceptance response (HTTP 429); only that code may retry.';

COMMIT;
