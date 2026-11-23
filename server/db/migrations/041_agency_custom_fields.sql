BEGIN;

CREATE TABLE agency_custom_fields (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  entity_type text NOT NULL CHECK (entity_type IN ('client','claim')),
  field_key text NOT NULL CHECK (field_key ~ '^[a-z][a-z0-9_]{1,47}$'),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
  field_type text NOT NULL CHECK (field_type IN ('text','number','date','boolean','select')),
  options jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(options)='array' AND octet_length(options::text)<=8192),
  required boolean NOT NULL DEFAULT false,
  read_roles text[] NOT NULL DEFAULT ARRAY['adjuster','assistant']::text[],
  write_roles text[] NOT NULL DEFAULT ARRAY['adjuster','assistant']::text[],
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 10000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,entity_type,field_key),
  CHECK (read_roles <@ ARRAY['adjuster','assistant','accounting']::text[]),
  CHECK (write_roles <@ ARRAY['adjuster','assistant','accounting']::text[]),
  CHECK (write_roles <@ read_roles),
  CHECK ((field_type='select' AND jsonb_array_length(options) BETWEEN 1 AND 50) OR (field_type<>'select' AND options='[]'::jsonb))
);

CREATE INDEX agency_custom_fields_visible_idx
  ON agency_custom_fields(agency_id,entity_type,status,sort_order,id);

ALTER TABLE agency_custom_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_custom_fields FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_custom_fields
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON agency_custom_fields TO ocs_app;

COMMENT ON TABLE agency_custom_fields IS
  'Tenant-owned client/claim field definitions; values are stored separately from field metadata and access is role-filtered.';

COMMIT;
