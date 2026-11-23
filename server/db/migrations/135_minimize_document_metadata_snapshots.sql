BEGIN;

-- Metadata retries reconstruct the current document under the route's claim or
-- client scope. Publication retries require only the document route key.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation IN ('document.metadata.create','document.metadata.update',
  'policy.document.metadata.create','policy.document.metadata.archive')
  AND response_body->'id' IS NOT NULL;

UPDATE idempotency_records
SET response_body=jsonb_build_object('documentId',response_body->'documentId')
WHERE operation='document.publication.set'
  AND response_body->'documentId' IS NOT NULL;

COMMIT;
