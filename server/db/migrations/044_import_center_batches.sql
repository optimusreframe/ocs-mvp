BEGIN;

ALTER TABLE claims
  ADD COLUMN claim_number text CHECK (claim_number IS NULL OR length(btrim(claim_number)) BETWEEN 1 AND 120);
CREATE UNIQUE INDEX claims_agency_claim_number_unique
  ON claims(agency_id, upper(regexp_replace(claim_number,'[^A-Za-z0-9]','','g')))
  WHERE claim_number IS NOT NULL;

CREATE TABLE import_batches (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  source text NOT NULL CHECK (source IN ('ClaimWizard','Airtable','Google Sheets')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','applied','rejected','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  items jsonb NOT NULL CHECK (jsonb_typeof(items)='array' AND octet_length(items::text)<=1048576),
  item_count integer NOT NULL CHECK (item_count BETWEEN 1 AND 100),
  created_by uuid NOT NULL,
  decided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  PRIMARY KEY (agency_id,id),
  CHECK ((status IN ('draft','pending') AND jsonb_array_length(items)=item_count) OR (status NOT IN ('draft','pending') AND jsonb_array_length(items)=0)),
  CHECK ((status IN ('applied','rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL) OR status NOT IN ('applied','rejected'))
);
CREATE INDEX import_batches_agency_status_idx ON import_batches(agency_id,status,created_at DESC,id DESC);
ALTER TABLE import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_batches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON import_batches USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON import_batches TO ocs_app;

CREATE TABLE import_source_records (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  source text NOT NULL CHECK (source IN ('ClaimWizard','Airtable','Google Sheets')),
  source_record_id text NOT NULL CHECK (length(source_record_id) BETWEEN 1 AND 128),
  batch_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  client_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,source,source_record_id),
  FOREIGN KEY (agency_id,batch_id) REFERENCES import_batches(agency_id,id),
  FOREIGN KEY (agency_id,claim_id) REFERENCES claims(agency_id,id),
  FOREIGN KEY (agency_id,client_id) REFERENCES clients(agency_id,id)
);
ALTER TABLE import_source_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_source_records FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON import_source_records USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT ON import_source_records TO ocs_app;

COMMENT ON TABLE import_batches IS 'Local staged tenant import proposals; payload is allowlisted, synthetic-only in this runtime, and erased after terminal review.';
COMMENT ON TABLE import_source_records IS 'Tenant-scoped idempotency map from an approved source record to its OCS claim/client.';

COMMIT;
