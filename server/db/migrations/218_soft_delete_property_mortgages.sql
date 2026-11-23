BEGIN;

ALTER TABLE property_mortgages
  DROP CONSTRAINT property_mortgages_status_check;

ALTER TABLE property_mortgages
  ADD CONSTRAINT property_mortgages_status_check
    CHECK (status IN ('active', 'archived', 'deleted'));

COMMIT;
