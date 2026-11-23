BEGIN;

ALTER TABLE import_source_records
  ADD COLUMN client_created boolean NOT NULL DEFAULT false,
  ADD COLUMN property_created boolean NOT NULL DEFAULT true,
  ADD COLUMN created_policyholder_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  ADD COLUMN client_version_at_import integer NOT NULL DEFAULT 1 CHECK (client_version_at_import > 0),
  ADD COLUMN property_version_at_import integer NOT NULL DEFAULT 1 CHECK (property_version_at_import > 0),
  ADD COLUMN claim_version_at_import integer NOT NULL DEFAULT 1 CHECK (claim_version_at_import > 0),
  ADD CONSTRAINT import_source_records_created_policyholders_limit
    CHECK (cardinality(created_policyholder_ids) <= 10);

COMMENT ON COLUMN import_source_records.client_created IS
  'Whether this import created the linked client; matched clients are never eligible for import rollback.';
COMMENT ON COLUMN import_source_records.property_created IS
  'Whether this import created the linked property; retained as provenance for guarded recovery.';
COMMENT ON COLUMN import_source_records.created_policyholder_ids IS
  'Only policyholders created by this imported row; reused policyholders are deliberately excluded.';
COMMENT ON COLUMN import_source_records.claim_version_at_import IS
  'Initial claim version captured for future guarded rollback planning; never treated as authorization by itself.';

COMMIT;
