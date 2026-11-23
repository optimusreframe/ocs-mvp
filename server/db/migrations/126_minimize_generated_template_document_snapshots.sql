BEGIN;

-- Generated-document retries reconstruct current document metadata and immutable
-- template provenance from tenant-scoped source tables, so cache only the id.
UPDATE idempotency_records
SET response_body = jsonb_build_object('id', response_body->'id')
WHERE operation = 'document.template_artifact.generate'
  AND response_body ? 'id'
  AND response_body <> jsonb_build_object('id', response_body->'id');

COMMIT;
