BEGIN;

-- This schema stores a future, reviewable tombstone lifecycle. It deliberately
-- grants no write path and creates no worker; production purge stays disabled.
CREATE TABLE document_blob_deletion_intents (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  document_id uuid NOT NULL,
  document_version integer NOT NULL CHECK (document_version>0),
  storage_key text NOT NULL CHECK (length(storage_key) BETWEEN 1 AND 1024
    AND storage_key !~ '(^/|(^|/)\.\.?(/|$)|\\|[[:cntrl:]])'),
  object_version text NOT NULL CHECK (length(object_version) BETWEEN 1 AND 512 AND object_version !~ '[[:cntrl:]]'),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  byte_size bigint NOT NULL CHECK (byte_size BETWEEN 1 AND 52428800),
  policy_draft_id uuid NOT NULL,
  policy_version integer NOT NULL CHECK (policy_version>0),
  policy_retention_days integer NOT NULL CHECK (policy_retention_days BETWEEN 1 AND 36500),
  policy_legal_basis text NOT NULL CHECK (length(btrim(policy_legal_basis)) BETWEEN 1 AND 500 AND policy_legal_basis !~ '[[:cntrl:]]'),
  policy_approval_id uuid NOT NULL,
  retention_started_at timestamptz NOT NULL,
  eligible_at timestamptz NOT NULL,
  preserve_lineage boolean NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending','leased','retry_wait','reconcile_required','bytes_removed','metadata_redacted','cancelled'
  )),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100),
  lease_actor_id uuid REFERENCES auth_principals(id) ON DELETE RESTRICT,
  lease_token uuid,
  lease_fence bigint NOT NULL DEFAULT 0 CHECK (lease_fence>=0),
  lease_expires_at timestamptz,
  retry_at timestamptz,
  removal_receipt jsonb,
  created_by uuid NOT NULL REFERENCES auth_principals(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  metadata_redacted_at timestamptz,
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,document_id,document_version),
  FOREIGN KEY (agency_id,document_id) REFERENCES documents(agency_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (agency_id,policy_draft_id) REFERENCES agency_retention_policy_drafts(agency_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (agency_id,policy_approval_id) REFERENCES agency_retention_policy_approvals(agency_id,id) ON DELETE RESTRICT,
  CHECK ((status='leased' AND lease_actor_id IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
      OR (status<>'leased' AND lease_actor_id IS NULL AND lease_token IS NULL AND lease_expires_at IS NULL)),
  CHECK ((status IN ('bytes_removed','metadata_redacted'))=(removal_receipt IS NOT NULL)),
  CHECK (removal_receipt IS NULL OR (
    jsonb_typeof(removal_receipt)='object'
    AND removal_receipt->>'intentId'=id::text
    AND removal_receipt->>'objectVersion'=object_version
    AND removal_receipt->>'contentSha256'=content_sha256
    AND removal_receipt->>'deleted'='true'
    AND removal_receipt->>'receiptId' IS NOT NULL
    AND removal_receipt->>'deletedAt' IS NOT NULL
  )),
  CHECK ((status='metadata_redacted')=(metadata_redacted_at IS NOT NULL))
);

CREATE INDEX document_blob_deletion_intents_queue_idx
  ON document_blob_deletion_intents(status,eligible_at,created_at,id)
  WHERE status IN ('pending','retry_wait');
CREATE INDEX document_blob_deletion_intents_agency_idx
  ON document_blob_deletion_intents(agency_id,status,created_at DESC,id);

CREATE TABLE document_blob_deletion_intent_events (
  event_id uuid NOT NULL,
  agency_id uuid NOT NULL,
  intent_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES auth_principals(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN (
    'created','leased','retry_scheduled','reconciliation_required','bytes_removed','metadata_redacted','cancelled'
  )),
  prior_status text CHECK (prior_status IS NULL OR prior_status IN (
    'pending','leased','retry_wait','reconcile_required','bytes_removed','metadata_redacted','cancelled'
  )),
  next_status text NOT NULL CHECK (next_status IN (
    'pending','leased','retry_wait','reconcile_required','bytes_removed','metadata_redacted','cancelled'
  )),
  intent_version integer NOT NULL CHECK (intent_version>0),
  lease_fence bigint NOT NULL CHECK (lease_fence>=0),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details)='object'),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,event_id),
  UNIQUE (agency_id,intent_id,intent_version),
  FOREIGN KEY (agency_id,intent_id) REFERENCES document_blob_deletion_intents(agency_id,id) ON DELETE RESTRICT,
  CHECK ((event_type='created' AND prior_status IS NULL AND next_status='pending' AND intent_version=1)
      OR (event_type='leased' AND prior_status IN ('pending','retry_wait','leased') AND next_status='leased')
      OR (event_type='retry_scheduled' AND prior_status IN ('leased','reconcile_required') AND next_status='retry_wait')
      OR (event_type='reconciliation_required' AND prior_status='leased' AND next_status='reconcile_required')
      OR (event_type='bytes_removed' AND prior_status IN ('leased','reconcile_required') AND next_status='bytes_removed')
      OR (event_type='metadata_redacted' AND prior_status='bytes_removed' AND next_status='metadata_redacted')
      OR (event_type='cancelled' AND prior_status IN ('pending','retry_wait') AND next_status='cancelled'))
);

ALTER TABLE document_blob_deletion_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_blob_deletion_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_blob_deletion_intents
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
ALTER TABLE document_blob_deletion_intent_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_blob_deletion_intent_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_blob_deletion_intent_events
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
REVOKE ALL ON document_blob_deletion_intents,document_blob_deletion_intent_events FROM PUBLIC,ocs_app;

CREATE FUNCTION guard_document_blob_deletion_intent_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id,NEW.agency_id,NEW.document_id,NEW.document_version,NEW.storage_key,NEW.object_version,
      NEW.content_sha256,NEW.byte_size,NEW.policy_draft_id,NEW.policy_version,NEW.policy_retention_days,
      NEW.policy_legal_basis,NEW.policy_approval_id,NEW.retention_started_at,NEW.eligible_at,NEW.preserve_lineage,
      NEW.created_by,NEW.created_at)
     IS DISTINCT FROM
     (OLD.id,OLD.agency_id,OLD.document_id,OLD.document_version,OLD.storage_key,OLD.object_version,
      OLD.content_sha256,OLD.byte_size,OLD.policy_draft_id,OLD.policy_version,OLD.policy_retention_days,
      OLD.policy_legal_basis,OLD.policy_approval_id,OLD.retention_started_at,OLD.eligible_at,OLD.preserve_lineage,
      OLD.created_by,OLD.created_at) THEN
    RAISE EXCEPTION 'document blob deletion intent snapshot is immutable' USING ERRCODE='55000';
  END IF;
  IF NEW.version<>OLD.version+1 THEN
    RAISE EXCEPTION 'document blob deletion intent version must increase by one' USING ERRCODE='55000';
  END IF;
  IF NOT (
    (OLD.status='pending' AND NEW.status IN ('leased','cancelled')) OR
    (OLD.status='retry_wait' AND NEW.status IN ('leased','cancelled')) OR
    (OLD.status='leased' AND NEW.status IN ('retry_wait','reconcile_required','bytes_removed','leased')) OR
    (OLD.status='reconcile_required' AND NEW.status IN ('retry_wait','bytes_removed')) OR
    (OLD.status='bytes_removed' AND NEW.status='metadata_redacted')
  ) THEN RAISE EXCEPTION 'document blob deletion intent transition is invalid' USING ERRCODE='55000'; END IF;
  IF NEW.status='leased' AND (NEW.lease_fence<=OLD.lease_fence OR NEW.attempts<>OLD.attempts+1) THEN
    RAISE EXCEPTION 'document blob deletion lease fence or attempt is invalid' USING ERRCODE='55000';
  END IF;
  IF NEW.status<>'leased' AND NEW.status<>'bytes_removed' AND NEW.status<>'metadata_redacted'
    AND NEW.removal_receipt IS NOT NULL THEN
    RAISE EXCEPTION 'document blob removal receipt is premature' USING ERRCODE='55000';
  END IF;
  NEW.updated_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER document_blob_deletion_intent_update_guard
  BEFORE UPDATE ON document_blob_deletion_intents
  FOR EACH ROW EXECUTE FUNCTION guard_document_blob_deletion_intent_update();

CREATE FUNCTION prevent_document_blob_deletion_intent_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'document blob deletion intents are retained as tombstones' USING ERRCODE='55000';
END $$;
CREATE TRIGGER document_blob_deletion_intents_no_delete
  BEFORE DELETE ON document_blob_deletion_intents
  FOR EACH ROW EXECUTE FUNCTION prevent_document_blob_deletion_intent_delete();

CREATE FUNCTION prevent_document_blob_deletion_event_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'document blob deletion intent events are immutable' USING ERRCODE='55000';
END $$;
CREATE TRIGGER document_blob_deletion_intent_events_immutable
  BEFORE UPDATE OR DELETE ON document_blob_deletion_intent_events
  FOR EACH ROW EXECUTE FUNCTION prevent_document_blob_deletion_event_mutation();

CREATE FUNCTION require_document_blob_deletion_intent_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE expected_event text;
BEGIN
  expected_event:=CASE NEW.status
    WHEN 'pending' THEN 'created'
    WHEN 'leased' THEN 'leased'
    WHEN 'retry_wait' THEN 'retry_scheduled'
    WHEN 'reconcile_required' THEN 'reconciliation_required'
    WHEN 'bytes_removed' THEN 'bytes_removed'
    WHEN 'metadata_redacted' THEN 'metadata_redacted'
    WHEN 'cancelled' THEN 'cancelled'
  END;
  IF NOT EXISTS(SELECT 1 FROM public.document_blob_deletion_intent_events event
    WHERE event.agency_id=NEW.agency_id AND event.intent_id=NEW.id
      AND event.intent_version=NEW.version AND event.next_status=NEW.status
      AND event.event_type=expected_event
      AND ((TG_OP='INSERT' AND event.prior_status IS NULL)
        OR (TG_OP='UPDATE' AND event.prior_status=OLD.status))) THEN
    RAISE EXCEPTION 'document blob deletion intent transition requires its matching immutable event' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER document_blob_deletion_intent_event_required
  AFTER INSERT OR UPDATE ON document_blob_deletion_intents
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION require_document_blob_deletion_intent_event();

COMMENT ON TABLE document_blob_deletion_intents IS
  'Tenant-scoped immutable deletion snapshots and tombstone states. No app role or worker can write this table until a reviewed lifecycle function and production gate exist.';
COMMENT ON TABLE document_blob_deletion_intent_events IS
  'Append-only tenant-scoped tombstone lifecycle events. Stores state transitions and minimized receipts; it is not a purge authorization.';

COMMIT;
