BEGIN;

ALTER TABLE agency_role_capabilities DROP CONSTRAINT agency_role_capabilities_capabilities_check;
ALTER TABLE agency_role_capabilities ADD CONSTRAINT agency_role_capabilities_capabilities_check CHECK (capabilities <@ ARRAY[
  'clients.read','clients.write','claims.read','claims.write','claims.assign','claims.reopen','tasks.read','tasks.write',
  'calendar.read','calendar.write','notes.read','notes.write','documents.read','documents.write','documents.publish',
  'documents.extract','documents.review_extraction','portal_requests.read','portal_requests.write','mitigation_requests.read',
  'mitigation_requests.write','mitigation_shares.manage','approvals.read','approvals.write','automations.manage','workflows.manage',
  'documents.templates.manage','activity.read','finance.read','finance.reconcile'
]::text[]);

UPDATE agency_role_capabilities SET capabilities=array_append(capabilities,'finance.read'),version=version+1,updated_at=now()
  WHERE role='accounting' AND NOT capabilities @> ARRAY['finance.read']::text[];
UPDATE agency_role_capabilities SET capabilities=array_append(capabilities,'finance.reconcile'),version=version+1,updated_at=now()
  WHERE role='accounting' AND NOT capabilities @> ARRAY['finance.reconcile']::text[];

CREATE FUNCTION app_default_accounting_finance_capabilities() RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF NEW.role='accounting' THEN
    NEW.capabilities:=ARRAY(SELECT DISTINCT capability FROM unnest(NEW.capabilities||ARRAY['finance.read','finance.reconcile']::text[]) AS capability ORDER BY capability);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER default_accounting_finance_capabilities
  BEFORE INSERT ON agency_role_capabilities
  FOR EACH ROW EXECUTE FUNCTION app_default_accounting_finance_capabilities();

CREATE TABLE finance_source_rows (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  source_snapshot_id text NOT NULL CHECK (length(source_snapshot_id) BETWEEN 1 AND 80),
  source_sheet text NOT NULL CHECK (source_sheet IN ('Leads','Transactions','Gastos','Entradas')),
  source_reference text NOT NULL CHECK (length(source_reference) BETWEEN 1 AND 120),
  source_version text NOT NULL CHECK (length(source_version) BETWEEN 1 AND 120),
  source_date date NOT NULL,
  customer_label text NOT NULL CHECK (length(customer_label) BETWEEN 1 AND 160),
  claim_reference text CHECK (claim_reference IS NULL OR length(claim_reference) <= 80),
  entry_type text NOT NULL CHECK (entry_type IN ('lead','carrier-payment','agency-receipt','check-received','expense')),
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 300),
  amount_cents integer NOT NULL,
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  source_match text NOT NULL CHECK (source_match IN ('matched','review')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,source_snapshot_id,source_reference)
);

CREATE INDEX finance_source_rows_list_idx ON finance_source_rows(agency_id,source_date DESC,source_reference DESC);

CREATE TABLE finance_reconciliation_annotations (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  source_row_id uuid NOT NULL,
  source_version text NOT NULL CHECK (length(source_version) BETWEEN 1 AND 120),
  claim_id uuid,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  status text NOT NULL CHECK (status IN ('pending','associated','review')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,source_row_id),
  CHECK (status<>'associated' OR claim_id IS NOT NULL),
  FOREIGN KEY (agency_id,source_row_id) REFERENCES finance_source_rows(agency_id,id),
  FOREIGN KEY (agency_id,claim_id) REFERENCES claims(agency_id,id)
);

CREATE INDEX finance_annotations_claim_idx ON finance_reconciliation_annotations(agency_id,claim_id,updated_at DESC);

ALTER TABLE finance_source_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_source_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finance_source_rows
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT ON finance_source_rows TO ocs_app;

ALTER TABLE finance_reconciliation_annotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_reconciliation_annotations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finance_reconciliation_annotations
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE,DELETE ON finance_reconciliation_annotations TO ocs_app;

COMMIT;
