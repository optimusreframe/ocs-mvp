const tableClasses = Object.freeze({
  staff_shared_views: 'staff_shared_view',
  staff_shared_view_grants: 'staff_shared_view',
  staff_shared_view_creation_cancellations: 'staff_shared_view',
  staff_shared_view_grant_creation_intents: 'staff_shared_view',
  staff_client_views: 'staff_client_view',
  staff_client_view_creation_cancellations: 'staff_client_view',
  staff_claim_views: 'staff_claim_view',
  staff_claim_view_creation_cancellations: 'staff_claim_view',
  adjuster_licenses: 'adjuster_license_record',
  agencies: 'agency_record',
  agency_logo_publications: 'agency_configuration', // Private current pointer; retirement never erases asset or spent command identity.
  agency_logo_commands: ['agency_configuration','configuration_history'], // Immutable actor-owned receipts/fences also form applied publication history; no independent purge/TTL.
  agency_logo_scan_jobs: 'agency_configuration', // Private leased scan queue; no publication or approved purge lifecycle.
  agency_logo_scan_attestations: 'agency_configuration', // Immutable exact-byte scanner evidence, not publication authority.
  agency_logo_assets: 'agency_configuration', // Immutable private quarantined PNG; no publication, generic orphan cleanup or approved purge clock.
  agency_logo_creation_fences: 'agency_configuration', // Actor-owned spent nonce; no independent TTL/purge.
  agency_profile_write_intents: 'agency_configuration', // Payload-free spent profile update facts/fences; no independent purge/TTL.
  agency_access_policies: 'agency_configuration',
  agency_access_policy_history: 'configuration_history',
  agency_adjuster_license_history: 'configuration_history',
  agency_ai_policies: 'agency_configuration',
  agency_ai_policy_history: 'configuration_history',
  agency_ai_usage_reservations: 'ai_usage_ledger',
  agency_ai_usage_events: 'ai_usage_ledger',
  agency_ai_usage_reconciliation_reviews: 'ai_usage_ledger',
  agency_automation_preview_runs: 'automation_preview_run',
  agency_automation_rules: 'agency_configuration',
  agency_automation_rule_versions: 'agency_configuration',
  agency_automation_scheduled_actions: 'agency_configuration',
  agency_automation_scheduled_action_events: 'audit_event',
  agency_automation_scheduled_worker_identities: 'worker_identity',
  agency_custom_fields: 'agency_configuration',
  agency_document_template_drafts: 'agency_configuration',
  template_source_profile_jobs: ['agency_configuration','document_metadata'],
  template_source_profile_inventories: ['agency_configuration','document_metadata'],
  template_source_bindings: ['agency_configuration','document_metadata'],
  template_source_creation_fences: ['agency_configuration','document_metadata'],
  template_source_binding_intents: ['agency_configuration','document_metadata'],
  template_source_scan_jobs: ['agency_configuration','document_metadata'],
  template_source_scan_attestations: ['agency_configuration','document_metadata'],
  document_template_source_assets: ['agency_configuration','document_metadata','document_blob'],
  agency_email_attachment_policies: 'agency_configuration',
  agency_email_attachment_policy_history: 'configuration_history',
  agency_email_attachment_quarantines: 'email_attachment_quarantine',
  agency_integration_connections: 'agency_configuration',
  agency_invitation_drafts: 'agency_configuration',
  invitation_draft_write_intents: 'agency_configuration',
  agency_integration_inbox_drafts: 'integration_inbox_draft',
  agency_integration_inbox_events: 'integration_inbox_event',
  agency_email_attachment_quarantine_events: 'audit_event',
  agency_membership_history: 'configuration_history',
  agency_portal_visibility_policies: 'agency_configuration',
  agency_portal_welcome_template_history: 'configuration_history',
  agency_portal_welcome_templates: 'agency_configuration',
  agency_retention_holds: 'retention_policy_draft',
  agency_retention_hold_events: 'configuration_history',
  agency_retention_policy_drafts: 'retention_policy_draft',
  agency_retention_policy_approvals: 'retention_policy_draft',
  document_blob_deletion_intents: 'document_blob',
  document_blob_deletion_intent_events: 'document_blob',
  document_blob_retention_worker_identities: 'worker_identity',
  agency_role_capabilities: 'agency_configuration',
  agency_role_capability_history: 'configuration_history',
  agency_support_access_policies: 'agency_configuration',
  agency_support_access_policy_history: 'configuration_history',
  agency_support_tickets: 'support_ticket',
  agency_support_ticket_comments: 'support_ticket', // Immutable internal transcript; no automatic retention execution.
  support_comment_write_intents: 'support_ticket', // Spent nonces, no comment content.
  carriers: 'agency_configuration',
  carrier_versions: 'configuration_history',
  carrier_write_intents: 'agency_configuration',
  mitigation_partner_write_intents: 'agency_configuration', // Actor-owned spent nonces; no independent TTL/purge.
  agency_workflow_drafts: 'agency_configuration',
  workflow_draft_write_intents: 'agency_configuration',
  document_template_draft_write_intents: 'agency_configuration',
  custom_field_definition_write_intents: 'agency_configuration',
  custom_field_backfill_write_intents: 'agency_configuration',
  automation_rule_write_intents: 'agency_configuration',
  workflow_activation_write_intents: 'agency_configuration',
  approval_requests: 'approval_record',
  signature_packets: 'approval_record',
  audit_events: 'audit_event',
  auth_identity_bindings: 'auth_identity_binding',
  auth_login_transactions: 'oidc_login_transaction',
  auth_principals: 'auth_principal',
  auth_sessions: 'auth_session',
  calendar_events: 'calendar_event',
  calendar_event_creation_receipts: 'calendar_event',
  calendar_event_write_intents: 'calendar_event',
  calendar_event_creation_cancellations: 'calendar_event',
  claim_document_extraction_drafts: 'claim_document_extraction_draft',
  claim_export_jobs: 'claim_export_job',
  claim_export_worker_identities: 'worker_identity',
  claim_exports: 'claim_export',
  support_update_write_intents: 'support_ticket', // Durable spent update nonce; no command payload.
  support_ticket_creation_cancellations: 'support_ticket', // Durable spent nonce; no payload or destructive retention.
  claim_document_metadata_creation_cancellations: 'document_metadata', // Future-only spent nonce fence; no payload or approved purge.
  claim_document_metadata_creation_receipts: 'document_metadata', // Spent nonce identity; no payload/TTL deletion or target FK.
  support_ticket_creation_receipts: 'support_ticket', // Spent creation identity survives response/target erasure.
  claim_export_creation_receipts: 'claim_record', // Spent Claim creation identity; not an artifact/job TTL snapshot.
  claim_mitigation_partners: 'mitigation_share_record',
  mitigation_document_publications: 'mitigation_share_record', // Explicit version-bound Partner document grants.
  mitigation_document_write_intents: 'mitigation_share_record', // Original actor/member facts; no independent TTL/purge.
  mitigation_share_write_intents: 'mitigation_share_record', // Original spent nonces/fences inherit parent class; no independent purge clock.
  claim_notes: 'claim_note',
  claim_note_write_intents: 'claim_note',
  claim_policyholders: 'claim_relationship_record',
  claim_relationship_history: 'relationship_history',
  claim_workflows: 'claim_workflow',
  claims: 'claim_record',
  claim_creation_receipts: 'claim_record',
  claim_command_write_intents: 'claim_record',
  claim_update_write_intents: 'claim_record',
  claim_creation_cancellations: 'claim_record',
  clients: 'client_record',
  client_creation_receipts: 'client_record',
  client_creation_cancellations: 'client_record',
  client_update_intents: 'client_record',
  client_contact_verification_challenges: 'client_contact_verification_challenge',
  contact_challenge_key_registry: 'cryptographic_key_registry',
  contact_challenge_key_registry_events: 'cryptographic_key_registry',
  contact_challenge_key_registration_requests: 'cryptographic_key_registry',
  contact_challenge_key_registration_idempotency: 'cryptographic_key_registry',
  contact_challenge_key_registration_events: 'cryptographic_key_registry',
  custom_field_backfills: 'custom_field_backfill',
  document_template_artifact_sources: 'document_template_provenance',
  document_scan_worker_identities: 'worker_identity',
  documents: ['document_metadata', 'document_blob'],
  document_family_worker_checkpoints: ['configuration_history'], // Append-only operational scan journal; no independent purge or effect authority.
  document_family_receipt_completions: ['document_metadata', 'document_blob'], // Historical known-object receipt coverage retains metadata/lineage; never independent purge.
  document_family_object_removal_intents: ['document_metadata', 'document_blob'], // Stable object identity inherits parent lineage, no independent purge.
  document_family_object_removal_events: ['document_metadata', 'document_blob'], // Append-only reported outcomes are not physical deletion authority.
  document_family_effect_reservations: ['document_metadata', 'document_blob'], // Technical reservation lineage, never independent TTL or physical authority.
  document_family_effect_reservation_events: ['document_metadata', 'document_blob'], // Append-only leases/consumption/cancellation inherit parent lifecycle.
  document_family_consent_cancellations: ['document_metadata', 'document_blob'], // Spent command lineage, no independent TTL or purge.

  document_family_consent_requests: ['document_metadata', 'document_blob'], // Durable consent lineage; no independent TTL or purge.
  document_family_consent_decisions: ['document_metadata', 'document_blob'], // Durable consent lineage; no independent TTL or purge.
  document_family_consent_revocations: ['document_metadata', 'document_blob'], // Durable consent lineage; no independent TTL or purge.

  document_family_disposition_plans: ['document_metadata', 'document_blob'], // Immutable candidate inherits parent lifecycle; no independent TTL or effect authority.
  document_family_review_cancellations: ['document_metadata', 'document_blob'], // Opaque spent human command identity, no independent TTL, erasure or effect authority.
  document_family_review_requests: ['document_metadata', 'document_blob'], // Immutable human request bound to proposal lineage; no erasure authority/TTL.
  document_family_review_decisions: ['document_metadata', 'document_blob'], // Independent observation review, not policy/clock approval or an effect receipt.
  document_family_proposal_evidence: ['document_metadata', 'document_blob'], // Immutable private review observations; RESTRICT parent disposal until reviewed family policy, no standalone TTL/authority.
  document_archive_observations: ['document_metadata', 'document_blob'], // Immutable observed lifecycle facts inherit the parent; never an approved retention clock or independent purge.
  document_version_creation_cancellations: 'document_metadata', // Actor-scoped future fence; no payload, target FK or independent purge.
  claim_document_content_upload_intents: 'document_metadata', // Spent first-upload keys survive the target and confer no rights over its content.
  document_version_receive_receipts: 'document_metadata', // Actor-scoped spent identity; survives target erasure, no independent purge approval.
  document_version_scan_results: 'document_metadata', // Immutable verification evidence coupled to the parent artifact lifecycle.
  document_versions: ['document_metadata', 'document_blob'], // Private immutable artifact observations; inherits parent lifecycle, no independent purge approval.
  policy_source_upload_receipts: 'document_metadata',
  claim_template_artifact_receipts: 'document_metadata',
  claim_template_artifact_cancellations: 'document_metadata',
  policy_extraction_write_intents: 'document_metadata',
  policy_extraction_creation_receipts: 'document_metadata',
  policy_extraction_creation_cancellations: 'document_metadata',
  policy_source_upload_cancellations: 'document_metadata',
  email_claim_matches: 'communication_match',
  finance_reconciliation_annotations: 'finance_annotation',
  finance_annotation_write_intents: 'finance_annotation', // Immutable spent original commands/future fences; no independent purge clock.
  finance_source_rows: 'finance_source_mirror',
  idempotency_records: 'idempotency_snapshot',
  import_batches: 'import_staging',
  import_batch_creation_intents: 'import_staging', // Immutable original creates/future fences, no CSV or independent TTL/purge.
  import_source_records: 'import_source_map',
  import_sync_checkpoints: 'agency_configuration',
  import_sync_page_reviews: 'import_source_map',
  memberships: 'agency_membership',
  membership_update_intents: 'agency_membership',
  membership_label_restore_intents: 'agency_membership',
  adjuster_license_write_intents: 'adjuster_license_record',
  mitigation_partner_identities: 'mitigation_identity_binding',
  mitigation_sessions: 'mitigation_identity_binding', // Opaque external session bindings; no independent physical purge policy.
  mitigation_partners: 'mitigation_partner_record',
  mitigation_requests: 'mitigation_request',
  mitigation_request_creation_intents: 'mitigation_request', // External identity-owned spent creation nonces/fences; no independent purge clock.
  mitigation_request_write_intents: 'mitigation_request', // Spent original nonces/fences; no independent purge clock or request content.
  ocs_rate_limit_windows: 'rate_limit_window',
  ocs_rate_limit_retired_keys: 'cryptographic_key_registry',
  ocs_runtime_identity: 'worker_identity',
  phone_claim_matches: 'communication_match',
  platform_operator_events: 'platform_operator_event',
  platform_operators: 'platform_operator',
  policies: 'policy_record',
  policy_write_intents: 'policy_record',
  policyholder_write_intents: 'policyholder_record',
  policy_extraction_drafts: 'policy_extraction_draft',
  policy_extraction_jobs: 'policy_extraction_job',
  policy_extraction_worker_identities: 'worker_identity',
  provider_import_sync_checkpoints: 'agency_configuration',
  provider_import_sync_restart_requests: 'agency_configuration',
  provider_import_source_status: 'agency_configuration',
  provider_import_field_mappings: 'agency_configuration',
  provider_import_review_proposals: 'import_staging',
  provider_import_review_conversions: 'import_staging',
  provider_import_row_resolutions: 'import_staging',
  provider_import_review_exceptions: 'import_staging',
  provider_import_exception_corrections: 'import_staging',
  portal_delivery_worker_identities: 'worker_identity',
  portal_delivery_encryption_key_versions: 'cryptographic_key_registry',
  portal_delivery_encryption_key_events: 'cryptographic_key_registry',
  portal_delivery_key_change_requests: 'cryptographic_key_registry',
  portal_delivery_key_change_events: 'cryptographic_key_registry',
  portal_delivery_key_registration_requests: 'cryptographic_key_registry',
  portal_delivery_key_registration_events: 'cryptographic_key_registry',
  policyholder_portal_identities: 'portal_identity_binding',
  policyholder_portal_sessions: 'portal_session',
  policyholder_portal_stepup_challenges: 'stepup_challenge',
  policyholders: 'policyholder_record',
  portal_delivery_outbox: 'portal_delivery_outbox',
  portal_delivery_outbox_events: 'portal_delivery_outbox',
  portal_delivery_review_events: 'portal_delivery_outbox',
  portal_provider_credential_requests: 'agency_configuration',
  portal_provider_credentials: 'agency_configuration',
  portal_provider_credential_events: 'audit_event',
  portal_provider_credential_verification_events: 'audit_event',
  portal_gmail_refresh_token_rotation_events: 'audit_event',
  portal_gmail_refresh_token_retirements: 'audit_event',
  portal_provider_credential_verification_jobs: 'portal_provider_credential_verification_job',
  portal_provider_credential_verification_job_events: 'portal_provider_credential_verification_job',
  portal_requests: 'portal_request',
  portal_request_write_intents: 'portal_request',
  properties: 'property_record',
  property_write_intents: 'property_record',
  property_mortgages: 'mortgage_record',
  mortgage_write_intents: 'mortgage_record',
  support_access_grant_events: 'support_access_grant_event',
  support_access_grant_idempotency: 'support_access_grant_idempotency',
  support_access_grants: 'support_access_grant',
  task_checklist_items: 'task_checklist_record',
  task_checklist_creation_receipts: 'task_checklist_record',
  task_checklist_creation_cancellations: 'task_checklist_record',
  tasks: 'task_record',
  task_creation_receipts: 'task_record',
  task_write_intents: 'task_record',
  task_creation_cancellations: 'task_record',
});

const agencyRootTables = new Set(['agencies']);
const platformTables = new Set([
  'auth_identity_bindings', 'auth_login_transactions', 'auth_principals', 'auth_sessions',
  'ocs_rate_limit_windows', 'ocs_rate_limit_retired_keys', 'platform_operator_events', 'platform_operators',
  'contact_challenge_key_registry',
  'contact_challenge_key_registry_events',
  'contact_challenge_key_registration_requests',
  'contact_challenge_key_registration_idempotency',
  'contact_challenge_key_registration_events',
  'support_access_grant_idempotency',
]);

export const PERSISTENCE_TABLE_CLASSIFICATION = Object.freeze(Object.fromEntries(
  Object.entries(tableClasses).map(([table, value]) => [table, Object.freeze({
    dataClasses: Object.freeze(Array.isArray(value) ? [...value] : [value]),
    scope: platformTables.has(table) ? 'platform' : agencyRootTables.has(table) ? 'agency_root' : 'agency',
  })]),
));

export const PERSISTENCE_CLASSIFICATION_CAVEATS = Object.freeze({
  client_record: 'Minimal Client update receipts/fences retain only opaque actor, agency, Client, expected version and hashes, surviving response snapshot expiry and Client erasure. No app update/delete grant or approved generic purge lifecycle is provided.',
  agency_configuration: 'Private template source assets are immutable quarantined intake, not an approved purge target. Their actor-scoped spent nonce and byte/version provenance must survive response ambiguity. Source blobs use a separate template-sources namespace excluded from generic orphan reconciliation; no deletion or retention duration is approved.',
  document_metadata: 'Claim document metadata creation, Policy source upload, manual Claim template artifact creation and manual Draft creation/command receipts and cancellation fences retain only opaque agency/actor/Client/Claim/Template/Document IDs, expected versions and hashes. They survive response snapshot expiry and Document erasure, have no app update/delete grant and no approved purge lifecycle. Document metadata preview targets archived documents only; it never purges these spent nonces.',
  staff_shared_view: 'Explicitly published configuration can contain sensitive names, searches and filter IDs. Content changes and erasure obey class-wide holds; recipient revocation preserves metadata and remains possible under hold. Forced RLS requires current owner and recipient capability, and stores no result rows. Payload-free creation cancellation fences retain spent nonces and have no app update/delete permission. Private preferences remain private. No generic purge or legal retention duration is approved.',
  staff_client_view: 'Personal Client view names and search configuration may contain sensitive data. Deletion clears name/configuration under class-wide hold, retaining owner/version and hashed spent nonce. Cancellation fences store only opaque nonce/owner identity and have no app update/delete grant; the same SQL nonce lock makes creation and cancellation mutually exclusive. Contact column tokens grant no contact access. No generic purge or legal retention period is approved.',
  staff_claim_view: 'Personal Claim view names and query configuration may contain sensitive data. User deletion clears both under a class-wide hold guard, retaining only identity/version and hashed spent creation nonce. Creation cancellation fences retain only spent nonce/owner identity and survive snapshot expiry; no app update/delete grant. No generic purge or legal retention period is approved.',
  calendar_event: 'Calendar events and minimal creation receipts/fences have no approved generic purge lifecycle. Spent nonces survive response snapshot expiry and event erasure; no retention period is assumed.',
  task_record: 'Tasks and minimal creation or noncreation command receipts/fences (including Checklist command references) have no approved generic purge lifecycle. Spent nonces must survive response snapshot expiry and Task erasure; no retention period is assumed.',
  agency_configuration: 'Mutable agency settings and private quarantined logo intake/fences share a governance class; no logo publication, generic orphan removal, spent nonce purge or retention clock is approved. Preview is disabled until a reviewed terminal lifecycle is defined.',
  agency_membership: 'Membership records can affect access and must not be purged by a tenant policy without a reviewed lifecycle.',
  adjuster_license_record: 'License status and evidence can have statutory or contractual retention requirements; no period is assumed.',
  claim_relationship_record: 'Join rows can affect claim ownership and provenance; changes need relation-aware review.',
  claim_workflow: 'Workflow definitions are versioned business configuration; no terminal deletion state is assumed.',
  communication_match: 'Email and phone match associations may contain customer-linked activity and have no safe terminal state yet.',
  integration_inbox_event: 'Provider event metadata is append-only source lineage; retention requires manual review and has no generic purge path.',
  integration_inbox_draft: 'Classification drafts remain linked to inbox events; their lifecycle and retention period are not approved for generic purge.',
  finance_source_mirror: 'Read-only imported finance source rows are immutable mirrors, not purge targets.',
  mitigation_partner_record: 'Partner directory records have no approved terminal retention state.',
  portal_delivery_outbox: 'Delivery receipts and encrypted payloads require an approved retention lifecycle; no purge period is assumed.',
  client_contact_verification_challenge: 'One-time code digests and contact fingerprints are scrubbed on every terminal transition; minimal idempotency/status metadata remains until a reviewed purge lifecycle is approved.',
  cryptographic_key_registry: 'Tenant and platform key registries, commitments, requests, and audit events prevent key ID reuse and preserve operator provenance; records are permanent tombstones and never tenant-retention targets.',
  retention_policy_draft: 'Governance drafts define future retention and must not self-expire without an explicit decision.',
});
