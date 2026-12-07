export const PROHIBITED_AUDIT_CHANGE_KEYS = Object.freeze([
  'accountnumber', 'address', 'addressline1', 'acceptedvalues', 'bankaccountnumber', 'body',
  'candidates', 'cardnumber', 'claimantname', 'claimnumber', 'content', 'creditcardnumber',
  'dateofbirth', 'decisionnote', 'description', 'dob', 'email', 'filename', 'lendername',
  'loanaccountnumber', 'message', 'mortgageaccountnumber', 'name', 'note', 'password', 'phone',
  'policyholdername', 'policynumber', 'prompt', 'rawtext', 'response', 'routingnumber',
  'reviewnote', 'sourcemessageid', 'sourcerecordid', 'sourcerowid', 'sourceactivityid',
  'sourcecontentsha256', 'ssn', 'socialsecuritynumber', 'subject', 'summary', 'text',
  'title', 'taxid', 'token', 'value',
]);
export const PROHIBITED_AUDIT_CHANGE_KEY_FRAGMENTS = Object.freeze([
  'accountnumber', 'address', 'birthdate', 'cardnumber', 'claimnumber', 'creditcard',
  'dateofbirth', 'email', 'loanaccount', 'mortgageaccount', 'name', 'phone',
  'policynumber', 'routingnumber', 'socialsecurity', 'ssn', 'taxid',
]);
export const AUDIT_CHANGE_MAX_DEPTH = 8;
export const AUDIT_CHANGE_MAX_COLLECTION_ITEMS = 100;
export const AUDIT_CHANGE_MAX_STRING_LENGTH = 500;
const forbiddenAuditKeys = new Set(PROHIBITED_AUDIT_CHANGE_KEYS);
const agencyCompanyProfileFields = new Set(['displayName', 'legalName', 'contactEmail', 'contactPhone', 'city', 'website', 'licensedStates', 'brandColor']);
const agencyPortalVisibilityFields = new Set(['progress', 'documents', 'requests', 'appointments', 'support']);
const approvalEditFields = new Set(['title', 'summary', 'preview', 'claimId']);
const auditSourceValues = new Map([
  ['agency.provider_import_mappings.updated', new Set(['ClaimWizard', 'Airtable', 'Google Sheets'])],
  ['agency.created', new Set(['verified_staff_onboarding'])],
  ['approval.draft.created', new Set(['claim_created'])],
  ['approval.claim_link_removed', new Set(['import_reversal'])],
  ['client.updated', new Set(['approved_policy_extraction'])],
  ['client.imported', new Set(['ClaimWizard', 'Airtable', 'Google Sheets'])],
  ['claim.created', new Set(['approved_policy_extraction'])],
  ['claim.updated', new Set(['approved_policy_extraction', 'approved_claim_document_extraction'])],
  ['claim.imported', new Set(['ClaimWizard', 'Airtable', 'Google Sheets'])],
  ['policy.created', new Set(['approved_policy_extraction'])],
  ['policy.updated', new Set(['approved_policy_extraction'])],
  ['property.created', new Set(['approved_policy_extraction'])],
  ['property.updated', new Set(['approved_policy_extraction'])],
  ['property_mortgage.created', new Set(['approved_policy_extraction'])],
  ['property_mortgage.updated', new Set(['approved_policy_extraction'])],
  ['import_batch.created', new Set(['ClaimWizard', 'Airtable', 'Google Sheets'])],
  ['import_batch.applied', new Set(['ClaimWizard', 'Airtable', 'Google Sheets'])],
  ['import_batch.rejected', new Set(['ClaimWizard', 'Airtable', 'Google Sheets'])],
  ['import_batch.reversed', new Set(['ClaimWizard', 'Airtable', 'Google Sheets'])],
  ['import_checkpoint.created', new Set(['ClaimWizard', 'Airtable', 'Google Sheets'])],
  ['import_checkpoint.updated', new Set(['ClaimWizard', 'Airtable', 'Google Sheets'])],
  ['import_sync_page_review.created', new Set(['ClaimWizard', 'Airtable', 'Google Sheets'])],
  ['import_sync_page_review.updated', new Set(['ClaimWizard', 'Airtable', 'Google Sheets'])],
  ['email_match.associated', new Set(['approved_classification'])],
  ['integration_inbox.associated', new Set(['human_review'])],
  ['integration_inbox.drafted', new Set(['human_review'])],
  ['integration_inbox.ignored', new Set(['human_review'])],
  ['integration_inbox.draft.submitted', new Set(['human_review'])],
  ['integration_inbox.draft.applied', new Set(['human_review'])],
  ['integration_inbox.draft.rejected', new Set(['human_review'])],
  ['document.claim_linked', new Set(['approved_policy_extraction'])],
  ['document.policy_linked', new Set(['approved_policy_extraction'])],
  ['document.property_linked', new Set(['approved_policy_extraction'])],
]);
const auditSourceMethods = new Set(['manual_entry', 'automated', 'demo_simulation']);
const AUDIT_EVENT_ALLOWED_SHAPES = new Map([
  ['mitigation_document.publication_set', [['claimId', 'documentVersion', 'documentVisibilityRevision', 'partnerId', 'publicationVersion', 'status']]],
  ['mitigation_document.revoked', [['claimId', 'documentVersion', 'documentVisibilityRevision', 'partnerId', 'publicationVersion', 'status']]],
  ['mitigation_document.downloaded', [['byteSize', 'claimId', 'documentVersion', 'partnerId', 'publicationVersion']]],
  ['mitigation_document.content_integrity_failed', [['claimId', 'documentVersion', 'partnerId', 'publicationVersion']]],
  ['mitigation_document.command_fenced', [[]]],
  ['agency.carrier.created', [['status','version']]],
  ['agency.carrier.updated', [['status','version']]],
  ['agency.carrier.archived', [['status','version']]],
  ['agency.carrier.command_fenced', [[]]],
  ['agency.mitigation_partner.command_fenced', [[]]],
  ['mitigation_share.command_fenced', [[]]],
  ['mitigation_request.creation_fenced', [[]]],
  ['mitigation_request.command_fenced', [[]]],
  ['finance.annotation.command_fenced', [[]]],
  ['import_batch.creation_fenced', [[]]],
  ['import_batch.row_resolved', [[]]],
  ['import_batch.review_exception_recorded', [[]]],
  ['import_batch.review_exception_corrected', [[]]],
  ['agency.created', [['source']]],
  ['authorization.denied', [['method', 'route', 'statusCode']]],
  ['claim.command_intent_cancelled', [[]]],
  ['claim.update_intent_cancelled', [[]]],
  ['claim.transitioned', [
    ['fromPresent', 'keyPresent', 'toPresent'],
    ['fromPresent', 'keyPresent', 'reasonPresent', 'toPresent'],
  ]],
  ['approval.draft.created', [
    ['actionType', 'claimId'],
    ['actionType', 'claimId', 'externalDelivery', 'source'],
  ]],
  ['approval.draft.updated', [['changedFields', 'status']]],
  ['automation.approval_draft.created', [['actionType', 'eventType', 'ruleId', 'ruleVersion']]],
  ['agency.automation_scheduled_action.created', [['actionIndex', 'delayMinutes', 'eventType', 'ruleId', 'ruleVersion']]],
  ['approval.pending_ai_proposal.revised', [['changedFields', 'status']]],
  ['approval.submitted', [['status']]],
  ['approval.approved', [['classificationApplied', 'decisionNotePresent', 'status']]],
  ['signature_packet.prepared', [['documentVersion', 'signerCount', 'status']]],
  ['approval.rejected', [['classificationApplied', 'decisionNotePresent', 'status']]],
  ['approval.cancelled', [['previousStatus', 'status']]],
  ['approval.claim_link_removed', [['claimId', 'source', 'status']]],
  ['agency.access-policy.updated', [['changedScopes', 'role']]],
  ['agency.logo.published', [[]]],
  ['agency.logo.retired', [[]]],
  ['agency.logo.command_fenced', [[]]],
  ['agency.logo.scan_clean', [[]]],
  ['agency.logo.scan_rejected', [[]]],
  ['agency.logo.scan_unavailable', [[]]],
  ['agency.logo.scan_failed', [[]]],
  ['agency.logo.quarantined', [[]]],
  ['agency.logo.creation_cancelled', [[]]],
  ['agency.company_profile.updated', [['changedFields']]],
  ['agency.portal_visibility.updated', [['changedFields']]],
  ['agency.membership.updated', [['fromRole', 'fromStatus', 'toRole', 'toStatus'], ['displayLabelChanged', 'fromRole', 'fromStatus', 'toRole', 'toStatus']]],
  ['agency.invitation_draft.created', [['expiresAt', 'role', 'status']]],
  ['agency.invitation_draft.updated', [['expiresAtChanged', 'fromRole', 'recipientChanged', 'toRole']]],
  ['agency.invitation_draft.cancelled', [['fromStatus', 'toStatus']]],
  ['agency.adjuster_license.created', [['expiresAt', 'membershipId', 'region', 'status', 'validFrom']]],
  ['agency.adjuster_license.updated', [['changedFields', 'fromStatus', 'toStatus']]],
  ['agency.adjuster_license.revoked', [['previousStatus', 'region', 'status']]],
  ['agency.adjuster_license.restored', [['region', 'restoredFromVersion']]],
  ['agency.role_capabilities.updated', [['addedCapabilities', 'removedCapabilities', 'role']]],
  ['agency.support_access_policy.updated', [['enabled', 'maxDurationMs', 'restoredFromVersion']]],
  ['agency.time_zone.updated', [['from', 'to']]],
  ['agency.welcome_template.updated', [['version']]],
  ['agency.email_attachment_policy.updated', [['allowedExtensions', 'allowedMediaTypes', 'categoryCount', 'enabled', 'maxAttachmentBytes']]],
  ['agency.ai_policy.updated', [['changedFields', 'executionEnabled', 'providerConnected']]],
  ['agency.mitigation_partner.created', [['status']]],
  ['agency.mitigation_partner.updated', [['changedFields', 'fromStatus', 'toStatus']]],
  ['ai_usage.reconciliation.reviewed', [['decision', 'hasObservedCost', 'previousDecision', 'version']]],
  ['agency.retention_policy_draft.created', [['dataClass', 'version']]],
  ['agency.retention_policy_draft.updated', [['changedFields', 'dataClass', 'version']]],
  ['agency.custom_field.created', [['entityType', 'fieldType']]],
  ['agency.custom_field.updated', [['changedFields', 'entityType'], ['backfillId', 'changedFields'], ['backfillId', 'changedFields', 'entityType']]],
  ['agency.custom_field.archived', [['changedFields', 'entityType'], ['backfillId', 'changedFields'], ['backfillId', 'changedFields', 'entityType']]],
  ['agency.custom_field.backfill.created', [['entityType', 'fieldId', 'itemCount', 'setRequired']]],
  ['agency.custom_field.backfill.submitted', [['status']]],
  ['agency.custom_field.backfill.rejected', [['itemCount']]],
  ['agency.custom_field.backfill.applied', [['itemCount', 'setRequired']]],
  ['agency.custom_field.backfill.cancelled', [['previousStatus']]],
  ['client.custom_fields.backfilled', [['backfillId', 'fieldId']]],
  ['claim.custom_fields.backfilled', [['backfillId', 'fieldId']]],
  ['agency.workflow_draft.created', [['stageCount', 'transitionCount']]],
  ['agency.workflow_draft.updated', [['changedFields']]],
  ['agency.workflow_draft.archived', [['changedFields']]],
  ['agency.workflow_draft.published', [['stageCount', 'transitionCount', 'workflowVersion']]],
  ['agency.workflow.reversion_published', [['restoredFromVersion', 'workflowVersion']]],
  ['agency.document_template_draft.created', [['contentLength', 'documentType', 'mappingCount']]],
  ['agency.document_template_draft.updated', [['changedFields', 'contentLength', 'mappingCount']]],
  ['agency.document_template_draft.archived', [['changedFields', 'contentLength', 'mappingCount']]],
  ['agency.document_template_draft.previewed', [['mappingCount', 'missingValueCount', 'status', 'version']]],
  ['agency.document_template_draft.demo_pdf_generated', [['mappingCount', 'missingValueCount', 'pageCount', 'syntheticOnly', 'version']]],
  ['agency.automation_rule.created', [['actionCount', 'trigger']]],
  ['agency.automation_rule.updated', [['changedFields']]],
  ['agency.automation_rule.archived', [['changedFields']]],
  ['client.creation_intent_cancelled', [[]]],
  ['claim.creation_intent_cancelled', [[]]],
  ['policy.document.upload_intent_cancelled', [[]]],
  ['policy.extraction_draft.creation_intent_cancelled', [[]]],
  ['policy.extraction_draft.write_intent_cancelled', [[]]],
  ['client.created', [[]]],
  ['client.contact_challenge.created', [['channel', 'externalServices', 'mode']]],
  ['client.contact_challenge.completed', [['channel', 'externalServices', 'status']]],
  ['client.updated', [['changedFields'], ['changedFields', 'draftId', 'source']]],
  ['client.deleted', [['mode']]],
  ['client.restored', [['previousStatus', 'status']]],
  ['client.imported', [['importBatchId', 'source']]],
  ['client.custom_fields.updated', [['changedFieldCount']]],
  ['claim.created', [['stagePresent', 'workflowVersion'], ['draftId', 'source', 'stagePresent', 'workflowVersion']]],
  ['claim.assigned', [['assigneeMembershipId'], ['assigneeMembershipId', 'initialAssignment']]],
  ['claim.updated', [['changedFields'], ['changedFields', 'draftId', 'source']]],
  ['claim.imported', [['importBatchId', 'matchedExistingClient', 'source']]],
  ['claim.custom_fields.updated', [['changedFieldCount']]],
  ['claim_note.write_intent_cancelled', [[]]],
  ['claim_note.created', [['changedFields', 'visibility']]],
  ['claim_note.updated', [['changedFields', 'previousStatus', 'status']]],
  ['claim_note.archived', [['changedFields', 'previousStatus', 'status']]],
  ['claim_note.restored', [['changedFields', 'previousStatus', 'status']]],
  ['policy.created', [[], ['changedFields', 'draftId', 'source']]],
  ['policy.updated', [
    ['changedFields', 'draftId', 'source'],
    ['changedFields', 'previousStatus', 'status'],
  ]],
  ['policy.archived', [['changedFields', 'previousStatus', 'status']]],
  ['policy.extraction_draft.updated', [['candidateFields']]],
  ['policy.extraction_draft.created', [['candidateFields', 'documentId', 'sourceMethod'], ['sourceMethod', 'status']]],
  ['policy.extraction_draft.submitted', [['status', 'version']]],
  ['policy.extraction_draft.approved', [['acceptedFields', 'reviewNotePresent', 'status', 'version']]],
  ['policy.extraction_draft.rejected', [['acceptedFields', 'reviewNotePresent', 'status', 'version']]],
  ['policy.extraction_draft.applied', [['acceptedFields', 'status', 'version']]],
  ['claim_document.extraction_draft.created', [['candidateCount', 'documentType', 'status']]],
  ['claim_document.extraction_draft.updated', [['candidateCount', 'changedFields']]],
  ['claim_document.extraction_draft.submitted', [['status', 'version']]],
  ['claim_document.extraction_draft.approved', [['acceptedFields', 'reviewNotePresent', 'status', 'version']]],
  ['claim_document.extraction_draft.rejected', [['acceptedFields', 'reviewNotePresent', 'status', 'version']]],
  ['claim_document.extraction_draft.applied', [['appliedFields', 'version']]],
  ['policyholder.created', [['changedFields', 'status']]],
  ['policyholder.deleted', [['previousStatus', 'status']]],
  ['policyholder.updated', [['changedFields', 'previousStatus', 'status']]],
  ['policyholder.archived', [['changedFields', 'previousStatus', 'status']]],
  ['policyholder.restored', [['changedFields', 'previousStatus', 'status']]],
  ['property.created', [[], ['changedFields', 'draftId', 'source']]],
  ['property.updated', [
    ['changedFields', 'draftId', 'source'],
    ['changedFields', 'previousStatus', 'status'],
  ]],
  ['property.archived', [['changedFields', 'previousStatus', 'status']]],
  ['property_mortgage.created', [['changedFields'], ['changedFields', 'draftId', 'source']]],
  ['property_mortgage.updated', [
    ['changedFields', 'draftId', 'source'],
    ['changedFields', 'previousStatus', 'status'],
  ]],
  ['property_mortgage.archived', [['changedFields', 'previousStatus', 'status']]],
  ['task.created', [['checklistRequired']]],
  ['support_ticket.update_intent_cancelled', [[]]],
  ['support_ticket.creation_intent_cancelled', [[]]],
  ['document.metadata_creation_intent_cancelled', [[]]],
  ['document.version_creation_intent_cancelled', [[]]],
  ['document.content_upload_intent_cancelled', [[]]],
  ['document.family_retention_evidence.listed', [[]]],
  ['document.family_retention_evidence.viewed', [[]]],
  ['document.family_review.listed', [[]]],
  ['document.family_review.viewed', [[]]],
  ['agency.retention_policy.approved', [[]]],
  ['document.family_job.listed', [[]]],
  ['document.family_plan.listed', [[]]],
  ['document.family_plan.viewed', [[]]],
  ['document.family_consent.listed', [[]]],
  ['document.family_checkpoint.saved', [[]]],
  ['document.family_receipts.completed', [[]]],
  ['document.family_object_removal.prepared', [[]]],
  ['document.family_object_removal.attempt_started', [[]]],
  ['document.family_object_removal.ambiguous', [[]]],
  ['document.family_object_removal.receipt_observed', [[]]],
  ['document.family_reservation.reserved', [[]]],
  ['document.family_reservation.leased', [[]]],
  ['document.family_reservation.consumed', [[]]],
  ['document.family_reservation.cancelled', [[]]],
  ['document.family_consent.requested', [[]]],
  ['document.family_consent.decided', [[]]],
  ['document.family_consent.revoked', [[]]],
  ['document.family_consent.intent_cancelled', [[]]],
  ['document.family_consent.terms_viewed', [[]]],
  ['document.family_consent.viewed', [[]]],
  ['document.family_consent.command_viewed', [[]]],

  ['document.family_review.requested', [[]]],
  ['document.family_review.decided', [[]]],
  ['document.family_review.intent_cancelled', [[]]],

  ['support_ticket.update_intent_cancelled', [[]]],
  ['task.creation_intent_cancelled', [[]]],
  ['calendar_event.creation_intent_cancelled', [[]]],
  ['portal_request.write_intent_cancelled', [[]]],
  ['client_asset.write_intent_cancelled', [[]]],
  ['staff_shared_view.updated',[[]]],
  ['staff_shared_view.deleted',[[]]],
  ['staff_shared_view.grant_created',[[]]],
  ['staff_shared_view.grant_creation_intent_cancelled',[[]]],
  ['staff_shared_view.created', [[]]],
  ['staff_shared_view.creation_intent_cancelled', [[]]],
  ['staff_shared_view.grant_revoked', [[]]],
  ['staff_client_view.created', [[]]],
  ['staff_client_view.updated', [[]]],
  ['staff_client_view.deleted', [[]]],
  ['staff_client_view.creation_intent_cancelled', [[]]],
  ['staff_claim_view.created', [[]]],
  ['staff_claim_view.updated', [[]]],
  ['staff_claim_view.deleted', [[]]],
  ['staff_claim_view.creation_intent_cancelled', [[]]],
  ['task.checklist_creation_intent_cancelled', [[]]],
  ['task.write_intent_cancelled', [[]]],
  ['client.write_intent_cancelled', [[]]],
  ['agency.membership.write_intent_cancelled', [[]]],
  ['agency.membership.label_restore_intent_cancelled', [[]]],
  ['agency.adjuster_license.write_intent_cancelled', [[]]],
  ['agency.invitation_draft.write_intent_cancelled', [[]]],
  ['calendar_event.write_intent_cancelled', [[]]],
  ['agency.workflow_draft.write_intent_cancelled', [[]]],
  ['agency.document_template_draft.write_intent_cancelled', [[]]],
  ['agency.custom_field.write_intent_cancelled', [[]]],
  ['agency.company_profile.write_intent_cancelled', [[]]],
  ['agency.custom_field.backfill.command_fenced', [[]]],
  ['agency.automation_rule.command_fenced', [[]]],
  ['document.template_artifact.creation_intent_cancelled', [[]]],
  ['agency.document_template_source.quarantined', [[]]],
  ['agency.document_template_source.bound', [[]]],
  ['agency.document_template_source.binding_cancelled', [[]]],
  ['agency.document_template_source.creation_cancelled', [[]]],
  ['agency.document_template_source.profile_accepted', [[]]],
  ['agency.document_template_source.profile_rejected', [[]]],
  ['agency.document_template_source.profile_unavailable', [[]]],
  ['agency.document_template_source.profile_failed', [[]]],
  ['agency.document_template_source.scan_clean', [[]]],
  ['agency.document_template_source.scan_rejected', [[]]],
  ['agency.document_template_source.scan_unavailable', [[]]],
  ['agency.document_template_source.scan_failed', [[]]],

  ['agency.workflow.activation_intent_cancelled', [[]]],
  ['task.updated', [
    ['changedFields', 'checklistRequired', 'previousStatus', 'status'],
    ['changedFields', 'checklistRequired', 'previousStatus', 'reasonPresent', 'status'],
  ]],
  ['support_ticket.created', [['priority', 'status']]],
  ['support_ticket.comment_created', [[]]],
  ['support_ticket.comment_intent_cancelled', [[]]],
  ['support_ticket.updated', [['changedFields', 'status']]],
  ['support_ticket.assigned', [['assigned']]],
  ['task.checklist_item_created', [['checklistItemId', 'isRequired']]],
  ['task.checklist_item_updated', [['changedFields', 'checklistItemId', 'isCompleted', 'status']]],
  ['calendar_event.created', [['claimId', 'eventType']]],
  ['calendar_event.updated', [['changedFields', 'status']]],
  ['calendar_event.cancelled', [['changedFields', 'status'], ['previousStatus', 'status']]],
  ['import_batch.created', [['itemCount', 'source', 'sourceRecordCount']]],
  ['import_batch.submitted', [['itemCount']]],
  ['import_batch.cancelled', [['previousStatus']]],
  ['import_batch.applied', [['itemCount', 'source']]],
  ['import_batch.rejected', [['itemCount', 'source']]],
  ['import_batch.reversed', [['itemCount', 'reasonPresent', 'source', 'sourceRecordCount']]],
  ['import_checkpoint.created', [['action', 'externalServices', 'pageCount', 'source', 'status', 'version']]],
  ['import_checkpoint.updated', [['action', 'externalServices', 'pageCount', 'source', 'status', 'version']]],
  ['import_sync_page_review.created', [['action', 'externalServices', 'pendingFieldCount', 'resolvedFieldCount', 'source', 'status', 'version']]],
  ['import_sync_page_review.updated', [
    ['action', 'decision', 'externalServices', 'fieldKey', 'pendingFieldCount', 'resolvedFieldCount', 'source', 'status', 'version'],
    ['action', 'externalServices', 'pendingFieldCount', 'resolvedFieldCount', 'source', 'status', 'version'],
  ]],
  ['agency.provider_import_mappings.updated', [['mappingCount', 'source', 'version']]],
  ['agency.integration_connection.proposed', [['accessMode', 'provider', 'status', 'version']]],
  ['integration_inbox.received', [['eventType', 'provider', 'status', 'synthetic']]],
  ['integration_inbox.triaged', [['candidateCount', 'status', 'version']]],
  ['integration_inbox.associated', [['source', 'status', 'version']]],
  ['integration_inbox.drafted', [['source', 'status', 'version']]],
  ['integration_inbox.ignored', [['source', 'status', 'version']]],
  ['integration_inbox.draft.submitted', [['source', 'status', 'version']]],
  ['integration_inbox.draft.applied', [['source', 'status', 'version']]],
  ['integration_inbox.draft.rejected', [['source', 'status', 'version']]],
  ['finance.annotation.created', [['claimLinked', 'notePresent', 'sourceVersion', 'status']]],
  ['finance.annotation.updated', [['claimLinked', 'notePresent', 'sourceVersion', 'status']]],
  ['finance.annotation.deleted', [['sourceVersion']]],
  ['email_match.associated', [['hasClaimAssociation', 'sourcePresent'], ['hasClaimAssociation', 'source', 'sourcePresent']]],
  ['email_match.cleared', [['hasClaimAssociation', 'sourcePresent']]],
  ['phone_match.associated', [['hasClaimAssociation', 'sourcePresent']]],
  ['phone_match.cleared', [['hasClaimAssociation', 'sourcePresent']]],
  ['policy.extraction_job.queued', [['status']]],
  ['policy.extraction_job.cancelled', [['status']]],
  ['policy.extraction_job.purged', [['status']]],
  ['policy.extraction_job.leased', [['attempt', 'status']]],
  ['policy.extraction_job.lease_reclaimed', [['attempt', 'status']]],
  ['policy.extraction_job.succeeded', [['attempt', 'draftId', 'model', 'provider', 'status', 'version']]],
  ['policy.extraction_job.retry_scheduled', [['attempt', 'failureCode', 'retryAfterSeconds', 'status']]],
  ['policy.extraction_job.failed', [['attempt', 'failureCode', 'status'], ['attempt', 'failureCode', 'retryAfterSeconds', 'status']]],
  ['document.scan_clean', [['attempt'], ['attempt', 'version']]],
  ['document.scan_rejected', [['attempt', 'reason'], ['attempt', 'reason', 'version']]],
  ['document.scan_unavailable', [['attempt', 'reason', 'retryAfterSeconds'], ['attempt', 'reason', 'retryAfterSeconds', 'version']]],
  ['portal_request.created', [['category', 'claimId']]],
  ['portal_request.updated', [['fromStatus', 'responsePresent', 'toStatus']]],
  ['portal.document.downloaded', [['byteSize', 'version'], ['actorPolicyholderId', 'byteSize', 'version']]],
  ['portal.document.content_integrity_failed', [['version'], ['actorPolicyholderId', 'version']]],
  ['mitigation_request.created', [['category', 'claimId']]],
  ['mitigation_request.updated', [['fromStatus', 'responsePresent', 'toStatus']]],
  ['mitigation_share.created', [['claimId', 'expiresAt', 'partnerId', 'sharedSections']]],
  ['mitigation_share.activated', [['claimId', 'expiresAt', 'partnerId', 'sharedSections']]],
  ['mitigation_share.updated', [['claimId', 'expiresAt', 'fromStatus', 'partnerId', 'sharedSections', 'toStatus']]],
  ['mitigation_share.revoked', [['claimId', 'expiresAt', 'fromStatus', 'partnerId', 'sharedSections', 'toStatus']]],
  ['document.claim_linked', [['claimId', 'draftId', 'source']]],
  ['document.version_content_downloaded', [['artifactId','byteSize']]],
  ['document.version_content_integrity_failed', [['artifactId']]],
  ['document.content_downloaded', [['byteSize', 'version']]],
  ['document.content_integrity_failed', [['version']]],
  ['claim_export.created', [['byteSize', 'claimCount', 'expiresAt']]],
  ['claim_export.downloaded', [['byteSize', 'claimCount']]],
  ['claim_export.expired', [['claimCount', 'status']]],
  ['claim_export.revoked', [['claimCount', 'status']]],
  ['claim_export_job.queued', [['status']]],
  ['claim_export_job.cancelled', [['status']]],
  ['claim_export_job.purged', [['status']]],
  ['claim_export_job.leased', [['attempt', 'status']]],
  ['claim_export_job.lease_reclaimed', [['attempt', 'status']]],
  ['claim_export_job.failed', [['attempt', 'failureCode', 'status']]],
  ['claim_export_job.retry_scheduled', [['attempt', 'failureCode', 'retryAfterSeconds', 'status']]],
  ['claim_export_job.succeeded', [['attempt', 'status']]],
  ['document.content_quarantined', [['byteSize', 'scanStatus', 'status'], ['byteSize', 'scanStatus', 'status', 'version']]],
  ['document.metadata_registered', [['status', 'visibility'], ['status', 'version', 'visibility']]],
  ['document.metadata_archived', [['changedFields', 'previousStatus', 'status', 'visibility'], ['changedFields', 'previousStatus', 'status', 'version', 'visibility']]],
  ['document.metadata_restored', [['changedFields', 'previousStatus', 'status', 'visibility'], ['changedFields', 'previousStatus', 'status', 'version', 'visibility']]],
  ['document.metadata_updated', [['changedFields', 'previousStatus', 'status', 'visibility'], ['changedFields', 'previousStatus', 'status', 'version', 'visibility']]],
  ['document.policy_linked', [['draftId', 'policyId', 'source']]],
  ['document.property_linked', [['draftId', 'propertyId', 'source']]],
  ['document.published', [['policyholderId', 'visibility', 'visibilityRevision'], ['policyholderId', 'version', 'visibility', 'visibilityRevision']]],
  ['document.publication_revoked', [['policyholderId', 'visibility', 'visibilityRevision'], ['policyholderId', 'version', 'visibility', 'visibilityRevision']]],
  ['document.template_artifact.generated', [['byteSize', 'claimVersion', 'pageCount', 'scanStatus', 'templateDraftId', 'templateVersion'], ['byteSize', 'claimVersion', 'pageCount', 'scanStatus', 'templateDraftId', 'templateVersion', 'version']]],
  ['document.scan_clean', [['attempt'], ['attempt', 'version']]],
  ['document.scan_rejected', [['attempt', 'reason'], ['attempt', 'reason', 'version']]],
  ['document.scan_unavailable', [['attempt', 'reason', 'retryAfterSeconds'], ['attempt', 'reason', 'retryAfterSeconds', 'version']]],
  ['policy.document.content_downloaded', [['byteSize', 'version']]],
  ['policy.document.content_quarantined', [['byteSize', 'scanStatus', 'status'], ['byteSize', 'scanStatus', 'status', 'version']]],
  ['policy.document.metadata_registered', [['scanStatus', 'status'], ['scanStatus', 'status', 'version']]],
  ['policy.document.metadata_archived', [['changedFields', 'scanStatus', 'status', 'visibility'], ['changedFields', 'scanStatus', 'status', 'version', 'visibility']]],
  ['policy.document.metadata_restored', [['changedFields', 'scanStatus', 'status', 'visibility'], ['changedFields', 'scanStatus', 'status', 'version', 'visibility']]],
  ['policy.document.metadata_updated', [['changedFields', 'scanStatus', 'status', 'visibility'], ['changedFields', 'scanStatus', 'status', 'version', 'visibility']]],
]);
export const REVIEWED_AUDIT_EVENT_TYPES = Object.freeze([...AUDIT_EVENT_ALLOWED_SHAPES.keys()]);
export const REVIEWED_AUDIT_EVENT_SHAPES = Object.freeze([...AUDIT_EVENT_ALLOWED_SHAPES].map(([eventType, shapes]) => Object.freeze({
  eventType,
  shapes: Object.freeze(shapes.map((shape) => Object.freeze([...shape]))),
})));

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function inspectAuditValue(eventType, value, depth = 0) {
  if (depth > AUDIT_CHANGE_MAX_DEPTH) throw new TypeError('Audit changes exceed the maximum nesting depth.');
  if (Array.isArray(value)) {
    if (value.length > AUDIT_CHANGE_MAX_COLLECTION_ITEMS) throw new TypeError('Audit changes exceed the maximum collection size.');
    for (const item of value) inspectAuditValue(eventType, item, depth + 1);
    return;
  }
  if (typeof value === 'string' && value.length > AUDIT_CHANGE_MAX_STRING_LENGTH) throw new TypeError('Audit changes contain an oversized text value.');
  if (value === null || typeof value !== 'object') return;
  if (!isPlainObject(value)) throw new TypeError('Audit changes must contain only plain JSON data.');

  const entries = Object.entries(value);
  if (entries.length > AUDIT_CHANGE_MAX_COLLECTION_ITEMS) throw new TypeError('Audit changes exceed the maximum collection size.');
  for (const [key, nested] of entries) {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    const approvedScannerReason = ['document.scan_rejected', 'document.scan_unavailable'].includes(eventType)
      && normalizedKey === 'reason' && typeof nested === 'string' && /^[a-z][a-z0-9_]{0,119}$/.test(nested);
    const containsSensitiveIdentifier = PROHIBITED_AUDIT_CHANGE_KEY_FRAGMENTS.some((fragment) => normalizedKey.includes(fragment));
    if (forbiddenAuditKeys.has(normalizedKey) || containsSensitiveIdentifier || (normalizedKey === 'reason' && !approvedScannerReason)) {
      throw new TypeError('Audit changes contain a prohibited content field.');
    }
    inspectAuditValue(eventType, nested, depth + 1);
  }
}

export function assertSafeAuditChanges(eventType, changes) {
  if (typeof eventType !== 'string' || !eventType || !isPlainObject(changes)) {
    throw new TypeError('Audit event metadata must be a named event with a plain object.');
  }
  const allowedShapes = AUDIT_EVENT_ALLOWED_SHAPES.get(eventType);
  if (!allowedShapes) {
    inspectAuditValue(eventType, changes);
    throw new TypeError('Audit event metadata has no reviewed shape.');
  }
  if (!allowedShapes.some((shape) => {
    const keys = Object.keys(changes).sort();
    return keys.length === shape.length && keys.every((key, index) => key === shape[index]);
  })) throw new TypeError('Audit event metadata does not match its reviewed shape.');
  if(['document.version_content_downloaded','document.version_content_integrity_failed'].includes(eventType)&&(typeof changes.artifactId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(changes.artifactId)||eventType==='document.version_content_downloaded'&&(!Number.isSafeInteger(changes.byteSize)||changes.byteSize<1||changes.byteSize>52428800)))throw new TypeError('Historical document audit requires an exact artifact UUID and bounded byte size.');
  if (['portal.document.downloaded','portal.document.content_integrity_failed'].includes(eventType)
    && Object.hasOwn(changes,'actorPolicyholderId')
    && (typeof changes.actorPolicyholderId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(changes.actorPolicyholderId)))
    throw new TypeError('Portal document actor context requires a public party UUID.');
  if (eventType === 'approval.claim_link_removed' && changes.status !== 'cancelled') {
    throw new TypeError('Cancelled approval link removal requires cancelled status.');
  }
  if (eventType === 'task.updated' && Object.hasOwn(changes, 'reasonPresent')
    && (changes.reasonPresent !== true || changes.previousStatus !== 'done' || changes.status !== 'open'
      || typeof changes.checklistRequired !== 'boolean' || !Array.isArray(changes.changedFields)
      || changes.changedFields.length !== 1 || changes.changedFields[0] !== 'status')) {
    throw new TypeError('Task reopening audit metadata must contain only a justified done-to-open transition.');
  }
  if (eventType === 'claim.transitioned'
    && (changes.fromPresent !== true || changes.keyPresent !== true || changes.toPresent !== true
      || (Object.hasOwn(changes, 'reasonPresent') && typeof changes.reasonPresent !== 'boolean'))) {
    throw new TypeError('Claim transition audit metadata must contain presence flags only.');
  }
  if (eventType === 'claim.created'
    && (changes.stagePresent !== true || !Number.isSafeInteger(changes.workflowVersion)
      || changes.workflowVersion < 1 || changes.workflowVersion > 999_999_999
      || (Object.hasOwn(changes, 'draftId') && (typeof changes.draftId !== 'string'
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(changes.draftId))))) {
    throw new TypeError('Claim creation audit metadata must contain only valid stage presence and workflow identity metadata.');
  }
  if (eventType === 'integration_inbox.draft.rejected'
    && (changes.status !== 'rejected' || !Number.isSafeInteger(changes.version) || changes.version < 2)) {
    throw new TypeError('Integration classification draft rejection metadata is invalid.');
  }
  if (eventType === 'agency.provider_import_mappings.updated'
    && (!Number.isSafeInteger(changes.mappingCount) || changes.mappingCount < 0 || changes.mappingCount > 50
      || !Number.isSafeInteger(changes.version) || changes.version < 2 || changes.version > 999_999_999)) {
    throw new TypeError('Provider import mapping audit metadata is invalid.');
  }
  if (eventType === 'integration_inbox.draft.submitted'
    && (changes.status !== 'submitted_for_review' || !Number.isSafeInteger(changes.version) || changes.version < 2)) {
    throw new TypeError('Integration classification draft submission metadata is invalid.');
  }
  if (eventType === 'integration_inbox.draft.applied'
    && (changes.status !== 'applied' || !Number.isSafeInteger(changes.version) || changes.version < 3)) {
    throw new TypeError('Integration classification draft application metadata is invalid.');
  }
  if (eventType === 'agency.automation_scheduled_action.created'
    && (!Number.isInteger(changes.actionIndex) || changes.actionIndex < 0 || changes.actionIndex > 4
      || !Number.isInteger(changes.delayMinutes) || changes.delayMinutes < 1 || changes.delayMinutes > 10_080
      || !['claim.created','claim.stage_changed','task.created','task.status_changed','task.assigned','task.due_date_changed'].includes(changes.eventType)
      || typeof changes.ruleId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(changes.ruleId)
      || !Number.isInteger(changes.ruleVersion) || changes.ruleVersion < 1)) {
    throw new TypeError('Automation scheduled action audit metadata is invalid.');
  }
  if (eventType === 'import_checkpoint.created' || eventType === 'import_checkpoint.updated') {
    const allowedActions = eventType === 'import_checkpoint.created'
      ? new Set(['start'])
      : new Set(['advance', 'record_failure', 'pause', 'resume', 'expire', 'restart']);
    if (!allowedActions.has(changes.action) || changes.externalServices !== false
      || !Number.isSafeInteger(changes.pageCount) || changes.pageCount < 0
      || !['ClaimWizard', 'Airtable', 'Google Sheets'].includes(changes.source)
      || !['ready', 'paused', 'expired'].includes(changes.status)
      || !Number.isSafeInteger(changes.version) || changes.version < 1) {
      throw new TypeError('Import checkpoint audit metadata is invalid.');
    }
  }
  if (eventType === 'import_sync_page_review.created' || eventType === 'import_sync_page_review.updated') {
    const allowedActions = eventType.endsWith('.created') ? ['classify'] : ['resolve', 'advance', 'abandon'];
    if (!allowedActions.includes(changes.action) || changes.externalServices !== false
      || !Number.isSafeInteger(changes.pendingFieldCount) || changes.pendingFieldCount < 0 || changes.pendingFieldCount > 20
      || !Number.isSafeInteger(changes.resolvedFieldCount) || changes.resolvedFieldCount < 0 || changes.resolvedFieldCount > 20
      || !['ClaimWizard', 'Airtable', 'Google Sheets'].includes(changes.source)
      || !['pending_review', 'ready_to_advance', 'advanced', 'abandoned'].includes(changes.status)
      || !Number.isSafeInteger(changes.version) || changes.version < 1) {
      throw new TypeError('Import page review audit metadata is invalid.');
    }
    if (changes.action === 'resolve') {
      if (!['loss_type','assignment_status'].includes(changes.fieldKey)
        || !['accept_source','keep_ocs'].includes(changes.decision)) {
        throw new TypeError('Import page review decision audit metadata is invalid.');
      }
    } else if (Object.hasOwn(changes,'fieldKey') || Object.hasOwn(changes,'decision')) {
      throw new TypeError('Import page review action audit metadata cannot contain a field decision.');
    }
  }
  if (['client.custom_fields.updated', 'claim.custom_fields.updated'].includes(eventType)
    && (!Number.isSafeInteger(changes.changedFieldCount) || changes.changedFieldCount < 0 || changes.changedFieldCount > 50)) {
    throw new TypeError('Audit custom-field change count is invalid.');
  }
  if (Object.hasOwn(changes, 'source') && !auditSourceValues.get(eventType)?.has(changes.source)) {
    throw new TypeError('Audit source value is not allowlisted for this event.');
  }
  if (Object.hasOwn(changes, 'sourceMethod') && !auditSourceMethods.has(changes.sourceMethod)) {
    throw new TypeError('Audit source method is not allowlisted.');
  }
  if (eventType === 'agency.company_profile.updated'
    && (!Array.isArray(changes.changedFields) || changes.changedFields.length === 0
      || changes.changedFields.some((field) => !agencyCompanyProfileFields.has(field))
      || new Set(changes.changedFields).size !== changes.changedFields.length)) {
    throw new TypeError('Agency profile audit changes must contain only changed field names.');
  }
  if (['approval.draft.updated', 'approval.pending_ai_proposal.revised'].includes(eventType)) {
    if (!Array.isArray(changes.changedFields) || changes.changedFields.length < 1 || changes.changedFields.length > approvalEditFields.size
      || changes.changedFields.some((field) => typeof field !== 'string' || !approvalEditFields.has(field))
      || new Set(changes.changedFields).size !== changes.changedFields.length) {
      throw new TypeError('Approval edit audit metadata must contain only distinct reviewed fields.');
    }
    const expectedStatus = eventType === 'approval.draft.updated' ? 'draft' : 'pending';
    if (changes.status !== expectedStatus) {
      throw new TypeError('Approval edit audit status is invalid.');
    }
  }
  if (eventType === 'agency.mitigation_partner.created' && changes.status !== 'active') {
    throw new TypeError('Mitigation partner creation must begin active.');
  }
  if (eventType === 'agency.mitigation_partner.updated'
    && (!Array.isArray(changes.changedFields) || changes.changedFields.length === 0
      || changes.changedFields.some((field) => !['displayName', 'status'].includes(field))
      || new Set(changes.changedFields).size !== changes.changedFields.length
      || !['active', 'suspended', 'archived'].includes(changes.fromStatus)
      || !['active', 'suspended', 'archived'].includes(changes.toStatus))) {
    throw new TypeError('Mitigation partner audit changes must contain only reviewed field and status values.');
  }
  if (eventType === 'agency.portal_visibility.updated'
    && (!Array.isArray(changes.changedFields) || changes.changedFields.length === 0
      || changes.changedFields.some((field) => !agencyPortalVisibilityFields.has(field))
      || new Set(changes.changedFields).size !== changes.changedFields.length)) {
    throw new TypeError('Portal visibility audit changes must contain only changed preference names.');
  }
  inspectAuditValue(eventType, changes);
  return changes;
}

/** Validate and serialize audit metadata before a JavaScript maintenance writer reaches PostgreSQL. */
export function serializeSafeAuditChanges(eventType, changes) {
  return JSON.stringify(assertSafeAuditChanges(eventType, changes));
}
