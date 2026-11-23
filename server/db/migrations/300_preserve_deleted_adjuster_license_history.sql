BEGIN;

-- License snapshots are historical evidence. They must outlive both the
-- operational license row and its membership; retain agency_id as the tenant
-- anchor while keeping the two object IDs as opaque historical identifiers.
ALTER TABLE agency_adjuster_license_history
  DROP CONSTRAINT agency_adjuster_license_history_agency_id_membership_id_fkey,
  DROP CONSTRAINT agency_adjuster_license_history_agency_id_license_id_fkey;

-- Cascading deletes were the only reason these guards allowed nested deletes.
-- With history detached from live rows, reject mutation at every trigger depth.
CREATE OR REPLACE FUNCTION reject_agency_adjuster_license_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'adjuster license history is immutable' USING ERRCODE='55000';
END $$;

CREATE OR REPLACE FUNCTION reject_agency_membership_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'agency membership history is immutable' USING ERRCODE='55000';
END $$;

COMMIT;
