import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
const holdEnforcementView=readFileSync(new URL('./retention-hold-enforcement-view.js',import.meta.url),'utf8');
const inventoryView=readFileSync(new URL('./portal-delivery-retention-inventory-view.js',import.meta.url),'utf8');
const auditInventoryView=readFileSync(new URL('./audit-retention-inventory-view.js',import.meta.url),'utf8');

test('retention settings do not offer agency draft creation for unsupported classes',()=>{
  assert.match(source,/const draftable=RETENTION_POLICY_DRAFTABLE_CLASSES\.includes\(dataClass\)/);
  assert.match(source,/else if\(draftable\)\{/);
  assert.match(source,/if\(!RETENTION_POLICY_DRAFTABLE_CLASSES\.includes\(dataClass\)\)/);
});

test('retention policy UI loads only on its Admin section and exposes loading failure retry',()=>{
  assert.doesNotMatch(source,/import \{[^}]*RETENTION_DATA_CLASSES[^}]*\} from '\.\.\/packages\/ocs-domain\/src\/retention-policy\.js'/);
  assert.match(source,/function ensureRetentionPolicyUi\(\)[\s\S]*?import\('\.\.\/packages\/ocs-domain\/src\/retention-policy\.js'\)/);
  assert.match(source,/function renderRetentionPolicySettings\(details\)[\s\S]*?Cargando configuración de retención/);
  assert.match(source,/dataset\.retentionUiRetry=''/);
  assert.match(source,/button\.matches\('\[data-retention-ui-retry\]'\)/);
});

test('retention settings explain the actual exclusion reason and never display a null preview count',()=>{
  assert.match(source,/La vista previa de API consulta holds activos de clase completa y muestra el conteo cubierto/);
  assert.match(source,/La aprobación independiente queda ligada a la versión exacta del borrador/);
  assert.match(source,/no activa una política ni autoriza o ejecuta borrados/);
  assert.match(source,/RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS\[dataClass\]/);
  assert.match(source,/retentionPreviewReasonMessage\(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS\[dataClass\]\)/);
  assert.match(source,/preview\.textContent=retentionPreviewStatusMessage\(result,\{apiMode\}\)/);
});

test('Portal delivery retention inventory is explicit, aggregate-only and remains preview-only',()=>{
  assert.match(inventoryView,/aria-label','Portal delivery metadata inventory'/);
  assert.match(inventoryView,/dataset\.portalDeliveryInventory=''/);
  assert.match(inventoryView,/\/v1\/agency\/portal-delivery-retention-inventory\?olderThanDays=30/);
  assert.match(inventoryView,/No muestra mensajes, destinatarios, IDs ni comprobantes/);
  assert.match(inventoryView,/volumen de transiciones, revisiones y challenges vinculados/);
  assert.match(inventoryView,/Estos conteos no declaran elegibilidad para borrar/);
  assert.match(source,/deletionEnabled:false/);
  assert.match(source,/outboxInventoryError/);
  assert.match(source,/button\.matches\('\[data-portal-delivery-inventory\]'\)/);
});

test('audit retention inventory is aggregate-only, tenant API backed, and never presents event details',()=>{
  assert.match(auditInventoryView,/\/v1\/agency\/audit-retention-inventory/);
  assert.match(auditInventoryView,/last_24_hours/);
  assert.match(auditInventoryView,/1_to_30_days/);
  assert.match(auditInventoryView,/31_to_90_days/);
  assert.match(auditInventoryView,/over_90_days/);
  assert.match(auditInventoryView,/resultCounts/);
  assert.match(auditInventoryView,/no incluye eventos, personas, objetos, identificadores ni contenido/);
  assert.match(auditInventoryView,/deletionEnabled:\s*false/);
  assert.match(source,/button\.matches\('\[data-audit-retention-inventory\]'\)/);
  assert.match(source,/auditInventoryError/);
  assert.match(auditInventoryView,/requestId !== state\.auditRequest \|\| !isCurrentActor\(actor\)/);
  assert.match(source,/resetLocalRetentionPolicyContext\(\)[\s\S]*?localRetentionPolicies\.auditRequest\+\+/);
});

test('legacy browser drafts fail closed to the original synthetic Admin when creator metadata is missing',()=>{
  assert.match(source,/function localRetentionDraftAuthorId\(item\)\{return item\?\.updatedBy\|\|item\?\.createdBy\|\|approvalActorIdForDemo\(\{role:'Admin',reviewerMode:false\}\)\}/);
  assert.match(source,/reviewerId===localRetentionDraftAuthorId\(latest\)/);
});

test('retention hold controls support local create, history, confirmed release, and class-wide scope',()=>{
  assert.match(source,/data-retention-hold-form/);
  assert.match(source,/data-retention-hold-events/);
  assert.match(source,/data-retention-hold-release/);
  assert.match(source,/RETENTION_HOLD_DEMO_KEY='ocs\.retention-holds\.browser-demo\.v1'/);
  assert.match(source,/scope:'data_class'/);
  assert.match(source,/window\.confirm\(translatePortalPreviewText\(`¿Liberar el hold de clase completa/);
  assert.match(source,/window\.confirm\(translatePortalPreviewText\(`¿Aprobar únicamente la versión/);
  assert.match(source,/\/v1\/agency\/retention-holds/);
  assert.match(source,/\/events`/);
  assert.match(source,/No se elimina ningún dato/);
  assert.match(source,/Solo bloquea las rutas de eliminación que consultan explícitamente esta clase/);
  assert.match(source,/It blocks only deletion paths that explicitly check this class/);
  assert.match(source,/no significa que todos los procesos de OCS estén conectados a él/);
  assert.match(source,/it does not mean every OCS process is connected to it/);
  assert.match(source,/function retentionHoldDemoAgencyId\(\)\{return staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\}/);
  assert.match(source,/if\(localRetentionPolicies\.actor!==actor\|\|localRetentionPolicies\.browserAgencyId!==agencyId\)/);
  assert.match(source,/data-retention-hold-reset/);
  assert.match(source,/eliminará la clave local completa de holds/);
  assert.match(source,/retentionHoldDemoStorageBlocked\);holdForm\.append/);
});

test('agency retention hold picker excludes platform-scoped classes and explains why',()=>{
  assert.match(source,/RETENTION_AGENCY_HOLDABLE_CLASSES/);
  assert.match(source,/for\(const dataClass of RETENTION_AGENCY_HOLDABLE_CLASSES\)/);
  assert.match(source,/Las clases administradas a nivel de plataforma no se pueden registrar desde una agencia/);
  assert.match(source,/if\(!RETENTION_AGENCY_HOLDABLE_CLASSES\.includes\(dataClass\)\|\|!reference\)/);
});

test('hold picker reports known enforcing flows per class in Spanish and English',()=>{
  assert.match(source,/retentionHoldEnforcementMessage\(classSelect\.value,state\.uiLanguage\)/);
  assert.match(source,/classSelect\.addEventListener\('change',updateHoldEnforcementNote\)/);
  assert.match(holdEnforcementView,/Flujos registrados que consultan este hold/);
  assert.match(holdEnforcementView,/Registered flows that check this hold/);
  assert.match(holdEnforcementView,/Sin flujo de borrado o limpieza registrado que consulte esta clase/);
  assert.match(holdEnforcementView,/No deletion or cleanup flow is registered as checking this class/);
});
