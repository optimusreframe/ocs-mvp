BEGIN;

-- Existing dynamic fields may contain personal or financial data. Until an
-- agency admin explicitly classifies them, keep them restricted to admins.
ALTER TABLE agency_custom_fields
  ADD COLUMN classification text NOT NULL DEFAULT 'restricted'
    CHECK (classification IN ('internal','sensitive','restricted'));

COMMIT;
