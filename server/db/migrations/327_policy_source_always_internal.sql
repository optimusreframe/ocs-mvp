BEGIN;

ALTER TABLE documents
  ADD CONSTRAINT documents_policy_source_private_check
  CHECK (
    document_type <> 'policy_source'
    OR (classification = 'internal' AND visibility = 'internal' AND policyholder_id IS NULL)
  ) NOT VALID;

DO $policy_source_legacy_preflight$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM documents
    WHERE document_type = 'policy_source'
      AND (classification <> 'internal' OR visibility <> 'internal' OR policyholder_id IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'Migration 327 cannot enforce policy-source privacy; incompatible legacy rows require reviewed remediation before retry.'
      USING ERRCODE = '23514';
  END IF;
END
$policy_source_legacy_preflight$;

ALTER TABLE documents
  VALIDATE CONSTRAINT documents_policy_source_private_check;

COMMENT ON CONSTRAINT documents_policy_source_private_check ON documents IS
  'Policy source documents remain internal and are never associated with a portal policyholder.';

COMMIT;
