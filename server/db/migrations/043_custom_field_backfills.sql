BEGIN;

CREATE TABLE custom_field_backfills (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  custom_field_id uuid NOT NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('client','claim')),
  field_version integer NOT NULL CHECK (field_version > 0),
  set_required boolean NOT NULL DEFAULT false,
  items jsonb NOT NULL CHECK (jsonb_typeof(items)='array' AND octet_length(items::text)<=9437184),
  item_count integer NOT NULL CHECK (item_count BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','applied','rejected','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  decided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  PRIMARY KEY (agency_id,id),
  FOREIGN KEY (agency_id,custom_field_id) REFERENCES agency_custom_fields(agency_id,id),
  CHECK ((status IN ('draft','pending') AND jsonb_array_length(items)=item_count AND item_count BETWEEN 1 AND 1000) OR (status NOT IN ('draft','pending') AND jsonb_array_length(items)=0)),
  CHECK ((status IN ('applied','rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL) OR status NOT IN ('applied','rejected'))
);

CREATE INDEX custom_field_backfills_agency_status_idx
  ON custom_field_backfills(agency_id,status,created_at DESC,id DESC);

ALTER TABLE custom_field_backfills ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_field_backfills FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON custom_field_backfills
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON custom_field_backfills TO ocs_app;

COMMENT ON TABLE custom_field_backfills IS
  'Tenant-scoped custom field backfill proposals. Values are visible to authorized agency administrators only and are erased after a terminal decision.';

COMMIT;
