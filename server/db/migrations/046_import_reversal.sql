BEGIN;

ALTER TABLE import_batches
  DROP CONSTRAINT import_batches_status_check,
  ADD CONSTRAINT import_batches_status_check CHECK (status IN ('draft','pending','applied','rejected','cancelled','reversed')),
  ADD COLUMN reversed_by uuid,
  ADD COLUMN reversed_at timestamptz,
  ADD COLUMN reversal_reason text CHECK (reversal_reason IS NULL OR length(btrim(reversal_reason)) BETWEEN 10 AND 1000),
  ADD CONSTRAINT import_batches_reversal_metadata_check CHECK (
    (status='reversed' AND reversed_by IS NOT NULL AND reversed_at IS NOT NULL AND reversal_reason IS NOT NULL)
    OR (status<>'reversed' AND reversed_by IS NULL AND reversed_at IS NULL AND reversal_reason IS NULL)
  );

ALTER TABLE import_source_records
  ADD COLUMN claim_id_snapshot uuid,
  ADD COLUMN client_id_snapshot uuid;

UPDATE import_source_records isr
SET claim_id_snapshot=isr.claim_id,
    client_id_snapshot=isr.client_id;

ALTER TABLE import_source_records
  ALTER COLUMN claim_id DROP NOT NULL,
  ALTER COLUMN client_id DROP NOT NULL,
  DROP CONSTRAINT import_source_records_agency_id_claim_id_fkey,
  DROP CONSTRAINT import_source_records_agency_id_client_id_fkey,
  ADD CONSTRAINT import_source_records_reversal_snapshots_check CHECK (
    (claim_id IS NOT NULL AND client_id IS NOT NULL AND claim_id_snapshot IS NOT NULL AND client_id_snapshot IS NOT NULL)
    OR (claim_id IS NULL AND client_id IS NULL AND claim_id_snapshot IS NOT NULL AND client_id_snapshot IS NOT NULL)
  );

COMMENT ON COLUMN import_source_records.claim_id_snapshot IS 'Immutable source lineage identifier retained when a safely reversed claim is removed.';
COMMENT ON COLUMN import_batches.reversal_reason IS 'Required human reason for an audited, guarded import reversal.';

-- The application role uses these deletes only inside the guarded, audited
-- import reversal transaction after fresh dependency and version checks.
GRANT DELETE ON claims,properties,policyholders,clients,claim_policyholders TO ocs_app;
GRANT UPDATE (claim_id,client_id) ON import_source_records TO ocs_app;

COMMIT;
