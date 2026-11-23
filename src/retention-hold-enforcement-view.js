import { RETENTION_HOLD_ENFORCEMENT_PATHS } from '../packages/ocs-domain/src/retention-policy.js';

const labels=Object.freeze({
  shared_view_database_content_guard:['Protección de configuración compartida; revocar acceso sigue permitido','Shared configuration protection; access revocation remains allowed'],
  personal_client_view_database_mutation_guard:['Protección de cambios y borrado de vistas personales de clientes','Personal client view change and deletion protection'],
  personal_claim_view_database_mutation_guard:['Protección de cambios y borrado de vistas personales de claims','Personal claim view change and deletion protection'],
  request_retry_after_expiry:['Reintento de solicitud con clave expirada','Request retry after expiry'],
  idempotency_retention_worker:['Worker de retención de idempotencia','Idempotency retention worker'],
  expired_export_cleanup:['Limpieza de exports expirados','Expired export cleanup'],
  private_storage_reconciliation:['Reconciliación de almacenamiento privado','Private storage reconciliation'],
  expired_export_job_cleanup:['Limpieza de jobs de exportación expirados','Expired export-job cleanup'],
  expired_policy_extraction_cleanup:['Limpieza de jobs de extracción de póliza expirados','Expired policy-extraction-job cleanup'],
  document_blob_removal_worker_and_database_guard:['Worker y protección de base de datos para retirar documentos','Document-blob removal worker and database guard'],
  delete_reconciliation_annotation:['Eliminar anotación de conciliación','Delete reconciliation annotation'],
  delete_policyholder:['Eliminar policyholder','Delete policyholder'],
  import_reversal:['Reversión de importación','Import reversal'],
  delete_client:['Eliminar cliente','Delete client'],
  delete_property:['Eliminar propiedad','Delete property'],
  delete_policy:['Eliminar póliza','Delete policy'],
  delete_mortgage:['Eliminar mortgage','Delete mortgage'],
  remove_claim_relationships:['Retirar relaciones del claim','Remove claim relationships'],
});

export function retentionHoldEnforcementMessage(dataClass,language='en'){
  const es=String(language).toLowerCase().startsWith('es');
  const paths=RETENTION_HOLD_ENFORCEMENT_PATHS[dataClass]||[];
  if(!paths.length)return es?'Sin flujo de borrado o limpieza registrado que consulte esta clase.':'No deletion or cleanup flow is registered as checking this class.';
  const descriptions=paths.map(path=>labels[path]?.[es?0:1]||path).join(' · ');
  return `${es?'Flujos registrados que consultan este hold':'Registered flows that check this hold'}: ${descriptions}`;
}
