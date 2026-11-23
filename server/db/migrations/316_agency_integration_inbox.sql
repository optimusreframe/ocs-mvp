BEGIN;

CREATE TABLE agency_integration_connections (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('gmail','google_sheets','vonage','whatsapp')),
  status text NOT NULL DEFAULT 'disconnected' CHECK (status IN ('disconnected','connected','paused','error')),
  access_mode text NOT NULL CHECK (access_mode IN ('read_only','inbound_review_only')),
  capabilities text[] NOT NULL,
  credential_reference text,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  synthetic boolean NOT NULL DEFAULT true,
  external_services boolean NOT NULL DEFAULT false,
  PRIMARY KEY (agency_id,id),
  CHECK ((provider='gmail' AND access_mode='read_only' AND capabilities=ARRAY['gmail.readonly']::text[])
    OR (provider='google_sheets' AND access_mode='read_only' AND capabilities=ARRAY['spreadsheets.readonly']::text[])
    OR (provider='vonage' AND access_mode='read_only' AND capabilities=ARRAY['reports.read']::text[])
    OR (provider='whatsapp' AND access_mode='inbound_review_only' AND capabilities=ARRAY['inbound_webhook']::text[])),
  CHECK ((status='disconnected' AND credential_reference IS NULL AND synthetic AND NOT external_services)
    OR (status IN ('connected','paused','error') AND credential_reference IS NOT NULL AND credential_reference ~ '^secret://[A-Za-z0-9._:/-]{1,200}$' AND NOT synthetic AND external_services)),
  CHECK (credential_reference IS NULL OR credential_reference ~ '^secret://[A-Za-z0-9._:/-]{1,200}$')
);
CREATE INDEX agency_integration_connections_list_idx ON agency_integration_connections(agency_id,provider,created_at DESC,id DESC);

CREATE TABLE agency_integration_inbox_drafts (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  event_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending_classification' CHECK (status IN ('pending_classification','submitted_for_review','applied','rejected')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  synthetic boolean NOT NULL DEFAULT true CHECK (synthetic),
  external_services boolean NOT NULL DEFAULT false CHECK (NOT external_services),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,event_id)
);

CREATE TABLE agency_integration_inbox_events (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('gmail','google_sheets','vonage','whatsapp')),
  source_event_key text NOT NULL CHECK (source_event_key ~ '^[a-f0-9]{64}$'),
  event_type text NOT NULL,
  payload_digest text NOT NULL CHECK (payload_digest ~ '^[a-f0-9]{64}$'),
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received','needs_review','associated','drafted','ignored')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  candidate_claim_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  claim_id uuid,
  draft_id uuid,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  synthetic boolean NOT NULL DEFAULT true CHECK (synthetic),
  external_services boolean NOT NULL DEFAULT false CHECK (NOT external_services),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,connection_id,source_event_key),
  FOREIGN KEY (agency_id,connection_id) REFERENCES agency_integration_connections(agency_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (agency_id,claim_id) REFERENCES claims(agency_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (agency_id,draft_id) REFERENCES agency_integration_inbox_drafts(agency_id,id) ON DELETE RESTRICT,
  CHECK ((provider='gmail' AND event_type='gmail.message.received')
    OR (provider='google_sheets' AND event_type='google_sheets.snapshot.available')
    OR (provider='vonage' AND event_type IN ('vonage.call.recorded','vonage.message.received'))
    OR (provider='whatsapp' AND event_type='whatsapp.message.received')),
  CHECK ((status='received' AND cardinality(candidate_claim_ids)=0 AND claim_id IS NULL AND draft_id IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status='needs_review' AND claim_id IS NULL AND draft_id IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status='associated' AND claim_id IS NOT NULL AND draft_id IS NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    OR (status='drafted' AND claim_id IS NULL AND draft_id IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    OR (status='ignored' AND claim_id IS NULL AND draft_id IS NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
ALTER TABLE agency_integration_inbox_drafts ADD CONSTRAINT integration_inbox_draft_event_fk
  FOREIGN KEY (agency_id,event_id) REFERENCES agency_integration_inbox_events(agency_id,id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX agency_integration_inbox_list_idx ON agency_integration_inbox_events(agency_id,status,received_at DESC,id DESC);
CREATE INDEX agency_integration_inbox_candidate_idx ON agency_integration_inbox_events USING gin(candidate_claim_ids);

DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['agency_integration_connections','agency_integration_inbox_events','agency_integration_inbox_drafts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',relation_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',relation_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency())',relation_name);
  END LOOP;
END $$;

GRANT SELECT,INSERT,UPDATE ON agency_integration_connections TO ocs_app;
GRANT SELECT,INSERT,UPDATE ON agency_integration_inbox_events TO ocs_app;
GRANT SELECT,INSERT,UPDATE ON agency_integration_inbox_drafts TO ocs_app;
REVOKE DELETE,TRUNCATE ON agency_integration_connections,agency_integration_inbox_events,agency_integration_inbox_drafts FROM ocs_app;

CREATE FUNCTION guard_agency_integration_inbox_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'integration inbox history is retained' USING ERRCODE='55000'; END IF;
  IF NEW.agency_id<>OLD.agency_id OR NEW.id<>OLD.id OR NEW.version<>OLD.version+1 OR NEW.created_at<>OLD.created_at OR NEW.created_by<>OLD.created_by THEN
    RAISE EXCEPTION 'integration inbox records require immutable identity and versioned transitions' USING ERRCODE='55000';
  END IF;
  IF TG_TABLE_NAME='agency_integration_connections' THEN
    IF NEW.provider<>OLD.provider OR NEW.access_mode<>OLD.access_mode OR NEW.capabilities<>OLD.capabilities THEN
      RAISE EXCEPTION 'integration provider and access scope are immutable' USING ERRCODE='55000';
    END IF;
    IF NOT ((OLD.status='disconnected' AND NEW.status IN ('connected','paused'))
      OR (OLD.status='connected' AND NEW.status IN ('paused','error'))
      OR (OLD.status='paused' AND NEW.status IN ('connected','error'))
      OR (OLD.status='error' AND NEW.status='disconnected')) THEN
      RAISE EXCEPTION 'integration connection transition is not allowed' USING ERRCODE='55000';
    END IF;
  ELSIF TG_TABLE_NAME='agency_integration_inbox_events' THEN
    IF NEW.connection_id<>OLD.connection_id OR NEW.provider<>OLD.provider OR NEW.source_event_key<>OLD.source_event_key OR NEW.event_type<>OLD.event_type OR NEW.payload_digest<>OLD.payload_digest OR NEW.occurred_at<>OLD.occurred_at OR NEW.synthetic IS DISTINCT FROM OLD.synthetic OR NEW.external_services IS DISTINCT FROM OLD.external_services THEN
      RAISE EXCEPTION 'integration event source metadata is immutable' USING ERRCODE='55000';
    END IF;
    IF NOT ((OLD.status='received' AND NEW.status='needs_review')
      OR (OLD.status='needs_review' AND NEW.status IN ('associated','drafted','ignored'))) THEN
      RAISE EXCEPTION 'integration inbox event transition is not allowed' USING ERRCODE='55000';
    END IF;
  ELSIF TG_TABLE_NAME='agency_integration_inbox_drafts' THEN
    IF NEW.event_id<>OLD.event_id OR NEW.synthetic IS DISTINCT FROM OLD.synthetic OR NEW.external_services IS DISTINCT FROM OLD.external_services THEN
      RAISE EXCEPTION 'integration draft source metadata is immutable' USING ERRCODE='55000';
    END IF;
    IF NOT ((OLD.status='pending_classification' AND NEW.status IN ('submitted_for_review','rejected'))
      OR (OLD.status='submitted_for_review' AND NEW.status IN ('applied','rejected'))) THEN
      RAISE EXCEPTION 'integration draft transition is not allowed' USING ERRCODE='55000';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agency_integration_connections_guard BEFORE UPDATE OR DELETE ON agency_integration_connections FOR EACH ROW EXECUTE FUNCTION guard_agency_integration_inbox_mutation();
CREATE TRIGGER agency_integration_inbox_events_guard BEFORE UPDATE OR DELETE ON agency_integration_inbox_events FOR EACH ROW EXECUTE FUNCTION guard_agency_integration_inbox_mutation();
CREATE TRIGGER agency_integration_inbox_drafts_guard BEFORE UPDATE OR DELETE ON agency_integration_inbox_drafts FOR EACH ROW EXECUTE FUNCTION guard_agency_integration_inbox_mutation();
REVOKE ALL ON FUNCTION guard_agency_integration_inbox_mutation() FROM PUBLIC;

COMMENT ON TABLE agency_integration_connections IS 'Agency-scoped provider metadata. Secret values are never stored; disconnected demo proposals remain synthetic and external-effect free.';
COMMENT ON TABLE agency_integration_inbox_events IS 'Tenant-scoped metadata-only integration inbox; provider content, attachments, contact values and credentials are not stored.';
COMMENT ON TABLE agency_integration_inbox_drafts IS 'Empty classification work items created from unmatched synthetic inbox events; client/claim values are not materialized here.';

COMMIT;
