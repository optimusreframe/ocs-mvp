BEGIN;

-- Portal and Mitigation request retries re-read their current tenant/claim
-- scoped rows. Do not duplicate the free-text request/response in the cache.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation IN ('portal-request.create','portal-request.update',
  'mitigation-request.create','mitigation-request.update')
  AND response_body->'id' IS NOT NULL;

-- Share replay needs only the partner key; the current share projection is
-- reconstructed from the claim route and source tables.
UPDATE idempotency_records
SET response_body=jsonb_build_object('partnerId',response_body->'partnerId')
WHERE operation IN ('mitigation-share.create','mitigation-share.update')
  AND response_body->'partnerId' IS NOT NULL;

COMMIT;
