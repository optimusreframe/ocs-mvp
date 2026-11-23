BEGIN;

ALTER TABLE agency_access_policies
  ADD COLUMN document_access text NOT NULL DEFAULT 'standard_only'
    CHECK (document_access IN ('standard_only', 'all'));

COMMIT;
