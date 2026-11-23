BEGIN;

ALTER TABLE documents
  ADD CONSTRAINT documents_agency_id_id_client_unique UNIQUE (agency_id,id,client_id);

CREATE TABLE policy_extraction_drafts (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  client_id uuid NOT NULL,
  document_id uuid NOT NULL,
  source_content_sha256 text NOT NULL CHECK (source_content_sha256 ~ '^[0-9a-f]{64}$'),
  candidates jsonb NOT NULL CHECK (jsonb_typeof(candidates)='object' AND octet_length(candidates::text)<=32768),
  accepted_fields jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(accepted_fields)='array' AND jsonb_array_length(accepted_fields)<=30),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_review','approved','rejected')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  FOREIGN KEY (agency_id,client_id) REFERENCES clients(agency_id,id),
  FOREIGN KEY (agency_id,document_id,client_id) REFERENCES documents(agency_id,id,client_id),
  CHECK ((status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL) OR (status NOT IN ('approved','rejected') AND reviewed_by IS NULL AND reviewed_at IS NULL)),
  CHECK ((status='approved' AND jsonb_array_length(accepted_fields)>0) OR (status<>'approved' AND jsonb_array_length(accepted_fields)=0))
);

CREATE INDEX policy_extraction_drafts_document_idx ON policy_extraction_drafts(agency_id,document_id,created_at DESC,id DESC);
CREATE INDEX policy_extraction_drafts_client_status_idx ON policy_extraction_drafts(agency_id,client_id,status,created_at DESC,id DESC);

ALTER TABLE policy_extraction_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_extraction_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON policy_extraction_drafts
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON policy_extraction_drafts TO ocs_app;

ALTER TABLE agency_role_capabilities DROP CONSTRAINT agency_role_capabilities_capabilities_check;
ALTER TABLE agency_role_capabilities ADD CONSTRAINT agency_role_capabilities_capabilities_check CHECK (capabilities <@ ARRAY[
  'clients.read','clients.write','claims.read','claims.write','claims.assign','tasks.read','tasks.write','calendar.read','calendar.write',
  'notes.read','notes.write','documents.read','documents.write','documents.extract','documents.review_extraction','approvals.read','approvals.write','activity.read'
]::text[]);
UPDATE agency_role_capabilities SET capabilities=array_append(capabilities,'documents.extract'),version=version+1,updated_at=now()
  WHERE role='adjuster' AND NOT capabilities @> ARRAY['documents.extract']::text[];
UPDATE agency_role_capabilities SET capabilities=array_append(capabilities,'documents.review_extraction'),version=version+1,updated_at=now()
  WHERE role='agency_admin' AND NOT capabilities @> ARRAY['documents.review_extraction']::text[];

COMMENT ON TABLE policy_extraction_drafts IS 'Tenant-scoped, human-reviewed policy field candidates. Approval records selected suggestions only and never mutates customer records.';
COMMENT ON COLUMN policy_extraction_drafts.candidates IS 'Allowlisted candidate values with confidence and source page; no raw source text or account data.';
COMMENT ON COLUMN policy_extraction_drafts.accepted_fields IS 'Field paths explicitly accepted by a separate reviewer; not applied to business entities.';

COMMIT;
