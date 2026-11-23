ALTER TABLE ocs_control.tenant_deployment_workers
  DROP CONSTRAINT tenant_deployment_workers_worker_kind_check;

ALTER TABLE ocs_control.tenant_deployment_workers
  ADD CONSTRAINT tenant_deployment_workers_worker_kind_check
  CHECK (worker_kind IN (
    'documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','providerSync','backup',
    'idempotencyRetention','rateLimitRetention','policyJobRetention',
    'oidcLoginTransactionRetention','claimExportRetention','contactChallengeExpiry',
    'backupRestoreSessionReconciliation','documentBlobRetention'
  ));
