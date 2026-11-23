BEGIN;

-- Durable notification intent only. Destinations and rendered messages are
-- application-encrypted; this table never stores provider credentials.
CREATE TABLE portal_delivery_outbox (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  policyholder_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('portal_step_up','customer_welcome')),
  channel text NOT NULL CHECK (channel IN ('email','sms')),
  delivery_mode text NOT NULL CHECK (delivery_mode IN ('provider','local_capture')),
  status text NOT NULL CHECK (status IN ('queued','processing','delivered','simulated','retry','failed','cancelled')),
  destination_fingerprint bytea,
  fingerprint_key_id text CHECK (fingerprint_key_id IS NULL OR fingerprint_key_id ~ '^[A-Za-z0-9._-]{1,32}$'),
  encryption_key_id text CHECK (encryption_key_id IS NULL OR encryption_key_id ~ '^[A-Za-z0-9._-]{1,32}$'),
  encryption_nonce bytea,
  encryption_tag bytea,
  encrypted_payload bytea,
  idempotency_digest bytea NOT NULL CHECK (octet_length(idempotency_digest)=32),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_actor_id uuid,
  lease_token uuid,
  lease_expires_at timestamptz,
  failure_code text CHECK (failure_code IN ('provider_unavailable','provider_rejected','attempts_exhausted','cancelled')),
  provider_receipt text CHECK (provider_receipt IS NULL OR (length(provider_receipt) BETWEEN 1 AND 200 AND provider_receipt !~ '[[:cntrl:]]')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,idempotency_digest),
  FOREIGN KEY (agency_id,policyholder_id) REFERENCES policyholders(agency_id,id),
  CHECK (
    (delivery_mode='provider'
      AND status<>'simulated'
      AND destination_fingerprint IS NOT NULL AND octet_length(destination_fingerprint)=32
      AND fingerprint_key_id IS NOT NULL AND encryption_key_id IS NOT NULL
      AND encryption_nonce IS NOT NULL AND octet_length(encryption_nonce)=12
      AND encryption_tag IS NOT NULL AND octet_length(encryption_tag)=16
      AND encrypted_payload IS NOT NULL AND octet_length(encrypted_payload) BETWEEN 1 AND 8192)
    OR
    (delivery_mode='local_capture' AND status='simulated'
      AND destination_fingerprint IS NULL AND fingerprint_key_id IS NULL AND encryption_key_id IS NULL
      AND encryption_nonce IS NULL AND encryption_tag IS NULL AND encrypted_payload IS NULL
      AND attempts=0 AND lease_actor_id IS NULL AND lease_token IS NULL AND lease_expires_at IS NULL
      AND failure_code IS NULL AND provider_receipt IS NULL)
  ),
  CHECK ((status='processing')=(lease_actor_id IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK (status='processing' OR (lease_actor_id IS NULL AND lease_token IS NULL AND lease_expires_at IS NULL)),
  CHECK ((status='delivered')=(provider_receipt IS NOT NULL)),
  CHECK ((status IN ('queued','retry') AND (failure_code IS NULL OR failure_code='provider_unavailable'))
    OR (status='processing' AND failure_code IS NULL)
    OR (status='delivered' AND failure_code IS NULL)
    OR (status='failed' AND failure_code IN ('provider_rejected','attempts_exhausted'))
    OR (status='cancelled' AND failure_code='cancelled')
    OR (status='simulated' AND failure_code IS NULL))
);

CREATE INDEX portal_delivery_outbox_queue_idx
  ON portal_delivery_outbox(agency_id,status,available_at,created_at,id)
  WHERE status IN ('queued','processing','retry');
CREATE INDEX portal_delivery_outbox_policyholder_idx
  ON portal_delivery_outbox(agency_id,policyholder_id,created_at DESC,id DESC);

ALTER TABLE portal_delivery_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_delivery_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_delivery_outbox
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
REVOKE ALL ON portal_delivery_outbox FROM PUBLIC,ocs_app;

-- Extend the inventory taxonomy without enabling generic purge of outbox data.
ALTER TABLE agency_retention_policy_drafts
  DROP CONSTRAINT agency_retention_policy_drafts_data_class_check;
ALTER TABLE agency_retention_policy_drafts
  ADD CONSTRAINT agency_retention_policy_drafts_data_class_check
  CHECK (data_class IN (
    'idempotency_snapshot','claim_export','claim_export_job','policy_extraction_job','policy_extraction_draft',
    'claim_document_extraction_draft','document_metadata','document_blob','document_template_provenance',
    'import_staging','import_source_map','approval_record','portal_request','claim_note','finance_annotation',
    'automation_preview_run','custom_field_backfill','calendar_event','support_ticket','mitigation_request',
    'client_record','policyholder_record','property_record','policy_record','claim_record','task_record',
    'task_checklist_record','mortgage_record','portal_identity_binding','mitigation_identity_binding',
    'mitigation_share_record','auth_principal','auth_identity_binding','agency_record','auth_session',
    'worker_identity','platform_operator','platform_operator_event','support_access_grant',
    'support_access_grant_event','support_access_grant_idempotency','audit_event','staff_session',
    'portal_session','stepup_challenge','portal_delivery_outbox','oidc_login_transaction','rate_limit_window',
    'relationship_history','configuration_history','adjuster_license_record','agency_configuration',
    'agency_membership','claim_relationship_record','claim_workflow','communication_match',
    'finance_source_mirror','mitigation_partner_record','retention_policy_draft'
  ));

COMMENT ON TABLE portal_delivery_outbox IS
  'Tenant-scoped delivery intents. Provider destinations and message bodies are AES-GCM encrypted; local capture has no destination or payload and is permanently simulated. Provider access is granted only through a later worker transition contract.';
COMMENT ON COLUMN portal_delivery_outbox.destination_fingerprint IS
  'Keyed HMAC-SHA-256 of the canonical address; plain address and unkeyed hashes are forbidden.';
COMMENT ON COLUMN portal_delivery_outbox.idempotency_digest IS
  'SHA-256 digest of an opaque idempotency key; raw request keys are never retained.';

COMMIT;
