const allowedReasons = new Set([
  'content_digest_mismatch',
  'invalid_quarantined_file',
  'malware_detected',
  'quarantined_file_missing',
  'scan_snapshot_changed',
  'scan_snapshot_mismatch',
  'scanner_clean',
  'scanner_error',
  'scanner_execution_failed',
  'scanner_missing',
  'scanner_start_failed',
  'scanner_terminated',
  'scanner_timeout',
  'signature_archive_untrusted',
  'signature_archive_verification_failed',
  'signature_database_check_failed',
  'signature_database_configuration_invalid',
  'signature_database_directory_untrusted',
  'signature_database_entry_invalid',
  'signature_database_path_required',
  'signature_database_provenance_unverified',
  'signature_database_sidecar_unpaired',
  'signature_database_sidecar_untrusted',
  'signature_database_stale',
  'signature_database_time_invalid',
  'signature_database_unavailable',
  'signature_database_unverified',
  'signature_freshness_policy_missing',
  'synthetic_signature_database_not_allowed',
  'untrusted_signature_database_entry',
  'required_signature_archives_missing',
  'duplicate_signature_archive',
]);

/** Keep worker audit metadata to stable internal codes, even if a scanner adapter misbehaves. */
export function normalizeScannerOutcome(outcome) {
  if (!outcome || !['clean', 'rejected', 'unavailable'].includes(outcome.status)) {
    return { status: 'unavailable', reason: 'scanner_invalid_result' };
  }

  if (outcome.status === 'clean') return { status: 'clean', reason: 'scanner_clean' };

  if (typeof outcome.reason === 'string' && allowedReasons.has(outcome.reason)) {
    return { status: outcome.status, reason: outcome.reason };
  }

  return {
    status: outcome.status,
    reason: outcome.status === 'rejected' ? 'scanner_rejection_unclassified' : 'scanner_failure_unclassified',
  };
}
