BEGIN;

ALTER TABLE agency_access_policies
  ADD COLUMN client_contact_visibility text NOT NULL DEFAULT 'visible'
    CHECK (client_contact_visibility IN ('visible', 'hidden'));

COMMIT;
