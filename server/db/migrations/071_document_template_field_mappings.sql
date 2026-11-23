BEGIN;

ALTER TABLE agency_document_template_drafts
  ADD COLUMN field_mappings jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT agency_document_template_drafts_field_mappings_check
    CHECK (CASE WHEN jsonb_typeof(field_mappings)='array' THEN jsonb_array_length(field_mappings)<=100 ELSE false END);

COMMENT ON COLUMN agency_document_template_drafts.field_mappings IS
  'Allowlisted tenant template field mappings. Values are resolved from server-owned synthetic context for local previews only.';

COMMIT;
