import { PRODUCTION_APPLICATION_WORKER_KINDS, PRODUCTION_BACKUP_WORKER_KIND, PRODUCTION_MAINTENANCE_WORKER_KINDS } from '../server/production-process-catalog.js';
const application = [
 ['document-scanner','documents/scanner','productionDocumentScannerWorkerRegistry','SCANNER'],
 ['policy-extraction','documents/policy-extraction','productionPolicyExtractionWorkerRegistry','POLICY_EXTRACTION'],
 ['claim-export','exports/claim-export','productionClaimExportWorkerRegistry','CLAIM_EXPORT'],
 ['portal-delivery','notifications/portal-delivery','productionPortalDeliveryWorkerRegistry','PORTAL_DELIVERY'],
 ['automation-schedule','automation/automation-schedule','productionAutomationScheduleWorkerRegistry','AUTOMATION_SCHEDULE'],
 ['provider-sync','imports/provider-sync','productionProviderSyncWorkerRegistry','PROVIDER_SYNC'],
].map(([kind,base,registryExport,prefix]) => ({kind,entrypoint:`server/${base}-worker-production.js`,args:[],registryModule:`server/${base}-worker-production-registry.js`,registryExport,prefix,expectedExit:1}));
const maintenance=PRODUCTION_MAINTENANCE_WORKER_KINDS.map(kind => ({
 kind,entrypoint:kind==='backup-restore-session-reconciliation'?'server/maintenance/backup-restore-session-reconciliation-worker-production.js':'server/maintenance/production-maintenance-worker-cli.js',
 args:kind==='backup-restore-session-reconciliation'?[]:[kind],registryModule:'server/maintenance/production-maintenance-worker-registry.js',registryExport:'productionMaintenanceWorkerRegistries',registryKey:kind,prefix:kind.toUpperCase().replaceAll('-','_'),expectedExit:1,
}));
export const RELEASE_WORKER_CANDIDATES=Object.freeze([...application,{
 kind:PRODUCTION_BACKUP_WORKER_KIND,entrypoint:'server/db/backup-worker-cli.js',args:['retention'],registryModule:'server/db/backup-worker-production-registry.js',registryExport:'productionBackupWorkerRegistry',prefix:'BACKUP',expectedExit:78,
},...maintenance].map(profile=>Object.freeze({...profile,args:Object.freeze(profile.args)})));
// Constructors/cores are disconnected from deliberately empty production registries.
// Include the existing components as candidates, without selecting a provider factory.
export const RELEASE_WORKER_COMPONENT_EXPORTS=Object.freeze({
 'server/documents/scanner-worker-production-composition.js':['createProductionDocumentScannerComposition'],
 'server/documents/policy-extraction-production-resources.js':['createProductionPolicyExtractionResources'],
 'server/documents/policy-extraction-worker-core.js':['createPolicyExtractionWorker'],
 'server/exports/claim-export-worker-core.js':['createClaimExportWorker'],
 'server/notifications/portal-delivery-worker-production-composition.js':['createProductionPortalDeliveryWorkerComposition'],
 'server/automation/automation-schedule-worker-core.js':['createAutomationScheduleWorker'],
 'server/automation/automation-schedule-worker-repository.js':['createAutomationScheduleWorkerRepository'],
 'server/imports/provider-sync-cycle.js':['runProviderSyncPage'],
 'server/db/backup-worker-composition.js':['createBackupWorkerComposition'],
 'server/maintenance/production-maintenance-worker-compositions.js':['createProductionMaintenanceWorkerRegistry'],
});
export const RELEASE_WORKER_MODULE_PATHS=Object.freeze([...new Set([...RELEASE_WORKER_CANDIDATES.map(p=>p.entrypoint),...Object.keys(RELEASE_WORKER_COMPONENT_EXPORTS)])].sort());
const catalog=[...PRODUCTION_APPLICATION_WORKER_KINDS,PRODUCTION_BACKUP_WORKER_KIND,...PRODUCTION_MAINTENANCE_WORKER_KINDS].sort();
if(JSON.stringify(RELEASE_WORKER_CANDIDATES.map(p=>p.kind).sort())!==JSON.stringify(catalog))throw new Error('Release worker candidates do not match the production process catalog.');
export function releaseWorkerProbeEnvironment(profile){
 const uuid='11111111-1111-4111-8111-111111111111';
 return {PATH:process.env.PATH??'',NODE_ENV:'production',OCS_RUNTIME:'production',OCS_AGENCY_ID:uuid,OCS_WORKER_RUNTIME_ID:uuid,OCS_BACKUP_WORKER_RUNTIME_ID:uuid,OCS_RELEASE_ID:'bundle-worker-probe',OCS_TENANT_PUBLIC_ORIGIN:'https://agency.example.invalid',
  [`OCS_${profile.prefix}_WORKER_ENABLED`]:'1',[`OCS_${profile.prefix}_WORKER_COMPOSITION_ID`]:'bundle-worker-probe',OCS_BACKUP_RUNTIME_LEASE_TTL_MS:'900',OCS_BACKUP_RUNTIME_LEASE_HEARTBEAT_MS:'200'};
}
