import {createDocumentFamilyInventorySnapshot as snapshot} from './document-family-retention-inventory.js';
// Reviewed schema observations through migration480; grants and original facts are preserved, never deletion authority.
export const reviewedDocumentFamilyDispositionCatalog=snapshot({
  "foreignKeys": [
    {
      "columns": [
        "agency_id",
        "reservation_id"
      ],
      "deferrable": false,
      "foreignKey": "agency_ai_usage_events_agency_id_reservation_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "a",
      "parent": "agency_ai_usage_reservations",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "agency_ai_usage_events",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "reservation_id"
      ],
      "deferrable": false,
      "foreignKey": "agency_ai_usage_reconciliation_re_agency_id_reservation_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "agency_ai_usage_reservations",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "agency_ai_usage_reconciliation_reviews",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "policy_extraction_job_id"
      ],
      "deferrable": false,
      "foreignKey": "agency_ai_usage_policy_job_fk",
      "initiallyDeferred": false,
      "onDelete": "a",
      "parent": "policy_extraction_jobs",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "agency_ai_usage_reservations",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "scheduled_action_id"
      ],
      "deferrable": false,
      "foreignKey": "agency_automation_scheduled_a_agency_id_scheduled_action_i_fkey",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "agency_automation_scheduled_actions",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "agency_automation_scheduled_action_events",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "approval_id"
      ],
      "deferrable": false,
      "foreignKey": "agency_automation_scheduled_actions_agency_id_approval_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "approval_requests",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "agency_automation_scheduled_actions",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "replaces_approval_id"
      ],
      "deferrable": false,
      "foreignKey": "approval_replacement_fk",
      "initiallyDeferred": false,
      "onDelete": "a",
      "parent": "approval_requests",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "approval_requests",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "claim_id",
        "applied_document_id"
      ],
      "deferrable": false,
      "foreignKey": "approval_requests_applied_document_scope_fk",
      "initiallyDeferred": false,
      "onDelete": "a",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "claim_id",
        "id"
      ],
      "table": "approval_requests",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id",
        "claim_id"
      ],
      "deferrable": false,
      "foreignKey": "claim_document_extraction_dra_agency_id_document_id_claim__fkey",
      "initiallyDeferred": false,
      "onDelete": "a",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id",
        "claim_id"
      ],
      "table": "claim_document_extraction_drafts",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "document_archive_observations_agency_id_document_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "c",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_archive_observations",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "intent_id"
      ],
      "deferrable": false,
      "foreignKey": "document_blob_deletion_intent_events_agency_id_intent_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_blob_deletion_intents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_blob_deletion_intent_events",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "document_blob_deletion_intents_agency_id_document_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_blob_deletion_intents",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "request_id"
      ],
      "deferrable": false,
      "foreignKey": "family_consent_decision_request_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_consent_requests",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_consent_decisions",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "family_consent_request_document_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_consent_requests",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "plan_id"
      ],
      "deferrable": false,
      "foreignKey": "family_consent_request_plan_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_disposition_plans",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_consent_requests",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "terminal_fact_id"
      ],
      "deferrable": false,
      "foreignKey": "family_consent_request_terminal_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_archive_observations",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_consent_requests",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "request_id"
      ],
      "deferrable": false,
      "foreignKey": "family_consent_revocation_request_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_consent_requests",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_consent_revocations",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "family_disposition_document_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_disposition_plans",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "evidence_id"
      ],
      "deferrable": false,
      "foreignKey": "family_disposition_evidence_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_proposal_evidence",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_disposition_plans",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "review_id"
      ],
      "deferrable": false,
      "foreignKey": "family_disposition_review_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_review_requests",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_disposition_plans",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "reservation_id"
      ],
      "deferrable": false,
      "foreignKey": "family_reservation_event_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_effect_reservations",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_effect_reservation_events",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "consent_decision_id"
      ],
      "deferrable": false,
      "foreignKey": "family_reservation_decision_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_consent_decisions",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_effect_reservations",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "family_reservation_document_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_effect_reservations",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "plan_id"
      ],
      "deferrable": false,
      "foreignKey": "family_reservation_plan_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_disposition_plans",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_effect_reservations",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "consent_request_id"
      ],
      "deferrable": false,
      "foreignKey": "family_reservation_request_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_consent_requests",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_effect_reservations",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "intent_id"
      ],
      "deferrable": false,
      "foreignKey": "family_object_event_intent_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_object_removal_intents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_object_removal_events",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "consume_event_id"
      ],
      "deferrable": false,
      "foreignKey": "family_object_intent_consumption_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_effect_reservation_events",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_object_removal_intents",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "reservation_id"
      ],
      "deferrable": false,
      "foreignKey": "family_object_intent_reservation_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_effect_reservations",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_object_removal_intents",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "document_family_proposal_evidence_agency_id_document_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_proposal_evidence",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "consume_event_id"
      ],
      "deferrable": false,
      "foreignKey": "family_receipt_completion_consumption_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_effect_reservation_events",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_receipt_completions",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "reservation_id"
      ],
      "deferrable": false,
      "foreignKey": "family_receipt_completion_reservation_fk",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_effect_reservations",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_receipt_completions",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "request_id"
      ],
      "deferrable": false,
      "foreignKey": "document_family_review_decisions_agency_id_request_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_review_requests",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_review_decisions",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "document_family_review_requests_agency_id_document_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_review_requests",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "evidence_id"
      ],
      "deferrable": false,
      "foreignKey": "document_family_review_requests_agency_id_evidence_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "document_family_proposal_evidence",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_family_review_requests",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "document_template_artifact_sources_agency_id_document_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "a",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_template_artifact_sources",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "artifact_id"
      ],
      "deferrable": false,
      "foreignKey": "document_version_scan_results_agency_id_artifact_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "c",
      "parent": "document_versions",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_version_scan_results",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "document_version_scan_results_agency_id_document_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "c",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_version_scan_results",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "document_versions_agency_id_document_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "c",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "document_versions",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "claim_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "mitigation_document_publication_document_fk",
      "initiallyDeferred": false,
      "onDelete": "a",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "claim_id",
        "id"
      ],
      "table": "mitigation_document_publications",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id",
        "client_id"
      ],
      "deferrable": false,
      "foreignKey": "policy_extraction_drafts_agency_id_document_id_client_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "a",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id",
        "client_id"
      ],
      "table": "policy_extraction_drafts",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id",
        "client_id"
      ],
      "deferrable": false,
      "foreignKey": "policy_extraction_jobs_agency_id_document_id_client_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "a",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id",
        "client_id"
      ],
      "table": "policy_extraction_jobs",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "draft_id"
      ],
      "deferrable": false,
      "foreignKey": "policy_extraction_jobs_agency_id_draft_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "a",
      "parent": "policy_extraction_drafts",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "policy_extraction_jobs",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "approval_id"
      ],
      "deferrable": false,
      "foreignKey": "signature_packets_agency_id_approval_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "approval_requests",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "signature_packets",
      "validated": true
    },
    {
      "columns": [
        "agency_id",
        "document_id"
      ],
      "deferrable": false,
      "foreignKey": "signature_packets_agency_id_document_id_fkey",
      "initiallyDeferred": false,
      "onDelete": "r",
      "parent": "documents",
      "parentColumns": [
        "agency_id",
        "id"
      ],
      "table": "signature_packets",
      "validated": true
    }
  ],
  "kind": "ocs-document-family-disposition-catalog-v1",
  "logicalColumns": [
    {
      "column": "artifact_id",
      "table": "claim_document_content_upload_intents",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "claim_document_content_upload_intents",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "claim_document_metadata_creation_receipts",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "claim_template_artifact_receipts",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "document_family_consent_cancellations",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "document_family_review_cancellations",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "document_version_creation_cancellations",
      "type": "uuid"
    },
    {
      "column": "artifact_id",
      "table": "document_version_receive_receipts",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "document_version_receive_receipts",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "mitigation_document_write_intents",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "policy_extraction_creation_cancellations",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "policy_extraction_creation_receipts",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "policy_extraction_write_intents",
      "type": "uuid"
    },
    {
      "column": "document_id",
      "table": "policy_source_upload_receipts",
      "type": "uuid"
    }
  ]
}).inventory;
