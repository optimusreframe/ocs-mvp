BEGIN;

ALTER TABLE import_source_records
  ADD COLUMN created_mortgage_id uuid,
  ADD COLUMN created_mortgage_version_at_import integer,
  ADD CONSTRAINT import_source_records_created_mortgage_version_check
    CHECK ((created_mortgage_id IS NULL AND created_mortgage_version_at_import IS NULL)
      OR (created_mortgage_id IS NOT NULL AND created_mortgage_version_at_import > 0)),
  ADD CONSTRAINT import_source_records_created_mortgage_fk
    FOREIGN KEY (agency_id, created_mortgage_id)
    REFERENCES property_mortgages(agency_id, id) ON DELETE SET NULL (created_mortgage_id);

GRANT DELETE ON property_mortgages TO ocs_app;
GRANT UPDATE (created_mortgage_id, created_mortgage_version_at_import) ON import_source_records TO ocs_app;

COMMENT ON COLUMN import_source_records.created_mortgage_id IS
  'Mortgage created by this import row; used only for guarded reversal when unchanged.';

COMMIT;
