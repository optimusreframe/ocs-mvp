BEGIN;

ALTER TABLE clients ADD COLUMN created_by uuid;
CREATE INDEX clients_agency_creator_idx ON clients(agency_id, created_by);

COMMIT;
