BEGIN;

CREATE TABLE agencies (
  id uuid PRIMARY KEY,
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  status text NOT NULL CHECK (status IN ('active', 'suspended', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id)
);

CREATE TABLE clients (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  email text,
  phone text,
  status text NOT NULL CHECK (status IN ('active', 'archived', 'deleted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, id),
  UNIQUE (agency_id, email)
);

CREATE TABLE policyholders (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  client_id uuid NOT NULL,
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  status text NOT NULL CHECK (status IN ('active', 'archived', 'deleted')),
  PRIMARY KEY (agency_id, id),
  FOREIGN KEY (agency_id, client_id) REFERENCES clients(agency_id, id)
);

CREATE TABLE properties (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  client_id uuid NOT NULL,
  address_line1 text NOT NULL CHECK (length(address_line1) BETWEEN 1 AND 200),
  city text NOT NULL CHECK (length(city) BETWEEN 1 AND 100),
  region char(2) NOT NULL CHECK (region ~ '^[A-Z]{2}$'),
  postal_code text NOT NULL CHECK (length(postal_code) BETWEEN 1 AND 16),
  status text NOT NULL CHECK (status IN ('active', 'archived', 'deleted')),
  PRIMARY KEY (agency_id, id),
  UNIQUE (agency_id, id, client_id),
  FOREIGN KEY (agency_id, client_id) REFERENCES clients(agency_id, id)
);

CREATE TABLE policies (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  client_id uuid NOT NULL,
  property_id uuid NOT NULL,
  carrier_name text NOT NULL CHECK (length(carrier_name) BETWEEN 1 AND 120),
  policy_number text NOT NULL,
  effective_date date NOT NULL,
  expiration_date date,
  status text NOT NULL CHECK (status IN ('active', 'archived', 'deleted')),
  PRIMARY KEY (agency_id, id),
  FOREIGN KEY (agency_id, client_id) REFERENCES clients(agency_id, id),
  FOREIGN KEY (agency_id, property_id, client_id) REFERENCES properties(agency_id, id, client_id),
  CHECK (expiration_date IS NULL OR expiration_date >= effective_date)
);

CREATE TABLE memberships (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('agency_admin', 'adjuster', 'assistant', 'accounting')),
  status text NOT NULL CHECK (status IN ('active', 'suspended', 'revoked')),
  PRIMARY KEY (agency_id, id),
  UNIQUE (agency_id, user_id)
);

CREATE TABLE adjuster_licenses (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  membership_id uuid NOT NULL,
  region char(2) NOT NULL CHECK (region ~ '^[A-Z]{2}$'),
  valid_from date NOT NULL,
  expires_at date NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'suspended', 'expired')),
  PRIMARY KEY (agency_id, id),
  FOREIGN KEY (agency_id, membership_id) REFERENCES memberships(agency_id, id),
  CHECK (expires_at >= valid_from)
);

CREATE TABLE claim_workflows (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  initial_stage text NOT NULL,
  stages jsonb NOT NULL CHECK (jsonb_typeof(stages) = 'array'),
  transitions jsonb NOT NULL CHECK (jsonb_typeof(transitions) = 'array'),
  PRIMARY KEY (agency_id, id, version),
  UNIQUE (agency_id, id, version, status)
);

CREATE TABLE claims (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  client_id uuid NOT NULL,
  property_id uuid NOT NULL,
  policy_id uuid,
  loss_type text NOT NULL CHECK (loss_type IN ('water', 'mold', 'wind', 'hurricane', 'fire', 'other')),
  loss_date date NOT NULL,
  region char(2) NOT NULL CHECK (region ~ '^[A-Z]{2}$'),
  stage text NOT NULL,
  status text NOT NULL CHECK (status IN ('open', 'closed')),
  workflow_id uuid NOT NULL,
  workflow_version integer NOT NULL,
  assignee_membership_id uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, id),
  FOREIGN KEY (agency_id, client_id) REFERENCES clients(agency_id, id),
  FOREIGN KEY (agency_id, property_id) REFERENCES properties(agency_id, id),
  FOREIGN KEY (agency_id, policy_id) REFERENCES policies(agency_id, id),
  FOREIGN KEY (agency_id, workflow_id, workflow_version) REFERENCES claim_workflows(agency_id, id, version),
  FOREIGN KEY (agency_id, assignee_membership_id) REFERENCES memberships(agency_id, id)
);

CREATE INDEX claims_agency_status_updated_idx ON claims(agency_id, status, updated_at DESC);
CREATE INDEX claims_agency_assignee_idx ON claims(agency_id, assignee_membership_id, updated_at DESC);

CREATE TABLE claim_policyholders (
  agency_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  policyholder_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, claim_id, policyholder_id),
  FOREIGN KEY (agency_id, claim_id) REFERENCES claims(agency_id, id),
  FOREIGN KEY (agency_id, policyholder_id) REFERENCES policyholders(agency_id, id)
);

CREATE TABLE tasks (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  claim_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  assignee_membership_id uuid NOT NULL,
  due_at timestamptz,
  priority text NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status text NOT NULL CHECK (status IN ('open', 'in_progress', 'blocked', 'done', 'cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, id),
  FOREIGN KEY (agency_id, claim_id) REFERENCES claims(agency_id, id),
  FOREIGN KEY (agency_id, assignee_membership_id) REFERENCES memberships(agency_id, id)
);

CREATE TABLE documents (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  claim_id uuid NOT NULL,
  document_type text NOT NULL DEFAULT 'other' CHECK (length(document_type) BETWEEN 1 AND 80),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  media_type text NOT NULL CHECK (length(media_type) BETWEEN 1 AND 127),
  byte_size bigint CHECK (byte_size IS NULL OR byte_size BETWEEN 0 AND 52428800),
  classification text NOT NULL CHECK (classification IN ('internal', 'customer_shareable', 'restricted')),
  scan_status text NOT NULL CHECK (scan_status IN ('not_uploaded', 'pending', 'clean', 'rejected')),
  status text NOT NULL CHECK (status IN ('metadata_only', 'quarantined', 'available_internal', 'archived')),
  visibility text NOT NULL DEFAULT 'internal' CHECK (visibility IN ('internal', 'customer')),
  policyholder_id uuid,
  content_version integer NOT NULL DEFAULT 1 CHECK (content_version > 0),
  visibility_revision integer NOT NULL DEFAULT 1 CHECK (visibility_revision > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, id),
  FOREIGN KEY (agency_id, claim_id) REFERENCES claims(agency_id, id),
  FOREIGN KEY (agency_id, policyholder_id) REFERENCES policyholders(agency_id, id),
  CHECK (visibility <> 'customer' OR (policyholder_id IS NOT NULL AND classification = 'customer_shareable' AND scan_status = 'clean' AND status = 'available_internal'))
);

CREATE TABLE audit_events (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK (length(event_type) BETWEEN 1 AND 100),
  object_type text NOT NULL CHECK (length(object_type) BETWEEN 1 AND 80),
  object_id uuid NOT NULL,
  result text NOT NULL CHECK (result IN ('success', 'denied', 'failure')),
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, id)
);

CREATE INDEX audit_events_agency_time_idx ON audit_events(agency_id, occurred_at DESC);

CREATE FUNCTION app_current_agency() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('ocs.agency_id', true), '')::uuid $$;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'agencies', 'clients', 'policyholders', 'properties', 'policies', 'memberships',
    'adjuster_licenses', 'claim_workflows', 'claims', 'claim_policyholders', 'tasks', 'documents', 'audit_events'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    IF table_name = 'agencies' THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (id = app_current_agency()) WITH CHECK (id = app_current_agency())', table_name);
    ELSE
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (agency_id = app_current_agency()) WITH CHECK (agency_id = app_current_agency())', table_name);
    END IF;
  END LOOP;
END $$;

GRANT USAGE ON SCHEMA public TO ocs_app;
GRANT SELECT, INSERT, UPDATE ON agencies, clients, policyholders, properties, policies, memberships,
  adjuster_licenses, claim_workflows, claims, claim_policyholders, tasks, documents, audit_events TO ocs_app;
GRANT EXECUTE ON FUNCTION app_current_agency() TO ocs_app;

COMMIT;
