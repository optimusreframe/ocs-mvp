BEGIN;

-- Membership rows are operational access records and may be removed. Their
-- append-only snapshots are audit lineage and must survive that removal.
-- Keep agency_id as the restrictive tenant anchor; membership_id is retained
-- as an opaque historical identifier without a cascading live-row FK.
ALTER TABLE agency_membership_history
  DROP CONSTRAINT agency_membership_history_agency_id_membership_id_fkey;

COMMIT;
