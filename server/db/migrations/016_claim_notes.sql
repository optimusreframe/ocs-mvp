BEGIN;

ALTER TABLE agency_access_policies
  ADD COLUMN note_access text NOT NULL DEFAULT 'standard_only'
    CHECK (note_access IN ('standard_only', 'all'));

CREATE TABLE claim_notes (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  claim_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  classification text NOT NULL DEFAULT 'internal'
    CHECK (classification IN ('internal', 'restricted')),
  visibility text NOT NULL DEFAULT 'internal' CHECK (visibility = 'internal'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, id),
  FOREIGN KEY (agency_id, claim_id) REFERENCES claims(agency_id, id)
);

CREATE INDEX claim_notes_agency_claim_idx
  ON claim_notes(agency_id, claim_id, status, created_at DESC, id DESC);

ALTER TABLE claim_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON claim_notes
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT, UPDATE ON claim_notes TO ocs_app;

COMMIT;
