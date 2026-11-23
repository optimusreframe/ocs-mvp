BEGIN;

CREATE TABLE document_template_artifact_sources (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  document_id uuid NOT NULL,
  template_draft_id uuid NOT NULL,
  template_version integer NOT NULL CHECK (template_version > 0),
  claim_version integer NOT NULL CHECK (claim_version > 0),
  template_snapshot jsonb NOT NULL CHECK (jsonb_typeof(template_snapshot) = 'object'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, document_id),
  FOREIGN KEY (agency_id, document_id) REFERENCES documents(agency_id, id),
  FOREIGN KEY (agency_id, template_draft_id) REFERENCES agency_document_template_drafts(agency_id, id)
);

ALTER TABLE document_template_artifact_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_template_artifact_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_template_artifact_sources
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT ON document_template_artifact_sources TO ocs_app;

COMMENT ON TABLE document_template_artifact_sources IS
  'Immutable tenant-scoped template/version and claim-version provenance for generated, quarantined document artifacts. The snapshot stores template configuration only, not resolved client values.';

COMMIT;
