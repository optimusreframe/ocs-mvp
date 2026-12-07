import {canonicalClaimHolderIds} from './claim-holder-set.js';
import { documentContentUploadIntentPath, projectDocumentContentUploadIntent } from './staff-document-content-upload-intent.js';
import { requestJson } from './staff-read-transport.js';
import { readStaffCapabilitiesSnapshot, validateAccessPolicy, validateCapabilities } from './staff-capabilities.js';
import {createStaffImportLifecycleSdk} from './staff-import-lifecycle-sdk.js';
import {createStaffImportDraftSdk} from './staff-import-draft-sdk.js';
import {createStaffImportPreviewSdk} from './staff-import-preview-sdk.js';
import {createStaffImportCenterSdk} from './staff-import-center-sdk.js';
import {createStaffFinanceAnnotationSdk} from './staff-finance-annotation-sdk.js';
import {createStaffFinanceMirrorSdk} from './staff-finance-mirror-sdk.js';
import {createStaffMitigationDocumentSdk} from './staff-mitigation-document-sdk.js';
import {createStaffMitigationRequestSdk} from './staff-mitigation-request-sdk.js';
import {createStaffMitigationShareSdk} from './staff-mitigation-share-sdk.js';
import {createStaffMitigationPartnerSdk} from './staff-mitigation-partner-sdk.js';
import {taskActivityQuery,projectTaskActivityPage} from './task-activity-page.js';
import{createStaffCarrierSdk}from'./staff-carrier-sdk.js';
import {createStaffSignatureSourceSdk} from './staff-signature-source-sdk.js';
import {createStaffSignaturePacketSdk} from './staff-signature-packet-sdk.js';
import {createStaffAutomationScheduleSdk} from './staff-automation-schedule-sdk.js';
import {createStaffApprovalReviewSdk} from './staff-approval-review-sdk.js';
import {projectStaffApprovalProvenance} from './staff-approval-provenance.js';
import {createStaffAutomationProposalSdk} from './staff-automation-proposal-sdk.js';
import {createStaffAutomationPreviewSdk} from './staff-automation-preview-sdk.js';
import{definitionIntentRequest}from'./custom-field-definition-recovery.js';
import{createStaffCustomFieldBackfillSdk}from'./staff-custom-field-backfill-sdk.js';
import {createStaffAutomationSdk} from './staff-automation-sdk.js';
import {createStaffClaimUpdateSdk} from './staff-claim-update-sdk.js';
import {createStaffClaimCommandSdk} from './staff-claim-command-sdk.js';
import {createStaffTeamSdk} from './staff-team-sdk.js';
import {clientUpdateIntentRequest} from './client-update-intent-sdk.js';
import{calendarWriteIntentRequest}from'./calendar-write-intent-sdk.js';
import{taskWriteIntentRequest}from'./task-write-intent-sdk.js';
import{createStaffManualDraftSdk,createStaffManualDraftWriteSdk,prepareStaffManualDraftWrite}from'./staff-manual-draft-sdk.js';
import{createStaffPolicyUploadSdk}from'./staff-policy-upload-sdk.js';
import{policyUploadContentFingerprint}from'./policy-upload-content-fingerprint.js';
import{createStaffClientClaimSdk}from'./staff-client-claim-sdk.js';
import{createStaffClientPolicyholderSdk}from'./staff-client-policyholder-sdk.js';
import{createStaffClientTaskSdk}from'./staff-client-task-sdk.js';
import{createStaffClientMortgageSdk}from'./staff-client-mortgage-sdk.js';
import{createStaffClientAssetSdk}from'./staff-client-asset-sdk.js';
import{projectClaimDocumentReadRecord}from'./claim-document-read-reference.js';
import {customColumnRequestKeys} from './staff-record-custom-columns.js';
import {projectClaimColumnPage} from './staff-claim-custom-columns.js';
import {clientColumnRequestKeys,projectClientColumnPage} from './staff-client-custom-columns.js';
import {projectClientCreateAttempt} from './staff-client-create-recovery.js';
import {customValuesScope,customValuesVersion,customValuesKey,snapshotCustomValues,projectCustomValuePage,projectCustomValueMutation,isCustomValuesPath,customValuesResponse} from './staff-record-custom-values.js';
import { validateStaffClientView } from '../packages/ocs-domain/src/staff-client-views.js';
import { personalClientViewId,personalClientViewKey,personalClientViewVersion,projectPersonalClientView,projectPersonalClientViewPage,projectPersonalClientViewDeletion,projectPersonalClientViewCreationIntent } from './staff-client-view-record.js';
import { validateStaffClaimView } from '../packages/ocs-domain/src/staff-claim-views.js';
import { personalClaimViewId,personalClaimViewKey,personalClaimViewVersion,projectPersonalClaimView,projectPersonalClaimViewPage,projectPersonalClaimViewDeletion,projectPersonalClaimViewCreationIntent } from './staff-claim-view-record.js';
import {taskAssigneeDisplayLabelValid as claimAssigneeDisplayLabelValid} from './task-assignee-reference.js';
import {projectTaskReadRecord} from './task-read-reference.js';
import {projectTaskAssigneeReference,taskAssigneeDisplayLabelValid} from './task-assignee-reference.js';
import {validateTaskChecklistItem,projectTaskChecklistItem,validateTaskChecklistPage} from './task-checklist-page.js';
import { CONFIGURABLE_ROLE_CAPABILITIES } from '../packages/ocs-domain/src/authorization.js';
import { createClientCreateAttemptStore } from './client-create-attempt.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOSS_TYPES = new Set(['water', 'mold', 'wind', 'hurricane', 'fire', 'other']);
const CLAIM_STATUSES = new Set(['open', 'closed']);

function validText(value, max = 200) {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function validIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateClaimListItem(item) {
  return Boolean(item && UUID.test(item.id) && UUID.test(item.clientId)
    && validText(item.clientName) && validText(item.claimNumber, 120) && UUID.test(item.propertyId)
    && (item.policyId === null || UUID.test(item.policyId))
    && Array.isArray(item.policyholderIds) && item.policyholderIds.length <= 10
    && item.policyholderIds.every((id) => UUID.test(id))
    && LOSS_TYPES.has(item.lossType) && /^\d{4}-\d{2}-\d{2}$/.test(item.lossDate)
    && /^[A-Z]{2}$/.test(item.region) && validText(item.stage, 100)
    && CLAIM_STATUSES.has(item.status));
}

function validateClaimPage(body) {
  if (!body || !Array.isArray(body.items) || body.items.length > 25
    || !body.items.every(validateClaimListItem)
    || !(body.nextCursor === null || (validText(body.nextCursor, 500)))) {
    throw new Error('La respuesta de claims no pasó la validación del cliente.');
  }
  return Object.freeze({ items: Object.freeze(body.items.map((item) => Object.freeze({
    id: item.id,
    clientId: item.clientId,
    clientName: item.clientName,
    claimNumber: item.claimNumber,
    propertyId: item.propertyId,
    policyId: item.policyId,
    policyholderIds: Object.freeze([...item.policyholderIds]),
    lossType: item.lossType,
    lossDate: item.lossDate,
    region: item.region,
    stage: item.stage,
    status: item.status,
  }))), nextCursor: body.nextCursor });
}

function validateClaimDetail(item, expectedId, expectedClientId = null) {
  if (!item || item.id !== expectedId || !UUID.test(item.id) || !UUID.test(item.clientId || '')
    || (expectedClientId !== null && item.clientId !== expectedClientId) || !validText(item.clientName)
    || typeof item.propertyLinked !== 'boolean' || !LOSS_TYPES.has(item.lossType)
    || !/^\d{4}-\d{2}-\d{2}$/.test(item.lossDate) || !/^[A-Z]{2}$/.test(item.region)
    || !validText(item.stage, 100) || !CLAIM_STATUSES.has(item.status)
    || !Number.isSafeInteger(item.version) || item.version < 1) {
    throw new Error('El resumen del claim no pasó la validación del cliente.');
  }
  return Object.freeze({
    id: item.id,
    clientId: item.clientId,
    clientName: item.clientName,
    propertyLinked: item.propertyLinked,
    lossType: item.lossType,
    lossDate: item.lossDate,
    region: item.region,
    stage: item.stage,
    status: item.status,
    version: item.version,
  });
}

function calendarCreationIntentKey(claimId,key){
  if(claimId!==null&&!UUID.test(claimId||'')||typeof key!=='string'||key.length<16||key.length>128)throw new TypeError('An explicit agency or Claim and Calendar creation key are required.');
}
function projectCalendarCreationIntent(body,claimId){
  if(!body||Object.keys(body).sort().join(',')!=='claimId,eventId,state'||body.claimId!==claimId||!['unknown','created','cancelled'].includes(body.state)||(body.state==='created'?!UUID.test(body.eventId||''):body.eventId!==null))throw new Error('La cita no pasó la validación del cliente.');
  return Object.freeze({claimId:body.claimId,state:body.state,eventId:body.eventId});
}
function taskCreationIntentKey(claimId,key){
  if(claimId!==null&&!UUID.test(claimId||'')||typeof key!=='string'||key.length<16||key.length>128)throw new TypeError('An explicit agency or Claim and Task creation key are required.');
}
function projectTaskCreationIntent(body,claimId){
  if(!body||Object.keys(body).sort().join(',')!=='claimId,state,taskId'||body.claimId!==claimId||!['unknown','created','cancelled'].includes(body.state)||(body.state==='created'?!UUID.test(body.taskId||''):body.taskId!==null))throw new Error('La respuesta de la tarea no pasó la validación del cliente.');
  return Object.freeze({claimId:body.claimId,state:body.state,taskId:body.taskId});
}
function checklistCreationIntentKey(taskId,key){
  if(!UUID.test(taskId||'')||typeof key!=='string'||key.length<16||key.length>128)throw new TypeError('A valid Task and Checklist creation key are required.');
}
function projectChecklistCreationIntent(body,taskId){
  if(!body||Object.keys(body).sort().join(',')!=='itemId,state,taskId'||body.taskId!==taskId||!['unknown','created','cancelled'].includes(body.state)||(body.state==='created'?!UUID.test(body.itemId||''):body.itemId!==null))throw new Error('La respuesta del checklist no pasó la validación del cliente.');
  return Object.freeze({taskId:body.taskId,state:body.state,itemId:body.itemId});
}

async function requestMutation(fetchImpl, agencyId, path, { method, headers, body, entity = 'claim', signal } = {}) {
  const response = await fetchImpl(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }), 'x-ocs-agency-id': agencyId, ...headers },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  if(isCustomValuesPath(path))return customValuesResponse(response);
  if (response.status === 401) throw Object.assign(new Error('La sesión expiró. Vuelve a iniciar sesión.'), { status: 401 });
  const label = entity === 'mitigation-request' ? 'solicitud de Mitigation' : entity === 'mitigation-share' ? 'acceso de partners' : entity === 'mitigation-partner' ? 'partner' : entity === 'carrier' ? 'aseguradora' : entity === 'automation-rule' ? 'regla de automatización' : entity === 'custom-field-backfill' ? 'propuesta de backfill' : entity === 'portal-request' ? 'solicitud Portal' : entity === 'client-view' ? 'vista de clientes' : entity === 'claim-view' ? 'vista de claims' : entity === 'approval' ? 'propuesta' : entity === 'note' ? 'nota' : entity === 'task' ? 'tarea' : entity === 'calendar' ? 'cita' : entity === 'property' ? 'propiedad' : entity === 'policyholder' ? 'titular de póliza' : entity === 'client' ? 'cliente' : entity === 'mortgage' ? 'hipoteca' : entity === 'document' ? 'documento' : entity === 'custom-field' ? 'campo configurable' : entity === 'role-capability' ? 'permisos de rol' : entity === 'access-policy' ? 'política de acceso' : entity === 'agency-profile' ? 'perfil de agencia' : 'claim';
  const plural = entity === 'mitigation-request' ? 'las solicitudes de Mitigation' : entity === 'mitigation-share' ? 'el acceso de partners' : entity === 'automation-rule' ? 'reglas de automatización' : entity === 'custom-field-backfill' ? 'propuestas de backfill' : entity === 'client-view' ? 'vistas de clientes' : entity === 'claim-view' ? 'vistas de claims' : entity === 'custom-field' ? 'campos configurables' : entity === 'role-capability' ? 'la configuración de roles' : entity === 'policyholder' ? 'titulares de póliza' : entity === 'client' ? 'clientes' : `${label}s`;
  const article = entity === 'mitigation-share' || entity === 'mitigation-partner' || entity === 'custom-field' || entity === 'role-capability' || entity === 'policyholder' || entity === 'client' || entity === 'document' ? 'El' : 'La';
  if (response.status === 403) throw Object.assign(new Error(`Tu rol no tiene permiso para editar ${plural} en esta agencia.`), { status: 403 });
  if (response.status === 404) throw Object.assign(new Error(`${article} ${label} no existe o está fuera del alcance de tu rol.`), { status: 404 });
  if (response.status === 412) throw Object.assign(new Error(`${article} ${label} cambió desde que la abriste. Actualiza y vuelve a intentarlo.`), { status: 412 });
  if(response.status===409&&method==='PATCH'&&entity==='claim'&&path.startsWith('/v1/claims/')&&UUID.test(path.slice('/v1/claims/'.length))){
    const holders=closedClientRelationObject(body,['policyholderIds']);
    let code;
    try{code=response.headers?.get(holders?'x-ocs-claim-holder-conflict':'x-ocs-claim-region-conflict');}catch{}
    if(holders&&code==='LINK_PROTECTED')throw Object.assign(Error('The policyholder link is protected.'),{status:409,code:'CLAIM_HOLDER_LINK_PROTECTED'});
    if(!holders&&['CLAIM_REGION_ASSIGNEE_INACTIVE','CLAIM_REGION_ASSIGNEE_LICENSE_REQUIRED'].includes(code))throw Object.assign(new Error('Claim region requires an assignee eligibility review.'),{status:409,code});
  }
  if (!response.ok) throw Object.assign(new Error(`No se pudo guardar ${article.toLowerCase()} ${label} (HTTP ${response.status}).`), { status: response.status });
  if(path.startsWith('/v1/client-views')){try{return await response.json();}catch{throw new Error('La vista de clientes no pasó la validación del cliente.');}}
  if(path.startsWith('/v1/claim-views')){try{return await response.json();}catch{throw new Error('La vista de claims no pasó la validación del cliente.');}}
  return response.json();
}

const APPROVAL_STATUSES = new Set(['draft', 'pending', 'approved', 'rejected', 'cancelled']);
const APPROVAL_ACTION_TYPES = new Set(['email_draft', 'email_classification', 'client_claim_intake', 'sms_draft', 'call_note', 'document_generation', 'portal_update', 'ai_proposal', 'payment_proposal', 'signature_packet', 'workflow_change']);
function validateApproval(item, expectedId = null) {
  if (!item || !UUID.test(item.id || '') || expectedId && item.id !== expectedId
    || !(item.claimId === null || UUID.test(item.claimId || ''))
    || !APPROVAL_ACTION_TYPES.has(item.actionType) || typeof item.title !== 'string' || !item.title.trim() || item.title.length > 200
    || typeof item.summary !== 'string' || item.summary.length > 2000
    || !item.preview || typeof item.preview !== 'object' || Array.isArray(item.preview)
    || !APPROVAL_STATUSES.has(item.status) || !Number.isSafeInteger(item.version) || item.version < 1
    || !UUID.test(item.createdBy || '') || !(item.decidedBy === null || UUID.test(item.decidedBy || ''))
    || typeof item.decisionNote !== 'string' || item.decisionNote.length > 1000
    || !['createdAt', 'updatedAt'].every((field) => typeof item[field] === 'string' && Number.isFinite(Date.parse(item[field])))
    || !(item.decidedAt === null || typeof item.decidedAt === 'string' && Number.isFinite(Date.parse(item.decidedAt)))) {
    throw new Error('La propuesta no pasó la validación del cliente.');
  }
  const preview = item.preview;
  const previewLimits = { recipientLabel: 200, subject: 200, content: 4000, subjectEs: 200, contentEs: 4000, ctaLabel: 40, ctaPath: 100, details: 2000, documentLabel: item.actionType === 'signature_packet' ? 255 : 200, modelLabel: 100, actionScope: 40, taskPriority: 20, taskDueInDays: 4, automationRuleName: 120, automationEventType: 80, candidateDisplayName: 200, candidateAddressLine1: 200, candidateCity: 100, candidateRegion: 2, candidatePostalCode: 16, candidateLossType: 20, candidateLossDate: 10, mortgageLenderName: 160, mortgageLoanStatus: 20, mortgageEscrowStatus: 20, mortgageLastVerifiedOn: 10 };
  for (const [field, limit] of Object.entries(previewLimits)) {
    if (preview[field] !== undefined && (field==='taskDueInDays'? !Number.isInteger(preview[field])||preview[field]<0||preview[field]>365 : typeof preview[field] !== 'string' || preview[field].length > limit)) {
      throw new Error('El contenido de la propuesta no pasó la validación del cliente.');
    }
  }
  if (preview.ctaPath !== undefined && preview.ctaPath !== '/#portal') throw new Error('El enlace de la propuesta no es válido.');
  if (preview.candidateRegion !== undefined && !/^[A-Z]{2}$/.test(preview.candidateRegion)
    || preview.candidateLossType !== undefined && !['water', 'mold', 'wind', 'hurricane', 'fire', 'other'].includes(preview.candidateLossType)
    || preview.candidateLossDate !== undefined && !validIsoDate(preview.candidateLossDate)
    || preview.mortgageLastVerifiedOn !== undefined && !validIsoDate(preview.mortgageLastVerifiedOn)
    || preview.mortgageLoanStatus !== undefined && !['active', 'paid_off', 'unknown'].includes(preview.mortgageLoanStatus)
    || preview.mortgageEscrowStatus !== undefined && !['escrowed', 'not_escrowed', 'unknown'].includes(preview.mortgageEscrowStatus)) {
    throw new Error('Los campos estructurados de la propuesta no pasaron la validación del cliente.');
  }
  const {preview:originPreview,...origin}=projectStaffApprovalProvenance(item);
  return Object.freeze({ id: item.id, claimId: item.claimId, actionType: item.actionType, title: item.title, summary: item.summary,
    preview: Object.freeze({...Object.fromEntries(Object.keys(previewLimits).filter((key) => typeof preview[key] === 'string'||key==='taskDueInDays'&&Number.isInteger(preview[key])).map((key) => [key, preview[key]])),...originPreview}),...origin,
    status: item.status, version: item.version, createdBy: item.createdBy, decidedBy: item.decidedBy,
    decisionNote: item.decisionNote, createdAt: item.createdAt, updatedAt: item.updatedAt, decidedAt: item.decidedAt });
}
function validateApprovalPage(body) {
  if (!body || !Array.isArray(body.items) || body.items.length > 100 || !(body.nextCursor === null || validText(body.nextCursor, 500))) {
    throw new Error('La lista de propuestas no pasó la validación del cliente.');
  }
  return Object.freeze({ items: Object.freeze(body.items.map((item) => validateApproval(item))), nextCursor: body.nextCursor });
}

const ROLE_CAPABILITY_ROLES = new Set(['adjuster', 'assistant', 'accounting']);
function validateRoleCapabilityItem(item, expectedRole = null) {
  return Boolean(item && ROLE_CAPABILITY_ROLES.has(item.role) && (!expectedRole || item.role === expectedRole)
    && Array.isArray(item.capabilities) && item.capabilities.length <= CONFIGURABLE_ROLE_CAPABILITIES.length
    && item.capabilities.every((capability) => CONFIGURABLE_ROLE_CAPABILITIES.includes(capability))
    && new Set(item.capabilities).size === item.capabilities.length
    && Number.isSafeInteger(item.version) && item.version >= 1
    && typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt)));
}

function projectRoleCapability(item) {
  return Object.freeze({ role: item.role, capabilities: Object.freeze([...item.capabilities]), version: item.version, updatedAt: item.updatedAt });
}

function validateRoleCapabilityPage(body) {
  if (!body || !Array.isArray(body.items) || body.items.length !== 3 || !body.items.every((item) => validateRoleCapabilityItem(item))
    || new Set(body.items.map((item) => item.role)).size !== 3) throw new Error('Las políticas de roles no pasaron la validación del cliente.');
  return Object.freeze({ items: Object.freeze(body.items.map(projectRoleCapability)) });
}

const ACCESS_POLICY_ROLES = new Set(['adjuster', 'assistant']);
const ACCESS_POLICY_VALUES = Object.freeze({
  clientScope: ['assigned_or_created', 'agency_wide'], claimScope: ['assigned_or_created', 'agency_wide'],
  taskScope: ['assigned_or_created', 'agency_wide'], clientContactVisibility: ['visible', 'hidden'],
  mortgageVisibility: ['visible', 'hidden'], documentAccess: ['standard_only', 'all'], noteAccess: ['standard_only', 'all'],
});
function validateAccessPolicyItem(item, expectedRole = null) {
  return Boolean(item && ACCESS_POLICY_ROLES.has(item.role) && (!expectedRole || item.role === expectedRole)
    && ['assigned_or_created', 'agency_wide'].includes(item.clientScope)
    && ['assigned_or_created', 'agency_wide'].includes(item.claimScope)
    && ['assigned_or_created', 'agency_wide'].includes(item.taskScope)
    && ['visible', 'hidden'].includes(item.clientContactVisibility)
    && ['visible', 'hidden'].includes(item.mortgageVisibility)
    && ['standard_only', 'all'].includes(item.documentAccess)
    && ['standard_only', 'all'].includes(item.noteAccess)
    && Number.isSafeInteger(item.version) && item.version >= 1
    && typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt)));
}
function projectAccessPolicy(item) {
  return Object.freeze({ role: item.role, clientScope: item.clientScope, claimScope: item.claimScope, taskScope: item.taskScope,
    clientContactVisibility: item.clientContactVisibility, mortgageVisibility: item.mortgageVisibility,
    documentAccess: item.documentAccess, noteAccess: item.noteAccess, version: item.version, updatedAt: item.updatedAt });
}
function validateAccessPolicyPage(body) {
  if (!body || !Array.isArray(body.items) || body.items.length !== 2 || !body.items.every((item) => validateAccessPolicyItem(item))
    || new Set(body.items.map((item) => item.role)).size !== 2) throw new Error('Las políticas de alcance no pasaron la validación del cliente.');
  return Object.freeze({ items: Object.freeze(body.items.map(projectAccessPolicy)) });
}

const AGENCY_PROFILE_FIELDS = Object.freeze(['legalName', 'contactEmail', 'contactPhone', 'city', 'website', 'licensedStates', 'brandColor']);
function validateAgencyProfileField(field, value) {
  if(field==='displayName')return typeof value==='string'&&Boolean(value.trim())&&value.length<=120&&!/[\u0000-\u001f\u007f]/.test(value);
  if (!AGENCY_PROFILE_FIELDS.includes(field)) return false;
  if (field === 'legalName') return value === null || typeof value === 'string' && value.trim().length > 0 && value.length <= 120;
  if (field === 'contactEmail') return value === null || typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  if (field === 'contactPhone') return value === null || typeof value === 'string' && value.length <= 32 && /^[0-9+(). -]+$/.test(value);
  if (field === 'city') return value === null || typeof value === 'string' && value.trim().length > 0 && value.length <= 100;
  if (field === 'website') return value === null || typeof value === 'string' && value.length <= 2048 && /^https?:\/\//.test(value) && (() => { try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password; } catch { return false; } })();
  if (field === 'licensedStates') return value === null || Array.isArray(value) && value.length >= 1 && value.length <= 25 && value.every((state) => typeof state === 'string' && /^[A-Z]{2}$/.test(state)) && new Set(value).size === value.length;
  return value === null || typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value);
}
function validateAgencySettings(body, expectedAgencyId) {
  const profile = body?.companyProfile;
  if (!body || body.id !== expectedAgencyId || !validText(body.displayName, 120) || !['active', 'suspended'].includes(body.status)
    || !validText(body.timeZone, 64) || !Number.isSafeInteger(body.settingsVersion) || body.settingsVersion < 1
    || !profile || typeof profile !== 'object' || Array.isArray(profile)
    || Object.keys(profile).length !== AGENCY_PROFILE_FIELDS.length || AGENCY_PROFILE_FIELDS.some((field) => !Object.hasOwn(profile, field) || !validateAgencyProfileField(field, profile[field]))) {
    throw new Error('El perfil de agencia no pasó la validación del cliente.');
  }
  return Object.freeze({ id: body.id, displayName: body.displayName, status: body.status, timeZone: body.timeZone,
    settingsVersion: body.settingsVersion, companyProfile: Object.freeze(Object.fromEntries(AGENCY_PROFILE_FIELDS.map((field) => [field,
      field === 'licensedStates' && Array.isArray(profile[field]) ? Object.freeze([...profile[field]]) : profile[field]]))) });
}
const AGENCY_CLOSURE_COUNT_FIELDS=Object.freeze(['activeMemberships','suspendedMemberships','activeClients','openClaims','activeTasks','documents','pendingApprovals','activeRetentionHolds','activePolicyJobs','activeExportJobs','openPortalRequests','openMitigationRequests','pendingImports','openFinanceAnnotations','openSupportAccessGrants','auditEvents','membershipHistory','relationshipHistory','configurationHistory']);
function validateAgencyClosureAssessment(body,expectedAgencyId){
  const requiredReview=['identity_bindings','encrypted_delivery_outbox','external_service_accounts'];
  if(!body||body.agencyId!==expectedAgencyId||!Number.isFinite(Date.parse(body.assessedAt))||body.closureAllowed!==false||body.transitionAvailable!==false||body.externalServices!==false
    ||!body.counts||typeof body.counts!=='object'||Array.isArray(body.counts)||Object.keys(body.counts).length!==AGENCY_CLOSURE_COUNT_FIELDS.length
    ||AGENCY_CLOSURE_COUNT_FIELDS.some(field=>!Number.isSafeInteger(body.counts[field])||body.counts[field]<0)
    ||!Array.isArray(body.manualReviewRequired)||requiredReview.some((item,index)=>body.manualReviewRequired[index]!==item))throw new Error('La evaluación de cierre no pasó la validación del cliente.');
  return Object.freeze({...body,counts:Object.freeze({...body.counts}),manualReviewRequired:Object.freeze([...body.manualReviewRequired])});
}

function validateClientProfile(body, clientId) {
  if (!body || body.id !== clientId || !UUID.test(body.id) || !validText(body.displayName)
    || !validText(body.status, 40) || !Number.isSafeInteger(body.version) || body.version < 1
    || !(body.email === null || (typeof body.email === 'string' && body.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)))
    || !(body.phone === null || (typeof body.phone === 'string' && body.phone.length <= 40))) {
    throw new Error('El perfil del cliente no pasó la validación del cliente.');
  }
  return Object.freeze({ id: body.id, displayName: body.displayName, email: body.email, phone: body.phone, status: body.status, version: body.version });
}

function validateClientListItem(item) {
  return Boolean(item && UUID.test(item.id) && validText(item.displayName, 200)
    && ['active', 'archived'].includes(item.status) && Number.isSafeInteger(item.version) && item.version >= 1
    && (item.email === undefined || item.email === null || typeof item.email === 'string' && item.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email))
    && (item.phone === undefined || item.phone === null || typeof item.phone === 'string' && item.phone.length <= 40)
    && (item.createdAt === undefined || typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))));
}

function validatePolicyholder(item, clientId, allowDeleted = false) {
  return Boolean(item && UUID.test(item.id) && item.clientId === clientId && UUID.test(item.clientId)
    && validText(item.displayName, 200) && (allowDeleted?['active','archived','deleted']:['active','archived']).includes(item.status)
    && Number.isSafeInteger(item.version) && item.version >= 1
    && (item.updatedAt === undefined || typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))));
}

function validateCreatedClaim(body, expected) {
  if (!body || !UUID.test(body.id) || body.clientId !== expected.clientId || body.propertyId !== expected.propertyId
    || !(body.policyId === null || body.policyId === expected.policyId && UUID.test(body.policyId))
    || !Array.isArray(body.policyholderIds) || body.policyholderIds.length !== expected.policyholderIds.length
    || body.policyholderIds.some((id, index) => id !== expected.policyholderIds[index])
    || !LOSS_TYPES.has(body.lossType) || body.lossDate !== expected.lossDate || body.region !== expected.region
    || !validText(body.stage, 100) || body.status !== 'open'
    || !(body.assigneeMembershipId === null || UUID.test(body.assigneeMembershipId))
    || body.assigneeMembershipId !== (expected.assigneeMembershipId ?? null)
    || !Number.isSafeInteger(body.version) || body.version < 1) {
    throw new Error('La respuesta de creación del claim no pasó la validación del cliente.');
  }
  return Object.freeze({ id: body.id, clientId: body.clientId, propertyId: body.propertyId, policyId: body.policyId,
    policyholderIds: Object.freeze([...body.policyholderIds]), lossType: body.lossType, lossDate: body.lossDate,
    region: body.region, stage: body.stage, status: body.status, version: body.version,
    assigneeMembershipId: body.assigneeMembershipId,
    ...(typeof body.createdAt === 'string' && Number.isFinite(Date.parse(body.createdAt)) ? { createdAt: body.createdAt } : {}) });
}

function validDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validCustomValues(value) {
  return value === undefined || Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length <= 50
    && Object.entries(value).every(([key, item]) => /^[a-z][a-z0-9_]{1,47}$/.test(key)
      && (item === null || typeof item === 'boolean' || typeof item === 'number' && Number.isFinite(item)
        || typeof item === 'string' && item.length <= 2000)));
}

function validateCustomField(item, entityType, adminDetails = false) {
  const allowedRoles = ['adjuster', 'assistant', 'accounting'];
  return Boolean(item && UUID.test(item.id) && item.entityType === entityType
    && /^[a-z][a-z0-9_]{1,47}$/.test(item.fieldKey || '') && validText(item.label, 80)
    && ['text', 'number', 'date', 'boolean', 'select'].includes(item.fieldType)
    && Array.isArray(item.options) && item.options.length <= 50
    && item.options.every((option) => validText(option, 80)) && typeof item.required === 'boolean'
    && (!adminDetails || ['internal', 'sensitive', 'restricted'].includes(item.classification))
    && (!adminDetails || Array.isArray(item.readRoles) && item.readRoles.length <= allowedRoles.length
      && item.readRoles.every((role) => allowedRoles.includes(role)) && new Set(item.readRoles).size === item.readRoles.length)
    && (!adminDetails || Array.isArray(item.writeRoles) && item.writeRoles.length <= allowedRoles.length
      && item.writeRoles.every((role) => allowedRoles.includes(role)) && new Set(item.writeRoles).size === item.writeRoles.length)
    && (item.canEdit === undefined || typeof item.canEdit === 'boolean') && Number.isSafeInteger(item.sortOrder) && item.sortOrder >= 0
    && ['active', 'archived'].includes(item.status) && Number.isSafeInteger(item.version) && item.version >= 1
    && (!adminDetails || typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))
      && typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))));
}

function validateCustomFieldPayload(fields, { create = false } = {}) {
  const allowed = ['entityType', 'fieldKey', 'label', 'fieldType', 'options', 'required', 'classification', 'readRoles', 'writeRoles', 'sortOrder', 'status'];
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).some((key) => !allowed.includes(key))) return false;
  if (create && (!['client', 'claim'].includes(fields.entityType) || !/^[a-z][a-z0-9_]{1,47}$/.test(fields.fieldKey || ''))) return false;
  if (!create && Object.hasOwn(fields, 'entityType') || !create && Object.hasOwn(fields, 'fieldKey')) return false;
  if (Object.hasOwn(fields, 'label') && !validText(fields.label.trim(), 80)) return false;
  if (Object.hasOwn(fields, 'fieldType') && !['text', 'number', 'date', 'boolean', 'select'].includes(fields.fieldType)) return false;
  if (Object.hasOwn(fields, 'options') && (!Array.isArray(fields.options) || fields.options.length > 50
    || !fields.options.every((value) => typeof value === 'string' && validText(value.trim(), 80))
    || new Set(fields.options.map((value) => value.trim().toLocaleLowerCase('en-US'))).size !== fields.options.length)) return false;
  if (Object.hasOwn(fields, 'required') && typeof fields.required !== 'boolean') return false;
  if (Object.hasOwn(fields, 'classification') && !['internal', 'sensitive', 'restricted'].includes(fields.classification)) return false;
  for (const roleKey of ['readRoles', 'writeRoles']) if (Object.hasOwn(fields, roleKey)
    && (!Array.isArray(fields[roleKey]) || fields[roleKey].length > 3
      || fields[roleKey].some((role) => !['adjuster', 'assistant', 'accounting'].includes(role))
      || new Set(fields[roleKey]).size !== fields[roleKey].length)) return false;
  if (Array.isArray(fields.writeRoles) && Array.isArray(fields.readRoles)
    && fields.writeRoles.some((role) => !fields.readRoles.includes(role))) return false;
  if (fields.fieldType === 'select' && Object.hasOwn(fields, 'options') && fields.options.length < 1) return false;
  if (fields.fieldType && fields.fieldType !== 'select' && Object.hasOwn(fields, 'options') && fields.options.length) return false;
  if (Object.hasOwn(fields, 'sortOrder') && (!Number.isSafeInteger(fields.sortOrder) || fields.sortOrder < 0 || fields.sortOrder > 10000)) return false;
  if (Object.hasOwn(fields, 'status') && !['active', 'archived'].includes(fields.status)) return false;
  if (create && (!validText(fields.label?.trim(), 80) || !['text', 'number', 'date', 'boolean', 'select'].includes(fields.fieldType))) return false;
  return true;
}

function validateCursorPage(body, itemValidator, projectItem, label, maximum = 100) {
  if (!body || !Array.isArray(body.items) || body.items.length > maximum
    || !body.items.every(itemValidator)
    || !(body.nextCursor === null || validText(body.nextCursor, 500))) {
    throw new Error(`La lista de ${label} no pasó la validación del cliente.`);
  }
  return Object.freeze({ items: Object.freeze(body.items.map((item) => Object.freeze(projectItem(item)))), nextCursor: body.nextCursor });
}

function validateProperty(item, expectedClientId) {
  return Boolean(item && UUID.test(item.id) && item.clientId === expectedClientId && UUID.test(item.clientId)
    && validText(item.addressLine1) && validText(item.city, 100) && /^[A-Z]{2}$/.test(item.region)
    && validText(item.postalCode, 16) && ['active', 'archived'].includes(item.status)
    && Number.isSafeInteger(item.version) && item.version > 0);
}

function validatePolicy(item, expectedClientId) {
  return Boolean(item && UUID.test(item.id) && item.clientId === expectedClientId && UUID.test(item.clientId)
    && UUID.test(item.propertyId) && validText(item.carrierName, 120)
    && /^\d{4}-\d{2}-\d{2}$/.test(item.effectiveDate)
    && (item.expirationDate === null || /^\d{4}-\d{2}-\d{2}$/.test(item.expirationDate))
    && ['active', 'archived'].includes(item.status) && Number.isSafeInteger(item.version) && item.version > 0);
}

function projectClaimPolicy(item){
  return Object.freeze({id:item.id,clientId:item.clientId,propertyId:item.propertyId,carrierName:item.carrierName,effectiveDate:item.effectiveDate,
    expirationDate:item.expirationDate,status:item.status,version:item.version});
}
function projectClaimLink(item,claimId,clientId){
  if(!closedClientRelationObject(item,['id','clientId','propertyId','policyId','version'],['claimNumber','policyholderIds','lossType','lossDate','region','stage','status','assigneeMembershipId','createdAt'])||!UUID.test(claimId)||item.id!==claimId||!UUID.test(item.clientId)||clientId&&item.clientId!==clientId||!UUID.test(item.propertyId)||
    !(item.policyId===null||UUID.test(item.policyId))||!Number.isSafeInteger(item.version)||item.version<1)throw Error('El vínculo del expediente no es válido.');
  return Object.freeze({id:item.id,clientId:item.clientId,propertyId:item.propertyId,policyId:item.policyId,version:item.version});
}

function validateMortgage(item, expectedPropertyId) {
  return Boolean(item && UUID.test(item.id) && item.propertyId === expectedPropertyId && UUID.test(item.propertyId)
    && validText(item.lenderName, 160) && ['active', 'paid_off', 'unknown'].includes(item.loanStatus)
    && ['escrowed', 'not_escrowed', 'unknown'].includes(item.escrowStatus)
    && (item.lastVerifiedOn === null || /^\d{4}-\d{2}-\d{2}$/.test(item.lastVerifiedOn))
    && ['active', 'archived'].includes(item.status) && Number.isSafeInteger(item.version) && item.version > 0);
}

function validateDocument(item, { clientId = null, claimId = null } = {}) {
  const idsValid = item && UUID.test(item.id)
    && (clientId === null || (item.clientId === clientId && UUID.test(item.clientId)))
    && (claimId === null || (item.claimId === claimId && UUID.test(item.claimId)));
  const optionalId = (value) => value === null || UUID.test(value);
  return Boolean(idsValid && (clientId === null || optionalId(item.propertyId) && optionalId(item.policyId) && optionalId(item.claimId))
    && validText(item.documentType, 80) && validText(item.fileName, 255)
    && validText(item.mediaType, 127)
    && (item.byteSize === null || Number.isSafeInteger(item.byteSize) && item.byteSize >= 0)
    && ['internal', 'customer_shareable', 'restricted'].includes(item.classification)
    && ['not_uploaded', 'pending', 'clean', 'rejected'].includes(item.scanStatus)
    && ['metadata_only', 'quarantined', 'available_internal', 'archived'].includes(item.status)
    && ['internal', 'customer'].includes(item.visibility) && Number.isSafeInteger(item.version) && item.version > 0);
}

const POLICY_CANDIDATE_FIELDS = Object.freeze({
  client: Object.freeze({ displayName: 200, email: 254, phone: 40 }),
  property: Object.freeze({ addressLine1: 200, city: 100, region: 2, postalCode: 16 }),
  policy: Object.freeze({ carrierName: 120, policyNumber: 100, effectiveDate: 10, expirationDate: 10 }),
  mortgage: Object.freeze({ lenderName: 160, loanStatus: 24, escrowStatus: 24 }),
  claim: Object.freeze({ lossType: 40, lossDate: 10 }),
});
function validatePolicyCandidates(candidates) {
  if (!candidates || typeof candidates !== 'object' || Array.isArray(candidates)
    || Object.keys(candidates).length > 5 || Object.keys(candidates).some(group => !Object.hasOwn(POLICY_CANDIDATE_FIELDS, group))) return false;
  return Object.entries(candidates).every(([group, fields]) => fields && typeof fields === 'object' && !Array.isArray(fields)
    && Object.entries(fields).every(([name, candidate]) => {
      if (!Object.hasOwn(POLICY_CANDIDATE_FIELDS[group], name) || !candidate || typeof candidate !== 'object' || Array.isArray(candidate)
        || Object.keys(candidate).some(key => !['value', 'confidence', 'sourcePage'].includes(key))
        || typeof candidate.value !== 'string' || !validText(candidate.value.trim(), POLICY_CANDIDATE_FIELDS[group][name])
        || typeof candidate.confidence !== 'number' || !Number.isFinite(candidate.confidence) || candidate.confidence < 0 || candidate.confidence > 1
        || !Number.isInteger(candidate.sourcePage) || candidate.sourcePage < 1 || candidate.sourcePage > 10000) return false;
      const value = candidate.value.trim();
      if (name === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return false;
      if (name === 'region' && !/^[A-Z]{2}$/.test(value)) return false;
      if (name === 'postalCode' && !/^\d{5}(?:-\d{4})?$/.test(value)) return false;
      if (['effectiveDate', 'expirationDate', 'lossDate'].includes(name)) {
        const date = new Date(`${value}T00:00:00.000Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) return false;
      }
      if (name === 'loanStatus' && !['active', 'paid_off', 'unknown'].includes(value)) return false;
      if (name === 'escrowStatus' && !['escrowed', 'not_escrowed', 'unknown'].includes(value)) return false;
      if (group === 'claim' && name === 'lossType' && !LOSS_TYPES.has(value)) return false;
      return true;
    }));
}
function validatePolicyExtractionDraft(item, clientId, documentId) {
  const engineValid = item?.engine === null || Boolean(item?.engine && typeof item.engine === 'object' && !Array.isArray(item.engine)
    && Object.keys(item.engine).length === 3 && ['provider', 'model', 'version'].every(key => Object.hasOwn(item.engine, key))
    && ['openai', 'anthropic'].includes(item.engine.provider)
    && validText(item.engine.model, 101) && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$/.test(item.engine.model)
    && validText(item.engine.version, 101) && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$/.test(item.engine.version));
  return Boolean(item && UUID.test(item.id) && item.clientId === clientId && item.documentId === documentId
    && ['manual_entry', 'automated', 'demo_simulation'].includes(item.sourceMethod) && engineValid
    && (item.sourceMethod === 'manual_entry' || item.sourceMethod === 'demo_simulation' ? item.engine === null : item.engine !== null)
    && validatePolicyCandidates(item.candidates) && Array.isArray(item.acceptedFields) && item.acceptedFields.length <= 30
    && item.acceptedFields.every(value => validText(value, 80))
    && ['draft', 'pending_review', 'approved', 'rejected', 'applied'].includes(item.status)
    && Number.isSafeInteger(item.version) && item.version > 0 && UUID.test(item.createdBy)
    && (item.reviewedBy === null || UUID.test(item.reviewedBy))
    && (item.reviewNote === undefined || item.reviewNote === null || typeof item.reviewNote === 'string' && item.reviewNote.length <= 1000));
}

const CLAIM_DOCUMENT_CANDIDATE_FIELDS = Object.freeze({
  claim: Object.freeze({ lossType: 40, lossDate: 10, damageDescription: 500 }),
  policy: Object.freeze({ carrierName: 120, policyNumber: 100, effectiveDate: 10, expirationDate: 10 }),
  property: Object.freeze({ addressLine1: 200, city: 100, region: 2, postalCode: 16 }),
  mortgage: Object.freeze({ lenderName: 160, loanStatus: 24, escrowStatus: 24 }),
});
const CLAIM_DOCUMENT_GROUPS = Object.freeze({ policy_declaration: ['policy', 'property'], estimate: ['claim', 'property'], invoice: ['claim', 'property'], correspondence: ['claim'], mortgage_statement: ['mortgage', 'property'], other: ['claim'] });
function validateClaimDocumentExtractionCandidates(documentType, candidates) {
  if (!CLAIM_DOCUMENT_GROUPS[documentType] || !candidates || typeof candidates !== 'object' || Array.isArray(candidates)
    || Object.getPrototypeOf(candidates) !== Object.prototype || Object.keys(candidates).length > 4
    || Object.keys(candidates).some(group => !CLAIM_DOCUMENT_GROUPS[documentType].includes(group))) return false;
  let count = 0;
  return Object.entries(candidates).every(([group, values]) => values && typeof values === 'object' && !Array.isArray(values)
    && Object.getPrototypeOf(values) === Object.prototype && Object.keys(values).every(name => {
      const candidate = values[name]; const maxLength = CLAIM_DOCUMENT_CANDIDATE_FIELDS[group]?.[name];
      if (!maxLength || !candidate || typeof candidate !== 'object' || Array.isArray(candidate)
        || Object.getPrototypeOf(candidate) !== Object.prototype || Object.keys(candidate).some(key => !['value', 'confidence', 'sourcePage'].includes(key))
        || !validText(candidate.value?.trim(), maxLength) || !Number.isFinite(candidate.confidence) || candidate.confidence < 0 || candidate.confidence > 1
        || !Number.isInteger(candidate.sourcePage) || candidate.sourcePage < 1 || candidate.sourcePage > 10000) return false;
      const value = candidate.value.trim(); count++;
      if (name === 'lossType' && !LOSS_TYPES.has(value)) return false;
      if (name === 'region' && !/^[A-Z]{2}$/.test(value)) return false;
      if (name === 'postalCode' && !/^\d{5}(?:-\d{4})?$/.test(value)) return false;
      if (['lossDate', 'effectiveDate', 'expirationDate'].includes(name) && !validDateOnly(value)) return false;
      if (name === 'loanStatus' && !['active', 'paid_off', 'unknown'].includes(value)) return false;
      if (name === 'escrowStatus' && !['escrowed', 'not_escrowed', 'unknown'].includes(value)) return false;
      return true;
    })) && count > 0 && count <= 30
    && !(candidates.policy?.effectiveDate && candidates.policy?.expirationDate
      && candidates.policy.expirationDate.value < candidates.policy.effectiveDate.value);
}
function validateClaimDocumentExtractionDraft(item, claimId) {
  return Boolean(item && UUID.test(item.id) && item.claimId === claimId && UUID.test(item.agencyId) && UUID.test(item.documentId)
    && Object.hasOwn(CLAIM_DOCUMENT_GROUPS, item.documentType) && validateClaimDocumentExtractionCandidates(item.documentType, item.candidates)
    && Array.isArray(item.acceptedFields) && item.acceptedFields.length <= 30 && item.acceptedFields.every(value => validText(value, 80))
    && Array.isArray(item.appliedFields) && item.appliedFields.length <= 2 && item.appliedFields.every(value => ['claim.lossType', 'claim.lossDate'].includes(value))
    && (item.appliedBy === null || UUID.test(item.appliedBy))
    && (item.appliedAt === null || typeof item.appliedAt === 'string' && Number.isFinite(Date.parse(item.appliedAt)))
    && typeof item.reviewNote === 'string' && item.reviewNote.length <= 500 && ['draft', 'pending_review', 'approved', 'rejected'].includes(item.status)
    && Number.isSafeInteger(item.version) && item.version > 0 && UUID.test(item.createdBy)
    && (item.reviewedBy === null || UUID.test(item.reviewedBy))
    && (item.reviewedAt === null || typeof item.reviewedAt === 'string' && Number.isFinite(Date.parse(item.reviewedAt)))
    && typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))
    && typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt)));
}

function validateClaimUpdate(body, claimId) {
  if (!body || body.id !== claimId || !UUID.test(body.id) || !LOSS_TYPES.has(body.lossType)
    || !/^\d{4}-\d{2}-\d{2}$/.test(body.lossDate) || !/^[A-Z]{2}$/.test(body.region)
    || !Number.isSafeInteger(body.version) || body.version < 1) {
    throw new Error('La respuesta de actualización no pasó la validación del cliente.');
  }
  return Object.freeze({ id: body.id, lossType: body.lossType, lossDate: body.lossDate, region: body.region, version: body.version });
}

function validateClaimMutation(body,claimId,previousVersion,{assignee=false}={}){
  if(!body||body.id!==claimId||!UUID.test(body.id)||!Number.isSafeInteger(body.version)||body.version<=previousVersion
    ||!validText(body.stage,100)||!CLAIM_STATUSES.has(body.status)
    ||(assignee&&!(body.assigneeMembershipId===null||UUID.test(body.assigneeMembershipId))))throw new Error('La respuesta de la mutación del claim no pasó la validación del cliente.');
  return Object.freeze({id:body.id,stage:body.stage,status:body.status,version:body.version,...(assignee?{assigneeMembershipId:body.assigneeMembershipId}: {})});
}

function taskParentScope(value=null){
  const scope=value===null||typeof value==='string'?{claimId:value,clientId:null}:value;
  if(!scope||typeof scope!=='object'||Array.isArray(scope)||Object.keys(scope).some(key=>!['claimId','clientId'].includes(key)))throw new TypeError('A valid task parent scope is required.');
  const {claimId=null,clientId=null}=scope;
  if((claimId!==null&&!UUID.test(claimId||''))||(clientId!==null&&!UUID.test(clientId||''))||(claimId!==null&&clientId!==null))throw new TypeError('Task parents must be valid and exclusive.');
  return {claimId,clientId};
}
function validateTask(item,parent=null){
  const scope=taskParentScope(parent);
  return Boolean(item&&UUID.test(item.id)&&(item.claimId===null||UUID.test(item.claimId))&&(item.clientId===null||UUID.test(item.clientId))
    &&!(item.claimId!==null&&item.clientId!==null)&&(!scope.claimId||item.claimId===scope.claimId)&&(!scope.clientId||item.clientId===scope.clientId)
    &&validText(item.title,200)&&(item.assigneeMembershipId===null||UUID.test(item.assigneeMembershipId))&&(['open','in_progress','blocked','done','cancelled'].includes(item.status))&&['low','normal','high','urgent'].includes(item.priority)&&typeof item.checklistRequired==='boolean'&&Number.isSafeInteger(item.version)&&item.version>0&&(item.dueAt===null||typeof item.dueAt==='string'&&Number.isFinite(Date.parse(item.dueAt))));
}
function projectTask(item){return {id:item.id,claimId:item.claimId,clientId:item.clientId,title:item.title,assigneeMembershipId:item.assigneeMembershipId,dueAt:item.dueAt,priority:item.priority,status:item.status,checklistRequired:item.checklistRequired,version:item.version};}


function validCalendarCutoff(value){return typeof value==='string'&&/^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value.slice(0,23)+'Z'}
export function validateCalendarReminderBacklogPage(body,{claimId=null,limit=100,cursor=null,asOf=null}={}){
      if(!validCalendarCutoff(body?.asOf)||(asOf!==null&&body.asOf!==asOf))throw new Error('El corte del backlog no pasó la validación del cliente.');
      const page=validateCursorPage(body,item=>validateCalendarEvent(item,claimId??item?.claimId)&&item.eventType==='reminder'&&item.status==='scheduled'&&validCalendarCutoff(item.startsAt)&&item.startsAt<=body.asOf,projectCalendarEvent,'recordatorios pendientes',limit);
      if(cursor&&page.nextCursor===cursor)throw new Error('La página de recordatorios no avanzó.');
      return Object.freeze({...page,asOf:body.asOf});
}
function validateCalendarEvent(item,claimId){return Boolean(item&&UUID.test(item.id)&&item.claimId===claimId&&(item.claimId===null||UUID.test(item.claimId))&&validText(item.title,200)&&typeof item.description==='string'&&item.description.length<=2000&&['appointment','inspection','call','meeting','reminder'].includes(item.eventType)&&typeof item.startsAt==='string'&&Number.isFinite(Date.parse(item.startsAt))&&typeof item.endsAt==='string'&&Number.isFinite(Date.parse(item.endsAt))&&Date.parse(item.endsAt)>Date.parse(item.startsAt)&&typeof item.location==='string'&&item.location.length<=300&&(item.assigneeMembershipId===null||UUID.test(item.assigneeMembershipId))&&['scheduled','completed','cancelled'].includes(item.status)&&Number.isSafeInteger(item.version)&&item.version>0);}
function projectCalendarEvent(item){return {id:item.id,claimId:item.claimId,title:item.title,description:item.description,eventType:item.eventType,startsAt:item.startsAt,endsAt:item.endsAt,location:item.location,assigneeMembershipId:item.assigneeMembershipId,status:item.status,version:item.version};}

function projectPortalWriteIntent(item,claimId,requestId,kind,version){
 const keys=['claimId','requestId','kind','version','state','recordId'];
 if(!item||typeof item!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(item))||Reflect.ownKeys(item).length!==keys.length||keys.some(k=>!Object.hasOwn(item,k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(item,k),'value'))||item.claimId!==claimId||item.requestId!==requestId||item.kind!==kind||item.version!==version||!['unknown','legacy','committed','cancelled'].includes(item.state)||(item.state==='committed'?(!UUID.test(item.recordId||'')||kind==='update'&&item.recordId!==requestId):item.recordId!==null))throw Error('Invalid Portal request write intent response.');
 return Object.freeze(Object.fromEntries(keys.map(k=>[k,item[k]])));
}
function validatePortalWriteIntent(claimId,requestId,kind,version,key){
 if(!UUID.test(claimId||'')||!UUID.test(requestId||'')||!['update','schedule'].includes(kind)||!Number.isSafeInteger(version)||version<1||version>2147483647||!validText(key,128)||key.length<16)throw new TypeError('A current scoped Portal request write intent is required.');
}
function projectPortalRequest(item,claimId,requestId=null){
 const keys=['id','claimId','policyholderId','category','title','body','status','response','version','createdAt','updatedAt'];
 if(!item||typeof item!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(item))||Reflect.ownKeys(item).length!==keys.length||keys.some(k=>!Object.hasOwn(item,k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(item,k),'value')))throw Error('Invalid Portal request response.');
 if(requestId!==null&&item.id!==requestId||item.claimId!==claimId)throw Object.assign(Error('Portal request source changed.'),{status:409,code:'STAFF_PORTAL_REQUEST_SOURCE_CHANGED'});
 if(!UUID.test(item.id||'')||!UUID.test(item.policyholderId||'')||!['general','appointment','documents','other'].includes(item.category)||!['new','in_review','answered','closed'].includes(item.status)||!validText(item.title,160)||!validText(item.body,3000)||typeof item.response!=='string'||item.response.length>2000||!Number.isSafeInteger(item.version)||item.version<1||!['createdAt','updatedAt'].every(k=>typeof item[k]==='string'&&Number.isFinite(Date.parse(item[k]))))throw Error('Invalid Portal request response.');
 return Object.freeze(Object.fromEntries(keys.map(k=>[k,item[k]])));
}

function validateNote(item, claimId) {
  return Boolean(item && UUID.test(item.id) && item.claimId === claimId && UUID.test(item.claimId)
    && validText(item.title, 160) && validText(item.body, 5000)
    && ['internal', 'restricted'].includes(item.classification) && item.visibility === 'internal'
    && ['active', 'archived'].includes(item.status) && Number.isSafeInteger(item.version) && item.version > 0
    && typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))
    && typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt)));
}

function validateNotePage(body, claimId) {
  return validateCursorPage(body, (item) => validateNote(item, claimId), (item) => ({
    id: item.id, claimId: item.claimId, title: item.title, body: item.body,
    classification: item.classification, visibility: item.visibility, status: item.status,
    version: item.version, createdAt: item.createdAt, updatedAt: item.updatedAt,
  }), 'notas', 25);
}

function closedClientRelationObject(value,keys,optional=[]){
 return Boolean(value&&typeof value==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(value))&&keys.every(k=>Object.hasOwn(value,k))&&Reflect.ownKeys(value).every(k=>typeof k==='string'&&[...keys,...optional].includes(k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(value,k),'value')));
}
function clientRelationInput(clientId,options,keys){
 if(!UUID.test(clientId||'')||!closedClientRelationObject(options,[],keys)||Object.hasOwn(options,'cursor')&&options.cursor!==null&&!validText(options.cursor,500))throw new TypeError('A valid client relation scope is required.');
}
function clientRelationPage(body,keys,validate,project,optional=[]){
 if(!closedClientRelationObject(body,['items','nextCursor']))throw Error('Invalid client relation page.');
 return validateCursorPage(body,item=>closedClientRelationObject(item,keys,optional)&&validate(item),project,'registros relacionados de cliente',25);
}

/** Authenticated staff claim workspace. The server remains authoritative for session, tenant, capabilities and claim scope. */
async function noteWriteIntentRequest(fetchImpl,agencyId,claimId,kind,noteId,version,key,cancel){
 if(!UUID.test(claimId||'')||!['create','update'].includes(kind)||kind==='create'&&(noteId!==null||version!==null)||kind==='update'&&(!UUID.test(noteId||'')||!Number.isSafeInteger(version)||version<1||version>2147483647)||typeof key!=='string'||key.length<16||key.length>128)throw TypeError('Invalid Note write intent.');
 const path=`/v1/claims/${encodeURIComponent(claimId)}/note-write-intent`,input={kind,targetId:noteId,version},query=new URLSearchParams({kind});if(noteId)query.set('targetId',noteId);if(version!==null)query.set('version',String(version));
 const body=cancel?await requestMutation(fetchImpl,agencyId,path+'/cancel',{method:'POST',headers:{'idempotency-key':key},body:input,entity:'note'}):await requestJson(fetchImpl,agencyId,path+'?'+query,{'idempotency-key':key});
 const keys=['claimId','kind','targetId','version','state','recordId'];
 if(!body||typeof body!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(body))||Reflect.ownKeys(body).length!==keys.length||keys.some(k=>!Object.hasOwn(body,k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(body,k),'value'))||body.claimId!==claimId||body.kind!==kind||body.targetId!==noteId||body.version!==version||!['unknown','legacy','committed','cancelled'].includes(body.state)||(body.state==='committed'?!UUID.test(body.recordId||'')||kind==='update'&&body.recordId!==noteId:body.recordId!==null))throw Error('Invalid Note write intent response.');
 return Object.freeze(Object.fromEntries(keys.map(k=>[k,body[k]])));
}
export function createStaffClaimsWorkspace({ fetchImpl = globalThis.fetch, agencyId } = {}) {
  if (typeof fetchImpl !== 'function' || !UUID.test(agencyId || '')) throw new TypeError('A fetch function and verified agency ID are required.');
  const clientCreateAttempts=createClientCreateAttemptStore();
  async function readClients({ q = '', status = 'all', sort = 'name_asc', cursor = null, limit = 25, customFieldKeys = null } = {}) {
      if (typeof q !== 'string' || q.length > 100 || (cursor !== null && !validText(cursor, 500))
        || !['all', 'active', 'archived'].includes(status) || !['name_asc', 'name_desc', 'newest'].includes(sort)
        || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Client filters are invalid.');
      const requested=customFieldKeys===null?null:clientColumnRequestKeys(customFieldKeys);
      const query = new URLSearchParams({ limit: String(limit), status, sort });
      if(requested!==null)query.set('customFields',requested.join(','));
      if (q.trim()) query.set('q', q.trim());
      if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/clients?${query}`);
      const project=value=>validateCursorPage(value, validateClientListItem, (item) => ({ id: item.id, displayName: item.displayName,
        email: item.email ?? null, phone: item.phone ?? null, status: item.status, version: item.version,
        ...(item.createdAt ? { createdAt: item.createdAt } : {}) }), 'clientes', limit);
      return requested===null?project(body):projectClientColumnPage(body,requested,project);
  }
  async function listClaims({ cursor = null, q = '', status = '', sort = 'updated_desc', clientId = null, customFieldKeys = null } = {}) {
      if (typeof q !== 'string' || q.length > 100 || (clientId !== null && !UUID.test(clientId || ''))) throw new TypeError('Search text or client filter is invalid.');
      if (!['', 'open', 'closed'].includes(status)) throw new TypeError('Claim status filter is invalid.');
      if (!['updated_desc', 'loss_date_desc', 'loss_date_asc', 'client_asc'].includes(sort)) throw new TypeError('Claim sort order is invalid.');
      const requested=customFieldKeys===null?null:customColumnRequestKeys(customFieldKeys);
      const query = new URLSearchParams({ limit: '25' });
      if(requested!==null)query.set('customFields',requested.join(','));
      if (status) query.set('status', status);
      if (q.trim()) query.set('q', q.trim());
      if (clientId) query.set('clientId', clientId);
      query.set('sort', sort);
      if (cursor) query.set('cursor', cursor);
      const body=await requestJson(fetchImpl, agencyId, `/v1/claims?${query}`);
      return requested===null?validateClaimPage(body):projectClaimColumnPage(body,requested,validateClaimPage);
  }
  return Object.freeze({
    async readAgencyLogoContext(membershipId,{current}={}){const check=()=>{let active=false;try{active=typeof current==='function'&&current()===true;}catch{}if(!active)throw Object.assign(Error('The agency logo context changed.'),{status:409,code:'STAFF_AGENCY_LOGO_CONTEXT_CHANGED'});};check();const {readStaffAgencyLogoContext}=await import('./staff-agency-logo-context.js');check();const result=await readStaffAgencyLogoContext({agencyId,membershipId,current,fetchImpl});check();return result;},
    async agencyProfile({actorId,membershipId,current,writable=()=>false}={}){if(typeof current!=='function'||current()!==true)throw Object.assign(Error('The profile context changed.'),{status:409});const {createStaffAgencyProfileSdk}=await import('./staff-agency-profile-sdk.js');if(current()!==true)throw Object.assign(Error('The profile context changed.'),{status:409});return createStaffAgencyProfileSdk({agencyId,actorId,membershipId,fetchImpl,current,writable,projectProfile:raw=>validateAgencySettings(raw,agencyId),validateFields:fields=>Object.entries(fields).every(([field,value])=>validateAgencyProfileField(field,value))});},
    async agencyLogo({actorId,membershipId,current,writable=()=>false}={}){const check=()=>{let active=false;try{active=typeof current==='function'&&current()===true;}catch{}if(!active)throw Object.assign(Error('The agency logo context changed.'),{status:409,code:'STAFF_AGENCY_LOGO_CONTEXT_CHANGED'});};check();const {createStaffAgencyLogoSdk}=await import('./staff-agency-logo-sdk.js');check();return createStaffAgencyLogoSdk({agencyId,actorId,membershipId,fetchImpl,current,writable});},
    async supportComments({current}){const {createStaffSupportCommentsSdk}=await import('./staff-support-comments-sdk.js');return createStaffSupportCommentsSdk({agencyId,fetchImpl,current});},
    async supportUpdates({current}){const {createStaffSupportUpdateSdk}=await import('./staff-support-update-sdk.js');return createStaffSupportUpdateSdk({agencyId,fetchImpl,current});},
    async documentVersions({current,writable=()=>false}){const check=()=>{if(typeof current!=='function'||current()!==true)throw Object.assign(Error('The document version context changed.'),{status:409,code:'STAFF_DOCUMENT_VERSION_CONTEXT_CHANGED'});};check();if(typeof writable!=='function')throw TypeError('A document write lease is required.');const {createStaffDocumentVersionSdk}=await import('./staff-document-version-sdk.js');check();return createStaffDocumentVersionSdk({agencyId,fetchImpl,current,writable});},
    async documentFamilyReviews({membershipId,current,writable=()=>false}){const check=()=>{let active=false;try{active=typeof current==='function'&&current()===true;}catch{}if(!active)throw Object.assign(Error('The family review context changed.'),{status:409,code:'FAMILY_REVIEW_CONTEXT_CHANGED'});};check();const {createStaffDocumentFamilyReviewSdk}=await import('./staff-document-family-review-sdk.js');check();return createStaffDocumentFamilyReviewSdk({agencyId,membershipId,fetchImpl,current,writable});},
    async documentFamilyConsents({membershipId,current,writable=()=>false}){const check=()=>{let active=false;try{active=typeof current==='function'&&current()===true;}catch{}if(!active)throw Object.assign(Error('The family consent context changed.'),{status:409,code:'FAMILY_CONSENT_CONTEXT_CHANGED'});};check();const {createStaffDocumentFamilyConsentSdk}=await import('./staff-document-family-consent-sdk.js');check();return createStaffDocumentFamilyConsentSdk({agencyId,membershipId,fetchImpl,current,writable});},
    async documentHistory({current}){const check=()=>{if(typeof current!=='function'||current()!==true)throw Object.assign(Error('The document history context changed.'),{status:409,code:'STAFF_DOCUMENT_HISTORY_CONTEXT_CHANGED'});};check();const {createStaffDocumentHistorySdk}=await import('./staff-document-history-sdk.js');check();return createStaffDocumentHistorySdk({agencyId,fetchImpl,current});},
    async documentCreation({current}){const {createStaffDocumentCreationSdk}=await import('./staff-document-creation-sdk.js');return createStaffDocumentCreationSdk({agencyId,fetchImpl,current});},
    async supportCreation({current}){const {createStaffSupportCreationSdk}=await import('./staff-support-creation-sdk.js');return createStaffSupportCreationSdk({agencyId,fetchImpl,current});},
    async supportTickets({current}){const {createStaffSupportSdk}=await import('./staff-support-sdk.js');return createStaffSupportSdk({agencyId,fetchImpl,current});},
    async claimExports({current}){const {createStaffClaimExportsSdk}=await import('./staff-claim-exports-sdk.js');return createStaffClaimExportsSdk({agencyId,fetchImpl,current});},
    signatureSources(){const api=this;return createStaffSignatureSourceSdk({read:path=>requestJson(fetchImpl,agencyId,path),documents:(...args)=>api.readClaimDocuments(...args)});},
    signaturePackets(){return createStaffSignaturePacketSdk({agencyId,read:path=>requestJson(fetchImpl,agencyId,path),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options),projectApproval:validateApproval});},
    approvalReview(){return createStaffApprovalReviewSdk({agencyId,read:path=>requestJson(fetchImpl,agencyId,path),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options),projectApproval:validateApproval});},
    automationProposals(){return createStaffAutomationProposalSdk({agencyId,read:path=>requestJson(fetchImpl,agencyId,path),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options),projectApproval:validateApproval});},
    automationPreviews(){return createStaffAutomationPreviewSdk({agencyId,write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)});},
    mitigationRequests(claimId){return createStaffMitigationRequestSdk({agencyId,claimId,read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)});},
    financeAnnotations(){return createStaffFinanceAnnotationSdk({read:(path,headers,signal)=>requestJson(fetchImpl,agencyId,path,headers,signal),write:(path,options,signal)=>requestMutation(fetchImpl,agencyId,path,{...options,signal})});},
    importLifecycle(){return createStaffImportLifecycleSdk({read:(path,headers,signal)=>requestJson(fetchImpl,agencyId,path,headers,signal),write:(path,options,signal)=>requestMutation(fetchImpl,agencyId,path,{...options,signal})});},
    importDrafts(){return createStaffImportDraftSdk({read:(path,headers,signal)=>requestJson(fetchImpl,agencyId,path,headers,signal),write:(path,options,signal)=>requestMutation(fetchImpl,agencyId,path,{...options,signal})});},
    importPreview(){
      const post=(path,body,signal)=>requestMutation(fetchImpl,agencyId,path,{method:'POST',body,signal});
      return createStaffImportPreviewSdk({preview:(body,signal)=>post('/v1/import-center/preview',body,signal),reconcile:(body,signal)=>post('/v1/import-center/batches/reconcile',body,signal)});
    },
    importCenter(){
      const put=(path,body,signal)=>requestMutation(fetchImpl,agencyId,path,{method:'PUT',body,signal});
      return createStaffImportCenterSdk({
        read:(path,signal,headers={})=>requestJson(fetchImpl,agencyId,path,headers,signal),
        restartGeneration:(version,signal)=>requestMutation(fetchImpl,agencyId,'/v1/import-center/provider-sync-restart-requests',{
          method:'POST', headers:{'if-match':'"'+version+'"'},body:{source:'ClaimWizard',expectedCheckpointVersion:version},signal,
        }),
        writeResolution:put,writeException:put,writeCorrection:put,
        previewProposal:(id,checkpointVersion,signal)=>requestMutation(fetchImpl,agencyId,
          `/v1/import-center/provider-sync-proposals/${id}/preview`,{
            method:'POST', headers:{'if-match':`"${checkpointVersion}"`,'x-ocs-source-version-comparison':'1'}, body:{checkpointVersion}, signal,
          }),
      });
    },
    financeMirror(){return createStaffFinanceMirrorSdk({read:(path,signal,context)=>requestJson(fetchImpl,agencyId,path,context?{'if-ocs-finance-read-context':context}:{},signal)});},
    mitigationDocuments(claimId){return createStaffMitigationDocumentSdk({claimId,read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)});},
    mitigationShares(claimId){return createStaffMitigationShareSdk({agencyId,claimId,read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)});},
    mitigationPartners(){return createStaffMitigationPartnerSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)});},
    automations(){return createStaffAutomationSdk({agencyId,read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)});},
    automationSchedules(){return createStaffAutomationScheduleSdk({agencyId,read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)});},
    async reports(){const {createStaffReportsSdk}=await import('./staff-reports-sdk.js');return createStaffReportsSdk({read:path=>requestJson(fetchImpl,agencyId,path)});},
    async home(){const {createStaffHome}=await import('./staff-home-sdk.js');return createStaffHome({agencyId,fetchImpl});},
    async calendar(){const {createStaffAgencyCalendarSdk}=await import('./staff-agency-calendar-sdk.js');return createStaffAgencyCalendarSdk({read:path=>requestJson(fetchImpl,agencyId,path)});},
    clientClaims(){const api=this;return createStaffClientClaimSdk({api,readFields:async cursor=>{const query=new URLSearchParams({entityType:'claim',status:'active',limit:'100'});if(cursor)query.set('cursor',cursor);const body=await requestJson(fetchImpl,agencyId,'/v1/agency/custom-fields?'+query);return validateCursorPage(body,item=>validateCustomField(item,'claim'),item=>({id:item.id,entityType:item.entityType,fieldKey:item.fieldKey,label:item.label,fieldType:item.fieldType,options:Object.freeze([...item.options]),required:item.required,canEdit:item.canEdit,sortOrder:item.sortOrder,status:item.status,version:item.version}),'Claim fields')},readRecord:id=>requestJson(fetchImpl,agencyId,'/v1/claims/'+encodeURIComponent(id)),readIntent:(c,key)=>requestJson(fetchImpl,agencyId,'/v1/clients/'+encodeURIComponent(c)+'/claim-creation-intent',{'idempotency-key':key}),writeIntent:(c,key)=>requestMutation(fetchImpl,agencyId,'/v1/clients/'+encodeURIComponent(c)+'/claim-creation-intent/cancel',{method:'POST',headers:{'idempotency-key':key},body:{},entity:'claim'})})},
    clientPolicyholders(){const api=this;return createStaffClientPolicyholderSdk({readClient:id=>api.readClient(id),read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)})},
    clientTasks(){const api=this;return createStaffClientTaskSdk({readClient:id=>api.readClient(id),readTask:async id=>projectTask(await api.readTask(id)),readAssignees:(id,options)=>api.readTaskAssignees({claimId:null,clientId:id},options),createTask:async(id,fields,key)=>projectTask(await api.createTask({claimId:null,clientId:id},fields,key)),readIntent:(id,key)=>requestJson(fetchImpl,agencyId,`/v1/clients/${encodeURIComponent(id)}/task-creation-intent`,{'idempotency-key':key}),writeIntent:(id,key)=>requestMutation(fetchImpl,agencyId,`/v1/clients/${encodeURIComponent(id)}/task-creation-intent/cancel`,{method:'POST',headers:{'idempotency-key':key},body:{},entity:'task'})})},
    claimCommands(){return createStaffClaimCommandSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)})},
    claimUpdates(){return createStaffClaimUpdateSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)})},
    agencyTeam(){return createStaffTeamSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)})},
    clientMortgages(){return createStaffClientMortgageSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)})},
    manualDraftWrites(){return createStaffManualDraftWriteSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)})},
    manualDrafts(){return createStaffManualDraftSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)})},
    policyUploads(){return createStaffPolicyUploadSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)})},
    async documentTemplates(){const {createDocumentTemplateWorkspace}=await import('./document-template-workspace.js');return createDocumentTemplateWorkspace({fetchImpl,agencyId});},
    async workflows(){const {createStaffWorkflowSdk}=await import('./staff-workflow-sdk.js');return createStaffWorkflowSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,{...options,entity:'workflow'}),preview:(path,version)=>requestMutation(fetchImpl,agencyId,path,{method:'POST',headers:{'if-match':`\"${version}\"`},body:{},entity:'workflow'})});},
    carriers(){return createStaffCarrierSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)})},
    clientAssets(){return createStaffClientAssetSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)})},
    async sharedViews(entityType){if(!['claim','client'].includes(entityType))throw new TypeError('A Claim or Client shared view entity is required.');const {createStaffSharedViews}=await import('./staff-shared-views-sdk.js');return createStaffSharedViews({agencyId,entityType,fetchImpl});},
    async listPersonalClientViews(){return projectPersonalClientViewPage(await requestJson(fetchImpl,agencyId,'/v1/client-views'));},
    async readPersonalClientView(viewId){const id=personalClientViewId(viewId);return projectPersonalClientView(await requestJson(fetchImpl,agencyId,`/v1/client-views/${encodeURIComponent(id)}`),id);},
    async createPersonalClientView(fields,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const input=validateStaffClientView(fields),key=personalClientViewKey(idempotencyKey);
      return projectPersonalClientView(await requestMutation(fetchImpl,agencyId,'/v1/client-views',{method:'POST',headers:{'idempotency-key':key},body:input,entity:'client-view'}));
    },
    async updatePersonalClientView(viewId,version,fields,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const id=personalClientViewId(viewId),expected=personalClientViewVersion(version),input=validateStaffClientView(fields),key=personalClientViewKey(idempotencyKey);
      return projectPersonalClientView(await requestMutation(fetchImpl,agencyId,`/v1/client-views/${encodeURIComponent(id)}`,{method:'PATCH',headers:{'if-match':`"${expected}"`,'idempotency-key':key},body:input,entity:'client-view'}),id,expected);
    },
    async deletePersonalClientView(viewId,version,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const id=personalClientViewId(viewId),expected=personalClientViewVersion(version),key=personalClientViewKey(idempotencyKey);
      return projectPersonalClientViewDeletion(await requestMutation(fetchImpl,agencyId,`/v1/client-views/${encodeURIComponent(id)}`,{method:'DELETE',headers:{'if-match':`"${expected}"`,'idempotency-key':key},entity:'client-view'}),id,expected);
    },
    async readPersonalClientViewCreationIntent(idempotencyKey){const key=personalClientViewKey(idempotencyKey);return projectPersonalClientViewCreationIntent(await requestJson(fetchImpl,agencyId,'/v1/client-views/creation-intent',{'idempotency-key':key}));},
    async cancelPersonalClientViewCreationIntent(idempotencyKey){const key=personalClientViewKey(idempotencyKey);return projectPersonalClientViewCreationIntent(await requestMutation(fetchImpl,agencyId,'/v1/client-views/creation-intent/cancel',{method:'POST',headers:{'idempotency-key':key},body:{},entity:'client-view'}));},
    async listPersonalClaimViews(){return projectPersonalClaimViewPage(await requestJson(fetchImpl,agencyId,'/v1/claim-views'));},
    async readPersonalClaimView(viewId){const id=personalClaimViewId(viewId);return projectPersonalClaimView(await requestJson(fetchImpl,agencyId,`/v1/claim-views/${encodeURIComponent(id)}`),id);},
    async createPersonalClaimView(fields,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const input=validateStaffClaimView(fields),key=personalClaimViewKey(idempotencyKey);
      return projectPersonalClaimView(await requestMutation(fetchImpl,agencyId,'/v1/claim-views',{method:'POST',headers:{'idempotency-key':key},body:input,entity:'claim-view'}));
    },
    async updatePersonalClaimView(viewId,version,fields,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const id=personalClaimViewId(viewId),expected=personalClaimViewVersion(version),input=validateStaffClaimView(fields),key=personalClaimViewKey(idempotencyKey);
      return projectPersonalClaimView(await requestMutation(fetchImpl,agencyId,`/v1/claim-views/${encodeURIComponent(id)}`,{method:'PATCH',headers:{'if-match':`"${expected}"`,'idempotency-key':key},body:input,entity:'claim-view'}),id);
    },
    async deletePersonalClaimView(viewId,version,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const id=personalClaimViewId(viewId),expected=personalClaimViewVersion(version),key=personalClaimViewKey(idempotencyKey);
      return projectPersonalClaimViewDeletion(await requestMutation(fetchImpl,agencyId,`/v1/claim-views/${encodeURIComponent(id)}`,{method:'DELETE',headers:{'if-match':`"${expected}"`,'idempotency-key':key},entity:'claim-view'}),id);
    },
    async readPersonalClaimViewCreationIntent(idempotencyKey){const key=personalClaimViewKey(idempotencyKey);return projectPersonalClaimViewCreationIntent(await requestJson(fetchImpl,agencyId,'/v1/claim-views/creation-intent',{'idempotency-key':key}));},
    async cancelPersonalClaimViewCreationIntent(idempotencyKey){const key=personalClaimViewKey(idempotencyKey);return projectPersonalClaimViewCreationIntent(await requestMutation(fetchImpl,agencyId,'/v1/claim-views/creation-intent/cancel',{method:'POST',headers:{'idempotency-key':key},body:{},entity:'claim-view'}));},
    list:listClaims,
    async listWithCustomFields(options={},keys=[]){return listClaims({...options,customFieldKeys:keys});},
    async read(claimId, expectedClientId = null) {
      if (!UUID.test(claimId || '') || (expectedClientId !== null && !UUID.test(expectedClientId || ''))) throw new TypeError('A valid claim ID and optional client ID are required.');
      return validateClaimDetail(await requestJson(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/summary`), claimId, expectedClientId);
    },
    async readWorkflow(claimId) {
      if (!UUID.test(claimId || '')) throw new TypeError('A valid claim ID is required.');
      const body=await requestJson(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/workflow`);
      if(!body||body.id!==claimId||!UUID.test(body.workflowId)||!Number.isSafeInteger(body.workflowVersion)||!validText(body.stage,80)||!['open','closed'].includes(body.status)||!Number.isSafeInteger(body.version)||!Array.isArray(body.transitions)||body.transitions.length>50||!body.transitions.every(item=>item&&validText(item.key,80)&&validText(item.from,80)&&validText(item.to,80)&&typeof item.ready==='boolean'&&Array.isArray(item.missingDocumentTypes)&&item.missingDocumentTypes.length<=50&&item.missingDocumentTypes.every(value=>validText(value,80)))) throw new Error('El flujo del claim no pasó la validación del cliente.');
      return Object.freeze({...body,transitions:Object.freeze(body.transitions.map(item=>Object.freeze({...item,missingDocumentTypes:Object.freeze([...item.missingDocumentTypes])})))});
    },
    async readActivity(claimId,cursor=null,{documentId=null}={}){
      if(!UUID.test(claimId||''))throw new TypeError('A valid claim ID is required.');
      if(cursor!==null&&!validText(cursor,500))throw new TypeError('Activity cursor is invalid.');
      if(documentId!==null&&!UUID.test(documentId||''))throw new TypeError('Activity document ID is invalid.');
      const query=new URLSearchParams({limit:'25'});if(cursor)query.set('cursor',cursor);if(documentId)query.set('documentId',documentId);
      const body=await requestJson(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/activity?${query}`);
      if(!body||body.claimId!==claimId)throw new Error('La actividad recibida no pertenece al claim solicitado.');
      return Object.freeze({claimId,...validateCursorPage(body,item=>item&&UUID.test(item.id)&&validText(item.eventType,80)&&validText(item.objectType,80)&&UUID.test(item.objectId)&&validText(item.result,40)&&typeof item.occurredAt==='string'&&Number.isFinite(Date.parse(item.occurredAt))&&(!Object.hasOwn(item,'documentVersion')||item.documentVersion===null||(Number.isSafeInteger(item.documentVersion)&&item.documentVersion>0)),item=>({id:item.id,eventType:item.eventType,objectType:item.objectType,objectId:item.objectId,result:item.result,occurredAt:item.occurredAt,...(Object.hasOwn(item,'documentVersion')?{documentVersion:item.documentVersion}:{})}),'actividad')});
    },
    async readRelationshipHistory(claimId,cursor=null){
      if(!UUID.test(claimId||''))throw new TypeError('A valid claim ID is required.');
      if(cursor!==null&&!validText(cursor,500))throw new TypeError('Relationship history cursor is invalid.');
      const query=new URLSearchParams({limit:'25'});if(cursor)query.set('cursor',cursor);
      const body=await requestJson(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/relationship-history?${query}`);
      if(!body||body.claimId!==claimId)throw new Error('El historial recibido no pertenece al claim solicitado.');
      return Object.freeze({claimId,...validateCursorPage(body,item=>item&&Object.keys(item).sort().join(',')==='changeKind,changedAt,id,nextPolicyId,previousPolicyId,relationType,sourceKey'&&typeof item.id==='string'&&/^[0-9]{1,19}$/.test(item.id)&&['claim_policyholder','claim_policy','email_claim_match','phone_claim_match'].includes(item.relationType)&&(item.relationType==='claim_policyholder'?UUID.test(item.sourceKey):item.relationType==='claim_policy'?UUID.test(item.sourceKey):new RegExp(`^${item.relationType==='email_claim_match'?'email':'phone'}-demo-[a-z0-9-]{1,48}$`).test(item.sourceKey))&&(item.previousPolicyId===null||UUID.test(item.previousPolicyId))&&(item.nextPolicyId===null||UUID.test(item.nextPolicyId))&&(item.relationType==='claim_policy'?(item.sourceKey===(item.nextPolicyId??item.previousPolicyId)&&(item.changeKind==='linked'?item.previousPolicyId===null&&item.nextPolicyId!==null:item.changeKind==='unlinked'?item.previousPolicyId!==null&&item.nextPolicyId===null:item.changeKind==='reassigned'?item.previousPolicyId!==null&&item.nextPolicyId!==null&&item.previousPolicyId!==item.nextPolicyId:false)):item.previousPolicyId===null&&item.nextPolicyId===null)&&['linked','unlinked','associated','cleared','reassigned'].includes(item.changeKind)&&typeof item.changedAt==='string'&&Number.isFinite(Date.parse(item.changedAt)),item=>({id:item.id,relationType:item.relationType,sourceKey:item.sourceKey,previousPolicyId:item.previousPolicyId,nextPolicyId:item.nextPolicyId,changeKind:item.changeKind,changedAt:item.changedAt}),'historial de asociaciones')});
    },
    async restoreRelationship(claimId,historyId,claimVersion,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      if(!UUID.test(claimId||'')||typeof historyId!=='string'||!/^[1-9][0-9]{0,18}$/.test(historyId))throw new TypeError('A valid claim and history item are required.');
      if(!Number.isSafeInteger(claimVersion)||claimVersion<1)throw new TypeError('A current claim version is required.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>128)throw new TypeError('A valid idempotency key is required.');
      const body=await requestMutation(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/relationship-history/${encodeURIComponent(historyId)}/restore`,{method:'POST',headers:{'if-match':`"${claimVersion}"`,'idempotency-key':idempotencyKey},body:{confirmed:true}});
      if(!body||Object.keys(body).sort().join(',')!=='claimId,claimVersion,externalServices,historyId,nextPolicyId,previousPolicyId,relationType,restored,sourceKey'||body.historyId!==historyId||body.claimId!==claimId||!Number.isSafeInteger(body.claimVersion)||body.claimVersion<claimVersion||body.externalServices!==false||typeof body.restored!=='boolean'||!['claim_policyholder','claim_policy','email_claim_match','phone_claim_match'].includes(body.relationType)||(body.relationType==='claim_policyholder'||body.relationType==='claim_policy'?!UUID.test(body.sourceKey):!new RegExp(`^${body.relationType==='email_claim_match'?'email':'phone'}-demo-[a-z0-9-]{1,48}$`).test(body.sourceKey))||!(body.previousPolicyId===null||UUID.test(body.previousPolicyId))||!(body.nextPolicyId===null||UUID.test(body.nextPolicyId))||(body.relationType==='claim_policy'?body.previousPolicyId===body.nextPolicyId:body.previousPolicyId!==null||body.nextPolicyId!==null))throw new Error('La respuesta de restauración no pasó la validación del cliente.');
      return Object.freeze({...body});
    },
    async readAssignees(claimId,{cursor=null}={}){
      if(!UUID.test(claimId||''))throw new TypeError('A valid claim ID is required.');
      if(cursor!==null&&(!validText(cursor,500)))throw new TypeError('Assignee cursor is invalid.');
      const query=new URLSearchParams({limit:'50'});if(cursor)query.set('cursor',cursor);
      const body=await requestJson(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/assignees?${query}`);
      if(!body||body.claimId!==claimId||!(body.assigneeMembershipId===null||UUID.test(body.assigneeMembershipId))||!Array.isArray(body.items)||body.items.length>50||!(body.nextCursor===null||validText(body.nextCursor,500))||!body.items.every(item=>item&&UUID.test(item.membershipId)&&claimAssigneeDisplayLabelValid(item.displayLabel)&&['agency_admin','adjuster','assistant','accounting'].includes(item.role)))throw new Error('La lista de responsables no pasó la validación del cliente.');
      return Object.freeze({assigneeMembershipId:body.assigneeMembershipId,items:Object.freeze(body.items.map(item=>Object.freeze({membershipId:item.membershipId,role:item.role,displayLabel:item.displayLabel}))),nextCursor:body.nextCursor});
    },
    async readEligibleClaimAssignees(region,{cursor=null,limit=50}={}){
      if(!/^[A-Z]{2}$/.test(region||'')||(cursor!==null&&!validText(cursor,500))||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new TypeError('Eligible claim assignee filters are invalid.');
      const query=new URLSearchParams({region,limit:String(limit)});if(cursor)query.set('cursor',cursor);
      const body=await requestJson(fetchImpl,agencyId,`/v1/agency/claim-assignees?${query}`);
      if(!body||body.region!==region||!Array.isArray(body.items)||body.items.length>limit||!(body.nextCursor===null||validText(body.nextCursor,500))||!body.items.every(item=>item&&UUID.test(item.membershipId)&&claimAssigneeDisplayLabelValid(item.displayLabel)&&['agency_admin','adjuster','assistant','accounting'].includes(item.role)))throw new Error('La lista de responsables elegibles no pasó la validación del cliente.');
      return Object.freeze({region:body.region,items:Object.freeze(body.items.map(item=>Object.freeze({membershipId:item.membershipId,role:item.role,displayLabel:item.displayLabel}))),nextCursor:body.nextCursor});
    },
    async assign(claimId,version,assigneeMembershipId,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      if(!UUID.test(claimId||'')||!UUID.test(assigneeMembershipId||''))throw new TypeError('Claim and assignee IDs are required.');
      if(!Number.isSafeInteger(version)||version<1)throw new TypeError('A current claim version is required.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>200)throw new TypeError('A valid idempotency key is required.');
      return validateClaimMutation(await requestMutation(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/assignments`,{method:'POST',headers:{'if-match':`"${version}"`,'idempotency-key':idempotencyKey},body:{assigneeMembershipId}}),claimId,version,{assignee:true});
    },
    async transition(claimId,version,transitionKey,idempotencyKey=globalThis.crypto?.randomUUID?.(),reason){
      if(!UUID.test(claimId||'')||!validText(transitionKey,80))throw new TypeError('Claim and transition are required.');
      if(!Number.isSafeInteger(version)||version<1)throw new TypeError('A current claim version is required.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>200)throw new TypeError('A valid idempotency key is required.');
      if(reason!==undefined&&(typeof reason!=='string'||!reason.trim()||reason.length>500))throw new TypeError('Claim reopening requires a reason of 1 to 500 characters.');
      return validateClaimMutation(await requestMutation(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/transitions`,{method:'POST',headers:{'if-match':`"${version}"`,'idempotency-key':idempotencyKey},body:{transitionKey,...(reason===undefined?{}:{reason})}}),claimId,version);
    },
    async readTasks(claimId=null,{status='',q='',assigneeMembershipId='',sort='updated_desc',cursor=null,limit=25}={}){
      const scope=taskParentScope(claimId);
      if(!['','open','in_progress','blocked','done','cancelled'].includes(status))throw new TypeError('Task status filter is invalid.');
      if(typeof q!=='string'||q.length>100||assigneeMembershipId!==''&&!UUID.test(assigneeMembershipId)||!['updated_desc','title_asc'].includes(sort)||(cursor!==null&&!validText(cursor,500))||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new TypeError('Task search, assignee, sort, cursor or page size is invalid.');
      const query=new URLSearchParams({limit:String(limit)});if(scope.claimId)query.set('claimId',scope.claimId);if(scope.clientId)query.set('clientId',scope.clientId);if(status)query.set('status',status);if(q.trim())query.set('q',q.trim());if(assigneeMembershipId)query.set('assigneeMembershipId',assigneeMembershipId);query.set('sort',sort);if(cursor)query.set('cursor',cursor);
      const body=await requestJson(fetchImpl,agencyId,`/v1/tasks?${query}`);
      return validateCursorPage(body,item=>validateTask(item,scope),item=>projectTaskReadRecord(item,projectTask),'tareas',limit);
    },
    async readTaskActivity(taskId,options={}){
      const {path,limit}=taskActivityQuery(taskId,options);
      return projectTaskActivityPage(await requestJson(fetchImpl,agencyId,path),taskId,limit);
    },
    async readTaskWriteIntent(taskId,input,key,current){return taskWriteIntentRequest(fetchImpl,agencyId,taskId,input,key,current,false)},
    async cancelTaskWriteIntent(taskId,input,key,current){return taskWriteIntentRequest(fetchImpl,agencyId,taskId,input,key,current,true)},
    async readTask(taskId){
      if(!UUID.test(taskId||''))throw new TypeError('A valid task ID is required.');
      const body=await requestJson(fetchImpl,agencyId,`/v1/tasks/${encodeURIComponent(taskId)}`);
      if(!validateTask(body)||body.id!==taskId)throw new Error('La tarea no pasó la validación del cliente.');
      return projectTaskReadRecord(body,projectTask);
    },
    async readTaskAssignees(claimId=null,{cursor=null}={}){
      const scope=taskParentScope(claimId);
      if(cursor!==null&&(!validText(cursor,500)))throw new TypeError('Assignee cursor is invalid.');
      const query=new URLSearchParams({limit:'50'});if(scope.claimId)query.set('claimId',scope.claimId);if(scope.clientId)query.set('clientId',scope.clientId);if(cursor)query.set('cursor',cursor);
      const body=await requestJson(fetchImpl,agencyId,`/v1/tasks/assignees?${query}`);
      if(!body||body.claimId!==scope.claimId||body.clientId!==scope.clientId||!Array.isArray(body.items)||body.items.length>50||!(body.nextCursor===null||validText(body.nextCursor,500))||!body.items.every(item=>item&&UUID.test(item.membershipId)&&validText(item.role,40)&&taskAssigneeDisplayLabelValid(item.displayLabel)))throw new Error('La lista de responsables de tareas no pasó la validación del cliente.');
      return Object.freeze({items:Object.freeze(body.items.map(item=>projectTaskAssigneeReference(item,{requireDisplayLabel:true}))),nextCursor:body.nextCursor});
    },
    async readTaskCreationIntent(claimId,idempotencyKey){
      taskCreationIntentKey(claimId,idempotencyKey);
      return projectTaskCreationIntent(await requestJson(fetchImpl,agencyId,claimId===null?'/v1/tasks/agency-creation-intent':`/v1/tasks/creation-intent?${new URLSearchParams({claimId})}`,{'idempotency-key':idempotencyKey}),claimId);
    },
    async cancelTaskCreationIntent(claimId,idempotencyKey){
      taskCreationIntentKey(claimId,idempotencyKey);
      return projectTaskCreationIntent(await requestMutation(fetchImpl,agencyId,claimId===null?'/v1/tasks/agency-creation-intent/cancel':'/v1/tasks/creation-intent/cancel',{method:'POST',headers:{'idempotency-key':idempotencyKey},body:claimId===null?{}:{claimId},entity:'task'}),claimId);
    },
    async createTask(claimId,fields,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const scope=taskParentScope(claimId);
      if(!fields||typeof fields!=='object'||Array.isArray(fields))throw new TypeError('Claim and task fields are required.');
      if(Object.keys(fields).some(key=>!['title','assigneeMembershipId','dueAt','priority','checklistRequired'].includes(key))||!validText(fields.title?.trim(),200)||!UUID.test(fields.assigneeMembershipId||'')||!(fields.dueAt===null||typeof fields.dueAt==='string'&&Number.isFinite(Date.parse(fields.dueAt)))||!['low','normal','high','urgent'].includes(fields.priority)||typeof fields.checklistRequired!=='boolean')throw new TypeError('Task fields are invalid.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>200)throw new TypeError('A valid idempotency key is required.');
      const body=await requestMutation(fetchImpl,agencyId,'/v1/tasks',{method:'POST',headers:{'idempotency-key':idempotencyKey},body:{...scope,...fields},entity:'task'});
      if(!validateTask(body,scope)||body.claimId!==scope.claimId||body.clientId!==scope.clientId)throw new Error('La respuesta de la tarea no pasó la validación del cliente.');return Object.freeze(projectTask(body));
    },
    async updateTask(claimId,taskId,version,fields,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const scope=taskParentScope(claimId);
      const allowedTaskFields=['title','assigneeMembershipId','dueAt','priority','status','checklistRequired'];
      if(!UUID.test(taskId||'')||!Number.isSafeInteger(version)||version<1||!fields||typeof fields!=='object'||Array.isArray(fields)||!Object.keys(fields).length||Object.keys(fields).some(key=>!allowedTaskFields.includes(key))
        ||Object.hasOwn(fields,'title')&&(typeof fields.title!=='string'||!validText(fields.title.trim(),200))||Object.hasOwn(fields,'assigneeMembershipId')&&!UUID.test(fields.assigneeMembershipId||'')
        ||Object.hasOwn(fields,'dueAt')&&!(fields.dueAt===null||typeof fields.dueAt==='string'&&Number.isFinite(Date.parse(fields.dueAt)))
        ||Object.hasOwn(fields,'priority')&&!['low','normal','high','urgent'].includes(fields.priority)||Object.hasOwn(fields,'status')&&!['open','in_progress','blocked','done','cancelled'].includes(fields.status)
        ||Object.hasOwn(fields,'checklistRequired')&&typeof fields.checklistRequired!=='boolean')throw new TypeError('Task update fields are invalid.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>200)throw new TypeError('A valid idempotency key is required.');
      const body=await requestMutation(fetchImpl,agencyId,`/v1/tasks/${encodeURIComponent(taskId)}`,{method:'PATCH',headers:{'if-match':`"${version}"`,'idempotency-key':idempotencyKey},body:fields,entity:'task'});
      if(!validateTask(body,scope)||body.claimId!==scope.claimId||body.clientId!==scope.clientId||body.id!==taskId||body.version<=version)throw new Error('La respuesta de actualización de tarea no pasó la validación del cliente.');return Object.freeze(projectTask(body));
    },
    async reopenTask(claimId,taskId,version,reason,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const scope=taskParentScope(claimId);
      if(!UUID.test(taskId||'')||!Number.isSafeInteger(version)||version<1||typeof reason!=='string'||!reason.trim()||reason.length>500)throw new TypeError('Task reopening requires a current task version and a reason string.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>128)throw new TypeError('A valid idempotency key is required.');
      const body=await requestMutation(fetchImpl,agencyId,`/v1/tasks/${encodeURIComponent(taskId)}/reopen`,{method:'POST',headers:{'if-match':`"${version}"`,'idempotency-key':idempotencyKey},body:{reason},entity:'task'});
      if(!validateTask(body,scope)||body.claimId!==scope.claimId||body.clientId!==scope.clientId||body.id!==taskId||body.version<=version)throw new Error('La respuesta de reapertura de tarea no pasó la validación del cliente.');return Object.freeze(projectTask(body));
    },
    async readTaskChecklistPage(taskId,{status='active',cursor=null,limit=100}={}){
      if(!UUID.test(taskId||'')||!['active','archived'].includes(status)||(cursor!==null&&!validText(cursor,500))||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new TypeError('Task and bounded checklist page are required.');
      const query=new URLSearchParams({status});if(cursor)query.set('cursor',cursor);if(limit!==100)query.set('limit',String(limit));
      const body=await requestJson(fetchImpl,agencyId,`/v1/tasks/${encodeURIComponent(taskId)}/checklist?${query}`);
      return validateTaskChecklistPage(body,taskId,status,limit);
    },
    async readTaskChecklistItem(taskId,itemId){
      if(!UUID.test(taskId||'')||!UUID.test(itemId||''))throw new TypeError('Task and checklist item are required.');
      const body=await requestJson(fetchImpl,agencyId,`/v1/tasks/${encodeURIComponent(taskId)}/checklist-items/${encodeURIComponent(itemId)}`);
      if(!body||!Number.isSafeInteger(body.taskVersion)||body.taskVersion<1||!validateTaskChecklistItem(body.item,taskId)||body.item.id!==itemId)throw new Error('El paso no pasó la validación del cliente.');
      return Object.freeze({item:Object.freeze(projectTaskChecklistItem(body.item)),taskVersion:body.taskVersion});
    },
    async readTaskChecklist(taskId,{status='active'}={}){
      if(!UUID.test(taskId||'')||!['active','archived'].includes(status))throw new TypeError('Task and checklist status are required.');
      const body=await requestJson(fetchImpl,agencyId,`/v1/tasks/${encodeURIComponent(taskId)}/checklist?status=${status}`),page=validateTaskChecklistPage(body,taskId,status,100);
      if(page.nextCursor)throw new Error('El checklist tiene más páginas. Usa la lectura paginada.');return page.items;
    },
    async readTaskChecklistCreationIntent(taskId,idempotencyKey){
      checklistCreationIntentKey(taskId,idempotencyKey);
      return projectChecklistCreationIntent(await requestJson(fetchImpl,agencyId,`/v1/tasks/${taskId}/checklist-creation-intent`,{'idempotency-key':idempotencyKey}),taskId);
    },
    async cancelTaskChecklistCreationIntent(taskId,idempotencyKey){
      checklistCreationIntentKey(taskId,idempotencyKey);
      return projectChecklistCreationIntent(await requestMutation(fetchImpl,agencyId,`/v1/tasks/${taskId}/checklist-creation-intent/cancel`,{method:'POST',headers:{'idempotency-key':idempotencyKey},body:{},entity:'task'}),taskId);
    },
    async createTaskChecklistItem(taskId,fields,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      if(!UUID.test(taskId||'')||!fields||typeof fields!=='object'||Array.isArray(fields)||Object.keys(fields).some(key=>!['title','isRequired'].includes(key))||!validText(fields.title?.trim(),200)||(fields.isRequired!==undefined&&typeof fields.isRequired!=='boolean'))throw new TypeError('Checklist item fields are invalid.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>200)throw new TypeError('A valid idempotency key is required.');
      const body=await requestMutation(fetchImpl,agencyId,`/v1/tasks/${encodeURIComponent(taskId)}/checklist-items`,{method:'POST',headers:{'idempotency-key':idempotencyKey},body:fields,entity:'task'});
      if(!validateTaskChecklistItem(body,taskId))throw new Error('La respuesta del checklist no pasó la validación del cliente.');return Object.freeze(projectTaskChecklistItem(body));
    },
    async updateTaskChecklistItem(taskId,itemId,version,fields,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const allowed=['title','isRequired','isCompleted','sortOrder','status'];
      if(!UUID.test(taskId||'')||!UUID.test(itemId||'')||!Number.isSafeInteger(version)||version<1||!fields||typeof fields!=='object'||Array.isArray(fields)||!Object.keys(fields).length||Object.keys(fields).some(key=>!allowed.includes(key))||(fields.title!==undefined&&!validText(fields.title.trim(),200))||(fields.isRequired!==undefined&&typeof fields.isRequired!=='boolean')||(fields.isCompleted!==undefined&&typeof fields.isCompleted!=='boolean')||(fields.sortOrder!==undefined&&(!Number.isSafeInteger(fields.sortOrder)||fields.sortOrder<0||fields.sortOrder>10000))||(fields.status!==undefined&&!['active','archived'].includes(fields.status)))throw new TypeError('Checklist item update fields are invalid.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>200)throw new TypeError('A valid idempotency key is required.');
      const body=await requestMutation(fetchImpl,agencyId,`/v1/tasks/${encodeURIComponent(taskId)}/checklist-items/${encodeURIComponent(itemId)}`,{method:'PATCH',headers:{'if-match':`"${version}"`,'idempotency-key':idempotencyKey},body:fields,entity:'task'});
      if(!validateTaskChecklistItem(body,taskId)||body.id!==itemId||body.version<=version)throw new Error('La respuesta de actualización del checklist no pasó la validación del cliente.');return Object.freeze(projectTaskChecklistItem(body));
    },
    async readClaimCalendar(claimId,{from,to,includeTasks=true,eventType=''}={}){
      if(!['','appointment','inspection','call','meeting','reminder'].includes(eventType)||typeof includeTasks!=='boolean'||!UUID.test(claimId||'')||!/^\d{4}-\d{2}-\d{2}$/.test(from||'')||!/^\d{4}-\d{2}-\d{2}$/.test(to||'')||from>=to)throw new TypeError('A claim and valid calendar date range are required.');
      const query=new URLSearchParams({from,to,claimId,limit:'100'}),eventQuery=new URLSearchParams(query);if(eventType)eventQuery.set('eventType',eventType);
      const [taskBody,eventBody]=await Promise.all([includeTasks?requestJson(fetchImpl,agencyId,`/v1/calendar/tasks?${query}`):{items:[],nextCursor:null},requestJson(fetchImpl,agencyId,`/v1/calendar/events?${eventQuery}`)]);
      const tasks=validateCursorPage(taskBody,item=>validateTask(item,claimId),projectTask,'tareas de calendario',100);
      const events=validateCursorPage(eventBody,item=>validateCalendarEvent(item,claimId)&&(!eventType||item.eventType===eventType),projectCalendarEvent,'citas',100);
      return Object.freeze({tasks:tasks.items,taskCursor:tasks.nextCursor,events:events.items,eventCursor:events.nextCursor});
    },
    async readClaimCalendarPage(claimId,{kind,from,to,cursor,eventType=''}={}){
      if(!['','appointment','inspection','call','meeting','reminder'].includes(eventType)||(kind==='tasks'&&eventType)||!UUID.test(claimId||'')||!['tasks','events'].includes(kind)||!/^\d{4}-\d{2}-\d{2}$/.test(from||'')||!/^\d{4}-\d{2}-\d{2}$/.test(to||'')||from>=to||!validText(cursor,500))throw new TypeError('A claim, calendar channel, date range and cursor are required.');
      const query=new URLSearchParams({from,to,claimId,limit:'100',cursor});if(eventType)query.set('eventType',eventType);
      const body=await requestJson(fetchImpl,agencyId,`/v1/calendar/${kind}?${query}`);
      const page=validateCursorPage(body,item=>kind==='tasks'?validateTask(item,claimId):validateCalendarEvent(item,claimId)&&(!eventType||item.eventType===eventType),kind==='tasks'?projectTask:projectCalendarEvent,kind==='tasks'?'tareas de calendario':'citas',100);
      if(page.nextCursor===cursor)throw new Error('La página de calendario no avanzó. Actualiza el calendario.');
      return page;
    },
    async readCalendarReminderBacklog({claimId=null,q='',limit=100,cursor=null,asOf=null}={}){
      if((claimId!==null&&!UUID.test(claimId))||typeof q!=='string'||q.length>100||!Number.isInteger(limit)||limit<1||limit>100||(cursor!==null&&!validText(cursor,500))||(asOf!==null&&!validCalendarCutoff(asOf))||(cursor!==null&&asOf===null))throw new TypeError('A valid reminder backlog scope, cutoff and cursor are required.');
      const query=new URLSearchParams({view:'reminder_backlog',limit:String(limit)});if(claimId)query.set('claimId',claimId);if(q.trim())query.set('q',q.trim());if(cursor)query.set('cursor',cursor);if(asOf)query.set('asOf',asOf);
      const body=await requestJson(fetchImpl,agencyId,`/v1/calendar/events?${query}`);
      return validateCalendarReminderBacklogPage(body,{claimId,limit,cursor,asOf});
    },
    async readCalendarCreationIntent(claimId,idempotencyKey){
      calendarCreationIntentKey(claimId,idempotencyKey);
      return projectCalendarCreationIntent(await requestJson(fetchImpl,agencyId,claimId===null?'/v1/calendar/agency-creation-intent':`/v1/calendar/creation-intent?${new URLSearchParams({claimId})}`,{'idempotency-key':idempotencyKey}),claimId);
    },
    async cancelCalendarCreationIntent(claimId,idempotencyKey){
      calendarCreationIntentKey(claimId,idempotencyKey);
      return projectCalendarCreationIntent(await requestMutation(fetchImpl,agencyId,claimId===null?'/v1/calendar/agency-creation-intent/cancel':'/v1/calendar/creation-intent/cancel',{method:'POST',headers:{'idempotency-key':idempotencyKey},body:claimId===null?{}:{claimId},entity:'calendar'}),claimId);
    },
    async readCalendarEvent(claimId,eventId){
      if(claimId!==null&&!UUID.test(claimId||'')||!UUID.test(eventId||''))throw new TypeError('An explicit agency or Claim and Calendar event are required.');
      const body=await requestJson(fetchImpl,agencyId,`/v1/calendar/events/${encodeURIComponent(eventId)}`);
      if(!validateCalendarEvent(body,claimId)||body.id!==eventId)throw Object.assign(new Error('La cita no pasó la validación del cliente.'),body&&((Object.hasOwn(body,'id')&&body.id!==eventId)||(Object.hasOwn(body,'claimId')&&body.claimId!==claimId))?{status:409,code:'STAFF_CALENDAR_SOURCE_CHANGED'}:{});
      return Object.freeze(projectCalendarEvent(body));
    },
    async createCalendarEvent(claimId,fields,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const allowed=['title','description','eventType','startsAt','endsAt','location'];
      if(claimId!==null&&!UUID.test(claimId||'')||!fields||typeof fields!=='object'||Array.isArray(fields)||Object.keys(fields).some(key=>!allowed.includes(key))||!validText(fields.title?.trim(),200)||typeof fields.startsAt!=='string'||!Number.isFinite(Date.parse(fields.startsAt))||typeof fields.endsAt!=='string'||!Number.isFinite(Date.parse(fields.endsAt))||Date.parse(fields.endsAt)<=Date.parse(fields.startsAt)||!['appointment','inspection','call','meeting','reminder'].includes(fields.eventType)||(fields.description!==undefined&&(typeof fields.description!=='string'||fields.description.length>2000))||(fields.location!==undefined&&(typeof fields.location!=='string'||fields.location.length>300)))throw new TypeError('Calendar event fields are invalid.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>(claimId===null?128:200))throw new TypeError('A valid idempotency key is required.');
      const body=await requestMutation(fetchImpl,agencyId,'/v1/calendar/events',{method:'POST',headers:{'idempotency-key':idempotencyKey},body:{claimId,...fields},entity:'calendar'});
      if(!validateCalendarEvent(body,claimId)||body.version!==1)throw new Error('La cita no pasó la validación del cliente.');return Object.freeze(projectCalendarEvent(body));
    },
    async readCalendarWriteIntent(claimId,eventId,input,key,current){return calendarWriteIntentRequest(fetchImpl,agencyId,eventId,claimId,input,key,current,false)},
    async cancelCalendarWriteIntent(claimId,eventId,input,key,current){return calendarWriteIntentRequest(fetchImpl,agencyId,eventId,claimId,input,key,current,true)},
    async updateCalendarEvent(claimId,eventId,version,fields,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const allowed=['title','description','eventType','startsAt','endsAt','location'];
      const invalidFields=!fields||typeof fields!=='object'||Array.isArray(fields)||!Object.keys(fields).length||Object.keys(fields).some(key=>!allowed.includes(key))
        ||(fields.title!==undefined&&(typeof fields.title!=='string'||!validText(fields.title.trim(),200)))
        ||(fields.description!==undefined&&(typeof fields.description!=='string'||fields.description.length>2000))
        ||(fields.eventType!==undefined&&!['appointment','inspection','call','meeting','reminder'].includes(fields.eventType))
        ||(fields.startsAt!==undefined&&(typeof fields.startsAt!=='string'||!Number.isFinite(Date.parse(fields.startsAt))))
        ||(fields.endsAt!==undefined&&(typeof fields.endsAt!=='string'||!Number.isFinite(Date.parse(fields.endsAt))))
        ||(fields.location!==undefined&&(typeof fields.location!=='string'||fields.location.length>300))
        ||((fields.startsAt!==undefined||fields.endsAt!==undefined)&&(!Number.isFinite(Date.parse(fields.startsAt))||!Number.isFinite(Date.parse(fields.endsAt))||Date.parse(fields.endsAt)<=Date.parse(fields.startsAt)));
      if(claimId!==null&&!UUID.test(claimId||'')||!UUID.test(eventId||'')||!Number.isSafeInteger(version)||version<1||invalidFields)throw new TypeError('Calendar event update fields are invalid.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>(claimId===null?128:200))throw new TypeError('A valid idempotency key is required.');
      const body=await requestMutation(fetchImpl,agencyId,`/v1/calendar/events/${encodeURIComponent(eventId)}`,{method:'PATCH',headers:{'if-match':`"${version}"`,'idempotency-key':idempotencyKey},body:fields,entity:'calendar'});
      if(!validateCalendarEvent(body,claimId)||body.id!==eventId||body.version<=version)throw new Error('La cita actualizada no pasó la validación del cliente.');return Object.freeze(projectCalendarEvent(body));
    },
    async completeCalendarReminder(claimId,eventId,version,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      if(claimId!==null&&!UUID.test(claimId||'')||!UUID.test(eventId||'')||!Number.isSafeInteger(version)||version<1)throw new TypeError('Claim, reminder and version are required.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>(claimId===null?128:200))throw new TypeError('A valid idempotency key is required.');
      const body=await requestMutation(fetchImpl,agencyId,`/v1/calendar/events/${encodeURIComponent(eventId)}`,{method:'PATCH',headers:{'if-match':`"${version}"`,'idempotency-key':idempotencyKey},body:{status:'completed'},entity:'calendar'});
      if(!validateCalendarEvent(body,claimId)||body.id!==eventId||body.version<=version||body.eventType!=='reminder'||body.status!=='completed')throw new Error('El recordatorio completado no pasó la validación del cliente.');return Object.freeze(projectCalendarEvent(body));
    },
    async cancelCalendarEvent(claimId,eventId,version,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      if(claimId!==null&&!UUID.test(claimId||'')||!UUID.test(eventId||'')||!Number.isSafeInteger(version)||version<1)throw new TypeError('Claim, event and version are required.');
      if(typeof idempotencyKey!=='string'||idempotencyKey.length<16||idempotencyKey.length>(claimId===null?128:200))throw new TypeError('A valid idempotency key is required.');
      const body=await requestMutation(fetchImpl,agencyId,`/v1/calendar/events/${encodeURIComponent(eventId)}`,{method:'DELETE',headers:{'if-match':`"${version}"`,'idempotency-key':idempotencyKey},entity:'calendar'});
      if(!validateCalendarEvent(body,claimId)||body.id!==eventId||body.version<=version||body.status!=='cancelled')throw new Error('La cancelación de la cita no pasó la validación del cliente.');return Object.freeze(projectCalendarEvent(body));
    },
    async readClaimDocumentContext(claimId, clientId) {
      if (!UUID.test(claimId || '') || !UUID.test(clientId || '')) throw new TypeError('Valid claim and client IDs are required.');
      const body = await requestJson(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}`);
      if (!body || body.id !== claimId || body.clientId !== clientId || !Number.isSafeInteger(body.version) || body.version < 1 || !Array.isArray(body.policyholderIds) || body.policyholderIds.length > 10 || body.policyholderIds.some(id => !UUID.test(id)) || new Set(body.policyholderIds).size !== body.policyholderIds.length) throw new Error('El contexto documental no pasó la validación del cliente.');
      return Object.freeze({claimId: body.id, clientId: body.clientId, version: body.version, policyholderIds: Object.freeze([...body.policyholderIds])});
    },
    readCapabilitiesSnapshot() {
      return readStaffCapabilitiesSnapshot(fetchImpl, agencyId);
    },
    async capabilities() {
      return validateCapabilities(await requestJson(fetchImpl, agencyId, '/v1/agency/my-capabilities'));
    },
    async listApprovals({ cursor = null, status = '', actionType = '', q = '', limit = 50 } = {}) {
      if (cursor !== null && !validText(cursor, 500)) throw new TypeError('Approval cursor is invalid.');
      if (status && !APPROVAL_STATUSES.has(status)) throw new TypeError('Approval status filter is invalid.');
      if (actionType && !APPROVAL_ACTION_TYPES.has(actionType)) throw new TypeError('Approval type filter is invalid.');
      if (typeof q !== 'string' || q.length > 100 || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Approval search or page size is invalid.');
      const query = new URLSearchParams({ limit: String(limit) });
      if (status) query.set('status', status);
      if (actionType) query.set('actionType', actionType);
      if (q.trim()) query.set('q', q.trim());
      if (cursor) query.set('cursor', cursor);
      return validateApprovalPage(await requestJson(fetchImpl, agencyId, `/v1/approvals?${query}`));
    },
    async listWelcomeApprovals(options = {}) { return this.listApprovals({ ...options, q: options.q ?? 'Welcome', actionType: 'email_draft', limit: 100 }); },
    async readApproval(id) {
      if (!UUID.test(id || '')) throw new TypeError('A valid approval ID is required.');
      return validateApproval(await requestJson(fetchImpl, agencyId, `/v1/approvals/${encodeURIComponent(id)}`), id);
    },
    async updateApproval(id, version, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(id || '') || !Number.isSafeInteger(version) || version < 1 || !fields || typeof fields !== 'object' || Array.isArray(fields)
        || Object.keys(fields).some(key => !['title', 'summary', 'preview'].includes(key))
        || fields.title !== undefined && (typeof fields.title !== 'string' || !fields.title.trim() || fields.title.length > 200)
        || fields.summary !== undefined && (typeof fields.summary !== 'string' || fields.summary.length > 2000)
        || fields.preview !== undefined && (!fields.preview || typeof fields.preview !== 'object' || Array.isArray(fields.preview))
        || typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) {
        throw new TypeError('Approval draft fields are invalid.');
      }
      const body = await requestMutation(fetchImpl, agencyId, `/v1/approvals/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: fields, entity: 'approval' });
      if (body.version <= version) throw new Error('La versión actualizada de la propuesta no es válida.');
      return validateApproval(body, id);
    },
    async updateWelcomeApproval(id, version, fields, key) { return this.updateApproval(id, version, fields, key); },
    async submitApproval(id, version, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(id || '') || !Number.isSafeInteger(version) || version < 1 || typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('Approval submission fields are invalid.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/approvals/${encodeURIComponent(id)}/submit`, { method: 'POST', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: {}, entity: 'approval' });
      if (body.version <= version || body.status !== 'pending') throw new Error('El envío a revisión de la propuesta no pasó la validación.');
      return validateApproval(body, id);
    },
    async submitWelcomeApproval(id, version, key) { return this.submitApproval(id, version, key); },
    async decideApproval(id, version, decision, decisionNote = '', idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(id || '') || !Number.isSafeInteger(version) || version < 1 || !['approve', 'reject'].includes(decision)
        || typeof decisionNote !== 'string' || decisionNote.length > 1000 || typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('Approval decision fields are invalid.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/approvals/${encodeURIComponent(id)}/decision`, { method: 'POST', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: { decision, decisionNote }, entity: 'approval' });
      if (body.version <= version || body.status !== (decision === 'approve' ? 'approved' : 'rejected')) throw new Error('La decisión de la propuesta no pasó la validación.');
      return validateApproval(body, id);
    },
    async cancelApproval(id, version, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(id || '') || !Number.isSafeInteger(version) || version < 1 || typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('Approval cancellation fields are invalid.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/approvals/${encodeURIComponent(id)}/cancel`, { method: 'POST', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: {}, entity: 'approval' });
      if (body.version <= version || body.status !== 'cancelled') throw new Error('La cancelación de la propuesta no pasó la validación.');
      return validateApproval(body, id);
    },
    async decideWelcomeApproval(id, version, decision, note = '', key) { return this.decideApproval(id, version, decision, note, key); },
    async readRoleCapabilities() {
      return validateRoleCapabilityPage(await requestJson(fetchImpl, agencyId, '/v1/agency/role-capabilities'));
    },
    async readAgencyProfile() {
      return validateAgencySettings(await requestJson(fetchImpl, agencyId, '/v1/agency'), agencyId);
    },
    async readAgencyClosureAssessment(){
      return validateAgencyClosureAssessment(await requestJson(fetchImpl,agencyId,'/v1/agency/closure-assessment'),agencyId);
    },
    async updateAgencyProfile(version, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!Number.isSafeInteger(version) || version < 1 || !fields || typeof fields !== 'object' || Array.isArray(fields)
        || !Object.keys(fields).length || Object.entries(fields).some(([field, value]) => !validateAgencyProfileField(field, value))) {
        throw new TypeError('Agency profile update fields are invalid.');
      }
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, '/v1/agency/company-profile', {
        method: 'PATCH', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: fields, entity: 'agency-profile',
      });
      const updated = validateAgencySettings(body, agencyId);
      if (updated.settingsVersion < version) throw new Error('La versión de configuración de agencia no avanzó.');
      return updated;
    },
    async updateRoleCapabilities(role, version, capabilities, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!ROLE_CAPABILITY_ROLES.has(role) || !Number.isSafeInteger(version) || version < 1
        || !Array.isArray(capabilities) || capabilities.length > CONFIGURABLE_ROLE_CAPABILITIES.length
        || capabilities.some((capability) => !CONFIGURABLE_ROLE_CAPABILITIES.includes(capability))
        || new Set(capabilities).size !== capabilities.length) throw new TypeError('Role capability update fields are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/agency/role-capabilities/${role}`, {
        method: 'PATCH', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: { capabilities }, entity: 'role-capability',
      });
      if (!validateRoleCapabilityItem(body, role) || body.version < version) throw new Error('La política de permisos actualizada no pasó la validación del cliente.');
      return projectRoleCapability(body);
    },
    async readRoleCapabilityHistory(role, { cursor = null, limit = 25 } = {}) {
      if (!ROLE_CAPABILITY_ROLES.has(role) || (cursor !== null && !validText(cursor, 500)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        throw new TypeError('Role capability history filters are invalid.');
      }
      const query = new URLSearchParams({ limit: String(limit) });
      if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/agency/role-capabilities/${role}/history?${query}`);
      if (!body || body.role !== role || !Array.isArray(body.items) || body.items.length > limit
        || !body.items.every((item) => validateRoleCapabilityItem(item, role))
        || !(body.nextCursor === null || validText(body.nextCursor, 500))) throw new Error('El historial de permisos no pasó la validación del cliente.');
      return Object.freeze({ role, items: Object.freeze(body.items.map(projectRoleCapability)), nextCursor: body.nextCursor });
    },
    async restoreRoleCapabilityHistory(role, historyVersion, currentVersion, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!ROLE_CAPABILITY_ROLES.has(role) || !Number.isSafeInteger(historyVersion) || historyVersion < 1
        || !Number.isSafeInteger(currentVersion) || currentVersion < 1) throw new TypeError('Role capability restore versions are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/agency/role-capabilities/${role}/history/${historyVersion}/restore`, {
        method: 'POST', headers: { 'if-match': `"${currentVersion}"`, 'idempotency-key': idempotencyKey }, body: { confirmed: true }, entity: 'role-capability',
      });
      if (!body || body.restoredFromVersion !== historyVersion || !validateRoleCapabilityItem(body.policy, role)
        || body.policy.version < currentVersion) throw new Error('La restauración de permisos no pasó la validación del cliente.');
      return Object.freeze({ restoredFromVersion: body.restoredFromVersion, policy: projectRoleCapability(body.policy) });
    },
    async readAccessPolicies() {
      return validateAccessPolicyPage(await requestJson(fetchImpl, agencyId, '/v1/agency/access-policies'));
    },
    async updateAccessPolicy(role, version, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      const allowed = ['clientScope', 'claimScope', 'taskScope', 'clientContactVisibility', 'mortgageVisibility', 'documentAccess', 'noteAccess'];
      if (!ACCESS_POLICY_ROLES.has(role) || !Number.isSafeInteger(version) || version < 1 || !fields || typeof fields !== 'object'
        || Array.isArray(fields) || !Object.keys(fields).length || Object.keys(fields).some((key) => !allowed.includes(key))) {
        throw new TypeError('Access policy update fields are invalid.');
      }
      if (Object.entries(fields).some(([key, value]) => !ACCESS_POLICY_VALUES[key]?.includes(value))) throw new TypeError('Access policy update values are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/agency/access-policies/${role}`, {
        method: 'PATCH', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: fields, entity: 'access-policy',
      });
      if (!validateAccessPolicyItem(body, role) || body.version < version) throw new Error('La política de acceso actualizada no pasó la validación del cliente.');
      return projectAccessPolicy(body);
    },
    async readAccessPolicyHistory(role, { cursor = null, limit = 25 } = {}) {
      if (!ACCESS_POLICY_ROLES.has(role) || (cursor !== null && !validText(cursor, 500)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        throw new TypeError('Access policy history filters are invalid.');
      }
      const query = new URLSearchParams({ limit: String(limit) });
      if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/agency/access-policies/${role}/history?${query}`);
      if (!body || body.role !== role || !Array.isArray(body.items) || body.items.length > limit
        || !body.items.every((item) => validateAccessPolicyItem(item, role))
        || !(body.nextCursor === null || validText(body.nextCursor, 500))) throw new Error('El historial de políticas no pasó la validación del cliente.');
      return Object.freeze({ role, items: Object.freeze(body.items.map(projectAccessPolicy)), nextCursor: body.nextCursor });
    },
    async restoreAccessPolicyHistory(role, historyVersion, currentVersion, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!ACCESS_POLICY_ROLES.has(role) || !Number.isSafeInteger(historyVersion) || historyVersion < 1
        || !Number.isSafeInteger(currentVersion) || currentVersion < 1) throw new TypeError('Access policy restore versions are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/agency/access-policies/${role}/history/${historyVersion}/restore`, {
        method: 'POST', headers: { 'if-match': `"${currentVersion}"`, 'idempotency-key': idempotencyKey }, body: { confirmed: true }, entity: 'access-policy',
      });
      if (!body || body.restoredFromVersion !== historyVersion || !validateAccessPolicyItem(body.policy, role)
        || body.policy.version < currentVersion) throw new Error('La restauración de la política de acceso no pasó la validación del cliente.');
      return Object.freeze({ restoredFromVersion: body.restoredFromVersion, policy: projectAccessPolicy(body.policy) });
    },
    async accessPolicy() {
      return validateAccessPolicy(await requestJson(fetchImpl, agencyId, '/v1/agency/my-capabilities'));
    },
    readClients,
    async readClientsWithCustomFields(options={},keys=[]){return readClients({...options,customFieldKeys:keys});},

    async readClientUpdateIntent(clientId,input,key,current){return clientUpdateIntentRequest(fetchImpl,agencyId,clientId,input,key,current,false)},
    async cancelClientUpdateIntent(clientId,input,key,current){return clientUpdateIntentRequest(fetchImpl,agencyId,clientId,input,key,current,true)},
    async readClientCreateAttempt(idempotencyKey){
      const key=customValuesKey(idempotencyKey);try{return projectClientCreateAttempt(await requestJson(fetchImpl,agencyId,'/v1/clients/create-attempt',{'idempotency-key':key}));}catch(error){throw Object.assign(Error('No se pudo comprobar la confirmación del alta.'),Number.isInteger(error.status)?{status:error.status}:{});}
    },
    async cancelClientCreateAttempt(idempotencyKey){
      const key=customValuesKey(idempotencyKey);try{return projectClientCreateAttempt(await requestMutation(fetchImpl,agencyId,'/v1/clients/create-attempt/cancel',{method:'POST',headers:{'idempotency-key':key},body:{},entity:'client'}),true);}catch(error){throw Object.assign(Error('No se pudo proteger el intento de alta.'),Number.isInteger(error.status)?{status:error.status}:{});}
    },
    async createClient(fields, idempotencyKey) {
      const allowed = ['displayName', 'email', 'phone', 'customValues'];
      if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).some((key) => !allowed.includes(key))
        || !validText(fields.displayName?.trim(), 200)
        || !(fields.email === undefined || fields.email === null || typeof fields.email === 'string' && fields.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.trim()))
        || !(fields.phone === undefined || fields.phone === null || typeof fields.phone === 'string' && fields.phone.length <= 40)
        || !validCustomValues(fields.customValues)) throw new TypeError('Client creation fields are invalid.');
      const payload = { displayName: fields.displayName.trim(), email: fields.email?.trim() || null, phone: fields.phone?.trim() || null, ...(fields.customValues && Object.keys(fields.customValues).length ? { customValues: fields.customValues } : {}) };
      const managedAttempt=idempotencyKey===undefined;
      const key=managedAttempt?clientCreateAttempts.get(payload):idempotencyKey;
      if (typeof key !== 'string' || key.length < 16 || key.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, '/v1/clients', {
        method: 'POST', headers: { 'idempotency-key': key }, body: payload, entity: 'client',
      });
      if (!validateClientListItem(body) || body.displayName !== payload.displayName || body.status !== 'active') {
        throw new Error('La respuesta de creación del cliente no pasó la validación del cliente.');
      }
      if(managedAttempt)clientCreateAttempts.clear(payload);
      return Object.freeze({ id: body.id, displayName: body.displayName, email: body.email ?? null, phone: body.phone ?? null, status: body.status, version: body.version, ...(body.createdAt ? { createdAt: body.createdAt } : {}) });
    },
    async readClientNotes(clientId,options={}){
      clientRelationInput(clientId,options,['cursor','status','classification','q']);const {cursor=null,status='active',classification='',q=''}=options;
      if(!['active','archived'].includes(status)||!['','internal','restricted'].includes(classification)||typeof q!=='string'||q.length>100)throw new TypeError('Invalid client note filters.');
      const query=new URLSearchParams({limit:'25',status});if(cursor)query.set('cursor',cursor);if(classification)query.set('classification',classification);if(q.trim())query.set('q',q.trim());
      const body=await requestJson(fetchImpl,agencyId,`/v1/clients/${encodeURIComponent(clientId)}/notes?${query}`),keys=['id','claimId','title','body','classification','visibility','status','version','createdAt','updatedAt'];
      return clientRelationPage(body,keys,item=>validateNote(item,item.claimId),item=>Object.fromEntries(keys.map(k=>[k,item[k]])));
    },
    async readClientMortgages(clientId,options={}){
      clientRelationInput(clientId,options,['cursor','status']);const {cursor=null,status='active'}=options;if(!['active','archived'].includes(status))throw new TypeError('Invalid client mortgage status.');
      const query=new URLSearchParams({limit:'25',status});if(cursor)query.set('cursor',cursor);
      const body=await requestJson(fetchImpl,agencyId,`/v1/clients/${encodeURIComponent(clientId)}/mortgages?${query}`),keys=['id','propertyId','lenderName','loanStatus','escrowStatus','lastVerifiedOn','status','version','createdAt','updatedAt'];
      return clientRelationPage(body,keys,item=>validateMortgage(item,item.propertyId)&&['createdAt','updatedAt'].every(k=>typeof item[k]==='string'&&Number.isFinite(Date.parse(item[k])))&&(!Object.hasOwn(item,'propertyAddress')||typeof item.propertyAddress==='string'&&item.propertyAddress.length<=500),item=>({...Object.fromEntries(keys.map(k=>[k,item[k]])),propertyAddress:item.propertyAddress??null}),['propertyAddress']);
    },
    async readClientActivity(clientId,options={}){
      clientRelationInput(clientId,options,['cursor']);const query=new URLSearchParams({limit:'25'});if(options.cursor)query.set('cursor',options.cursor);
      const body=await requestJson(fetchImpl,agencyId,`/v1/clients/${encodeURIComponent(clientId)}/activity?${query}`),keys=['id','eventType','objectType','objectId','result','claimId','occurredAt'];
      return clientRelationPage(body,keys,item=>[item.id,item.objectId,item.claimId].every(v=>UUID.test(v||''))&&validText(item.eventType,100)&&['claim','task','document','claim_note','calendar_event'].includes(item.objectType)&&['success','denied','failure'].includes(item.result)&&typeof item.occurredAt==='string'&&Number.isFinite(Date.parse(item.occurredAt)),item=>Object.fromEntries(keys.map(k=>[k,item[k]])));
    },
    async readClient(clientId) {
      if (!UUID.test(clientId || '')) throw new TypeError('A valid client ID is required.');
      return validateClientProfile(await requestJson(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}`), clientId);
    },
    async createLocalContactVerificationChallenge(clientId, channel, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(clientId || '') || !['email', 'sms'].includes(channel)) throw new TypeError('A valid client and contact channel are required.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 128) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/contact-verification-challenges`, {
        method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: { channel }, entity: 'client',
      });
      if (!body || !UUID.test(body.id || '') || body.channel !== channel
        || !['pending', 'simulated', 'expired', 'locked', 'invalidated'].includes(body.status)
        || body.mode !== 'simulated' || body.externalServices !== false
        || typeof body.expiresAt !== 'string' || !Number.isFinite(Date.parse(body.expiresAt))
        || !(body.demoCode === null || typeof body.demoCode === 'string' && /^[0-9]{6}$/.test(body.demoCode))) throw new Error('La respuesta del desafío local no pasó la validación del cliente.');
      return Object.freeze({ id: body.id, channel: body.channel, status: body.status, mode: body.mode,
        externalServices: false, expiresAt: body.expiresAt, demoCode: body.demoCode });
    },
    async verifyLocalContactChallenge(clientId, challengeId, code) {
      if (!UUID.test(clientId || '') || !UUID.test(challengeId || '') || typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) throw new TypeError('A valid challenge and six-digit code are required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/contact-verification-challenges/${encodeURIComponent(challengeId)}/verify`, {
        method: 'POST', headers: {}, body: { code }, entity: 'client',
      });
      if (!body || body.challengeId !== challengeId || !['simulated', 'pending', 'expired', 'locked', 'invalidated', 'unavailable'].includes(body.outcome)
        || !(body.channel === null || ['email', 'sms'].includes(body.channel)) || body.verified !== false || body.externalServices !== false) throw new Error('La respuesta de verificación local no pasó la validación del cliente.');
      return Object.freeze({ challengeId: body.challengeId, outcome: body.outcome, channel: body.channel, verified: false, externalServices: false });
    },
    async createProperty(fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      const allowed = ['clientId', 'addressLine1', 'city', 'region', 'postalCode'];
      if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).some((key) => !allowed.includes(key))
        || !UUID.test(fields.clientId || '') || !validText(fields.addressLine1?.trim(), 200)
        || !validText(fields.city?.trim(), 100) || !/^[A-Z]{2}$/.test(fields.region || '')
        || !validText(fields.postalCode?.trim(), 16)) throw new TypeError('Property creation fields are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const payload = { clientId: fields.clientId, addressLine1: fields.addressLine1.trim(), city: fields.city.trim(), region: fields.region, postalCode: fields.postalCode.trim() };
      const body = await requestMutation(fetchImpl, agencyId, '/v1/properties', {
        method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: payload, entity: 'property',
      });
      if (!validateProperty(body, payload.clientId) || body.addressLine1 !== payload.addressLine1 || body.city !== payload.city
        || body.region !== payload.region || body.postalCode !== payload.postalCode || body.status !== 'active') {
        throw new Error('La respuesta de creación de propiedad no pasó la validación del cliente.');
      }
      return Object.freeze({ id: body.id, clientId: body.clientId, addressLine1: body.addressLine1, city: body.city, region: body.region, postalCode: body.postalCode, status: body.status, version: body.version });
    },
    async createPolicyholder(clientId, displayName, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(clientId || '') || !validText(displayName?.trim(), 200)) throw new TypeError('Policyholder creation fields are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const payload = { displayName: displayName.trim() };
      const body = await requestMutation(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/policyholders`, {
        method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: payload, entity: 'policyholder',
      });
      if (!validatePolicyholder(body, clientId) || body.displayName !== payload.displayName || body.status !== 'active') {
        throw new Error('La respuesta de creación del titular no pasó la validación del cliente.');
      }
      return Object.freeze({ id: body.id, clientId: body.clientId, displayName: body.displayName, status: body.status, version: body.version, ...(body.updatedAt ? { updatedAt: body.updatedAt } : {}) });
    },
    async readPolicyholders(clientId, { status = 'active', cursor = null, limit = 50 } = {}) {
      if (!UUID.test(clientId || '') || !['active', 'archived', 'deleted'].includes(status)
        || (cursor !== null && !validText(cursor, 500)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        throw new TypeError('Policyholder filters are invalid.');
      }
      const query = new URLSearchParams({ status, limit: String(limit) });
      if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/policyholders?${query}`);
      return validateCursorPage(body, (item) => validatePolicyholder(item, clientId, status==='deleted') && (status!=='deleted'||item.status==='deleted'), (item) => ({ id: item.id,
        clientId: item.clientId, displayName: item.displayName, status: item.status, version: item.version,
        ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}) }), 'titulares de póliza', limit);
    },
    async readCustomFieldValues(entityType,entityId){const scope=customValuesScope(entityType,entityId);return projectCustomValuePage(await requestJson(fetchImpl,agencyId,scope.path),scope);},
    async updateCustomFieldValues(entityType,entityId,version,values,idempotencyKey=globalThis.crypto?.randomUUID?.()){
      const scope=customValuesScope(entityType,entityId),expected=customValuesVersion(version),input=snapshotCustomValues(values),key=customValuesKey(idempotencyKey);
      return projectCustomValueMutation(await requestMutation(fetchImpl,agencyId,scope.path,{method:'PATCH',headers:{'if-match':`"${expected}"`,'idempotency-key':key},body:{values:input}}),scope,expected,Object.keys(input));
    },
    async readCustomFields(entityType = 'claim') {
      if (!['client', 'claim'].includes(entityType)) throw new TypeError('Custom field entity type is invalid.');
      const body = await requestJson(fetchImpl, agencyId, `/v1/agency/custom-fields?entityType=${entityType}&status=active&limit=100`);
      if (!body || !Array.isArray(body.items) || body.items.length > 100 || !body.items.every((item) => validateCustomField(item, entityType))) {
        throw new Error('Los campos configurables no pasaron la validación del cliente.');
      }
      return Object.freeze(body.items.map((item) => Object.freeze({ id: item.id, entityType: item.entityType,
        fieldKey: item.fieldKey, label: item.label, fieldType: item.fieldType, options: Object.freeze([...item.options]),
        required: item.required, canEdit: item.canEdit, sortOrder: item.sortOrder, status: item.status, version: item.version })));
    },
    async listCustomFields(entityType = 'claim', { status = 'active', q = '', cursor = null, limit = 50 } = {}) {
      if (!['client', 'claim'].includes(entityType) || !['active', 'archived'].includes(status)
        || typeof q !== 'string' || q.trim().length > 100 || (cursor !== null && !validText(cursor, 500))
        || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Custom field filters are invalid.');
      const query = new URLSearchParams({ entityType, status, limit: String(limit) });
      if (q.trim()) query.set('q', q.trim());
      if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/agency/custom-fields?${query}`);
      return validateCursorPage(body, (item) => validateCustomField(item, entityType, true), (item) => ({
        id: item.id, entityType: item.entityType, fieldKey: item.fieldKey, label: item.label,
        fieldType: item.fieldType, options: [...item.options], required: item.required,
        classification: item.classification, readRoles: [...item.readRoles], writeRoles: [...item.writeRoles],
        canEdit: item.canEdit ?? true, sortOrder: item.sortOrder, status: item.status, version: item.version,
        createdAt: item.createdAt, updatedAt: item.updatedAt,
      }), 'campos configurables', limit);
    },
    async getCustomField(fieldId, entityType, status = 'active') {
      if (!UUID.test(fieldId || '') || !['client', 'claim'].includes(entityType) || !['active', 'archived'].includes(status)) {
        throw new TypeError('Custom field identity is invalid.');
      }
      const query = new URLSearchParams({ entityType, status });
      const body = await requestJson(fetchImpl, agencyId, `/v1/agency/custom-fields/${encodeURIComponent(fieldId)}?${query}`);
      if (!validateCustomField(body, entityType, true) || body.id !== fieldId || body.status !== status) {
        throw new Error('La definición del campo no pasó la validación del cliente.');
      }
      return Object.freeze({ ...body, options: Object.freeze([...body.options]), readRoles: Object.freeze([...body.readRoles]), writeRoles: Object.freeze([...body.writeRoles]) });
    },
    customFieldBackfills(){return createStaffCustomFieldBackfillSdk({read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers),write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)});},
    async customFieldDefinitionIntent(input){return definitionIntentRequest(input,{read:(path,headers)=>requestJson(fetchImpl,agencyId,path,headers)});},
    async cancelCustomFieldDefinitionIntent(input){return definitionIntentRequest(input,{cancel:true,write:(path,options)=>requestMutation(fetchImpl,agencyId,path,options)});},
    async createCustomField(fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!validateCustomFieldPayload(fields, { create: true })) throw new TypeError('Custom field creation fields are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const payload = { entityType: fields.entityType, fieldKey: fields.fieldKey, label: fields.label.trim(), fieldType: fields.fieldType,
        options: (fields.options || []).map((value) => value.trim()), required: Boolean(fields.required),
        classification: fields.classification || 'internal', readRoles: fields.readRoles || [], writeRoles: fields.writeRoles || [], sortOrder: fields.sortOrder ?? 0 };
      const body = await requestMutation(fetchImpl, agencyId, '/v1/agency/custom-fields', {
        method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: payload, entity: 'custom-field',
      });
      if (!validateCustomField(body, payload.entityType, true) || body.fieldKey !== payload.fieldKey || body.label !== payload.label
        || body.fieldType !== payload.fieldType || body.status !== 'active') throw new Error('La respuesta al crear el campo no pasó la validación del cliente.');
      return Object.freeze({ ...body, options: Object.freeze([...body.options]), readRoles: Object.freeze([...body.readRoles]), writeRoles: Object.freeze([...body.writeRoles]) });
    },
    async updateCustomField(fieldId, entityType, version, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(fieldId || '') || !['client', 'claim'].includes(entityType) || !Number.isSafeInteger(version) || version < 1
        || !validateCustomFieldPayload(fields) || !Object.keys(fields).length) throw new TypeError('Custom field update fields are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const payload = { ...fields };
      if (typeof payload.label === 'string') payload.label = payload.label.trim();
      if (Array.isArray(payload.options)) payload.options = payload.options.map((value) => value.trim());
      const body = await requestMutation(fetchImpl, agencyId, `/v1/agency/custom-fields/${encodeURIComponent(fieldId)}`, {
        method: 'PATCH', headers: { 'content-type': 'application/merge-patch+json', 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: payload, entity: 'custom-field',
      });
      if (!validateCustomField(body, entityType, true) || body.id !== fieldId || body.version < version) throw new Error('La respuesta al actualizar el campo no pasó la validación del cliente.');
      return Object.freeze({ ...body, options: Object.freeze([...body.options]), readRoles: Object.freeze([...body.readRoles]), writeRoles: Object.freeze([...body.writeRoles]) });
    },
    async createClaim(fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      const allowed = ['clientId', 'propertyId', 'policyId', 'policyholderIds', 'lossType', 'lossDate', 'region', 'customValues', 'assigneeMembershipId'];
      if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).some((key) => !allowed.includes(key))
        || !UUID.test(fields.clientId || '') || !UUID.test(fields.propertyId || '')
        || !(fields.policyId === undefined || fields.policyId === null || UUID.test(fields.policyId))
        || !Array.isArray(fields.policyholderIds) || fields.policyholderIds.length < 1 || fields.policyholderIds.length > 10
        || fields.policyholderIds.some((id) => !UUID.test(id)) || new Set(fields.policyholderIds).size !== fields.policyholderIds.length
        || !LOSS_TYPES.has(fields.lossType) || !validDateOnly(fields.lossDate) || !/^[A-Z]{2}$/.test(fields.region || '')
        || !(fields.assigneeMembershipId === undefined || UUID.test(fields.assigneeMembershipId))
        || !validCustomValues(fields.customValues)) throw new TypeError('Claim creation fields are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const payload = { ...fields, policyId: fields.policyId ?? null };
      const body = await requestMutation(fetchImpl, agencyId, '/v1/claims', {
        method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: payload,
      });
      return validateCreatedClaim(body, payload);
    },
    async readProperties(clientId, cursor = null, options = {}) {
      clientRelationInput(clientId,options,['status','limit']);if(cursor!==null&&!validText(cursor,500))throw new TypeError('Invalid relation cursor.');const {status,limit=100}=options;if(status!==undefined&&!['active','archived'].includes(status)||!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid relation status or limit.');
      if (!UUID.test(clientId || '')) throw new TypeError('A valid client ID is required.');
      const query = new URLSearchParams({ clientId, limit: String(limit) }); if (cursor) query.set('cursor', cursor);if(status!==undefined)query.set('status',status);
      const body = await requestJson(fetchImpl, agencyId, `/v1/properties?${query}`);
      return validateCursorPage(body, (item) => validateProperty(item, clientId), (item) => ({ id: item.id, clientId: item.clientId, addressLine1: item.addressLine1, city: item.city, region: item.region, postalCode: item.postalCode, status: item.status, version: item.version }), 'propiedades');
    },
    async readClaimPolicyLink(claimId,clientId){
      if(!UUID.test(claimId)||!UUID.test(clientId))throw TypeError('Claim and client IDs are required.');
      return projectClaimLink(await requestJson(fetchImpl,agencyId,'/v1/claims/'+claimId),claimId,clientId);
    },
    async readPolicies(clientId,cursor=null,options={}){
      clientRelationInput(clientId,options,['status','limit','propertyId']);
      const {status,limit=100,propertyId}=options;
      if(cursor!==null&&!validText(cursor,500)||status!==undefined&&!['active','archived'].includes(status)||!Number.isInteger(limit)||limit<1||limit>100||
        propertyId!==undefined&&!UUID.test(propertyId))throw TypeError('Invalid policy page filters.');
      const query=new URLSearchParams({clientId,limit:String(limit)});if(cursor)query.set('cursor',cursor);
      if(status!==undefined)query.set('status',status);if(propertyId!==undefined)query.set('propertyId',propertyId);
      const body=await requestJson(fetchImpl,agencyId,'/v1/policies?'+query);
      return validateCursorPage(body,item=>validatePolicy(item,clientId)&&(propertyId===undefined||item.propertyId===propertyId&&(!status||item.status===status)),projectClaimPolicy,'pólizas',limit);
    },
    async readMortgages(propertyId, { status = 'active', cursor = null, limit = 50 } = {}) {
      if (!UUID.test(propertyId || '')) throw new TypeError('A valid property ID is required.');
      if (!['active', 'archived'].includes(status) || (cursor !== null && !validText(cursor, 500)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Mortgage filters are invalid.');
      const query = new URLSearchParams({ status, limit: String(limit) }); if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/properties/${encodeURIComponent(propertyId)}/mortgages?${query}`);
      return validateCursorPage(body, (item) => validateMortgage(item, propertyId), (item) => ({ id: item.id, propertyId: item.propertyId, lenderName: item.lenderName, loanStatus: item.loanStatus, escrowStatus: item.escrowStatus, lastVerifiedOn: item.lastVerifiedOn, status: item.status, version: item.version }), 'hipotecas', limit);
    },
    async createMortgage(propertyId, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(propertyId || '') || !fields || typeof fields !== 'object' || Array.isArray(fields)
        || Object.keys(fields).some((key) => !['lenderName', 'loanStatus', 'escrowStatus', 'lastVerifiedOn'].includes(key))
        || !validText(fields.lenderName?.trim(), 160)
        || !(fields.loanStatus === undefined || ['active', 'paid_off', 'unknown'].includes(fields.loanStatus))
        || !(fields.escrowStatus === undefined || ['escrowed', 'not_escrowed', 'unknown'].includes(fields.escrowStatus))
        || !(fields.lastVerifiedOn === undefined || fields.lastVerifiedOn === null || validDateOnly(fields.lastVerifiedOn))) throw new TypeError('Mortgage creation fields are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const payload = { lenderName: fields.lenderName.trim(), loanStatus: fields.loanStatus ?? 'unknown', escrowStatus: fields.escrowStatus ?? 'unknown', lastVerifiedOn: fields.lastVerifiedOn ?? null };
      const body = await requestMutation(fetchImpl, agencyId, `/v1/properties/${encodeURIComponent(propertyId)}/mortgages`, { method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: payload, entity: 'mortgage' });
      if (!validateMortgage(body, propertyId) || body.lenderName !== payload.lenderName || body.status !== 'active') throw new Error('La respuesta de creación de hipoteca no pasó la validación del cliente.');
      return Object.freeze({ id: body.id, propertyId: body.propertyId, lenderName: body.lenderName, loanStatus: body.loanStatus, escrowStatus: body.escrowStatus, lastVerifiedOn: body.lastVerifiedOn, status: body.status, version: body.version });
    },
    async updateMortgage(propertyId, mortgageId, version, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(propertyId || '') || !UUID.test(mortgageId || '') || !Number.isSafeInteger(version) || version < 1
        || !fields || typeof fields !== 'object' || Array.isArray(fields) || !Object.keys(fields).length
        || Object.keys(fields).some((key) => !['lenderName', 'loanStatus', 'escrowStatus', 'lastVerifiedOn', 'status'].includes(key))
        || (Object.hasOwn(fields, 'lenderName') && !validText(fields.lenderName?.trim(), 160))
        || (Object.hasOwn(fields, 'loanStatus') && !['active', 'paid_off', 'unknown'].includes(fields.loanStatus))
        || (Object.hasOwn(fields, 'escrowStatus') && !['escrowed', 'not_escrowed', 'unknown'].includes(fields.escrowStatus))
        || (Object.hasOwn(fields, 'lastVerifiedOn') && !(fields.lastVerifiedOn === null || validDateOnly(fields.lastVerifiedOn)))
        || (Object.hasOwn(fields, 'status') && !['active', 'archived'].includes(fields.status))) throw new TypeError('Mortgage update fields are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const payload = { ...fields, ...(Object.hasOwn(fields, 'lenderName') ? { lenderName: fields.lenderName.trim() } : {}) };
      const body = await requestMutation(fetchImpl, agencyId, `/v1/properties/${encodeURIComponent(propertyId)}/mortgages/${encodeURIComponent(mortgageId)}`, { method: 'PATCH', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: payload, entity: 'mortgage' });
      if (!validateMortgage(body, propertyId) || body.id !== mortgageId || body.version <= version) throw new Error('La respuesta de actualización de hipoteca no pasó la validación del cliente.');
      return Object.freeze({ id: body.id, propertyId: body.propertyId, lenderName: body.lenderName, loanStatus: body.loanStatus, escrowStatus: body.escrowStatus, lastVerifiedOn: body.lastVerifiedOn, status: body.status, version: body.version });
    },
    async readPolicyDocuments(clientId, cursor = null) {
      if (!UUID.test(clientId || '')) throw new TypeError('A valid client ID is required.');
      const query = new URLSearchParams({ limit: '100' }); if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/policy-documents?${query}`);
      return validateCursorPage(body, (item) => validateDocument(item, { clientId }), (item) => ({ id: item.id, clientId: item.clientId, propertyId: item.propertyId, policyId: item.policyId, claimId: item.claimId, documentType: item.documentType, fileName: item.fileName, mediaType: item.mediaType, byteSize: item.byteSize, classification: item.classification, scanStatus: item.scanStatus, status: item.status, visibility: item.visibility, version: item.version }), 'documentos de póliza');
    },
    async readPolicyDocument(clientId,documentId,current=()=>true){
      if(!UUID.test(clientId||'')||!UUID.test(documentId||'')||typeof current!=='function')throw TypeError('Invalid policy source scope.');
      const check=()=>{if(!current())throw Object.assign(Error('Policy source context changed.'),{status:409})};check();
      const row=await requestJson(fetchImpl,agencyId,`/v1/clients/${encodeURIComponent(clientId)}/policy-documents/${encodeURIComponent(documentId)}`);check();
      if(!validateDocument(row,{clientId})||row.id!==documentId||row.documentType!=='policy_source')throw Error('Invalid policy source result.');
      return Object.freeze({id:row.id,clientId:row.clientId,propertyId:row.propertyId,policyId:row.policyId,claimId:row.claimId,documentType:row.documentType,fileName:row.fileName,mediaType:row.mediaType,byteSize:row.byteSize,classification:row.classification,scanStatus:row.scanStatus,status:row.status,visibility:row.visibility,version:row.version,visibilityRevision:row.visibilityRevision});
    },
    async uploadPolicyDocument(clientId, file, { policyId = null, idempotencyKey = globalThis.crypto?.randomUUID?.(), current = () => true, authorize = null, prepare = null } = {}) {
      if (!UUID.test(clientId || '') || (policyId !== null && !UUID.test(policyId || ''))) throw new TypeError('A valid client and optional policy ID are required.');
      if (!file || typeof file.name !== 'string' || !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)
        || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 10 * 1024 * 1024
        || typeof file.arrayBuffer !== 'function') throw new TypeError('Policy file must be a PDF, JPEG, or PNG up to 10 MiB.');
      const fileName = file.name.trim();
      if (!fileName || fileName.length > 255 || /[\\/\u0000-\u001f\u007f]/.test(fileName)) throw new TypeError('Policy filename is invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      if(typeof current!=='function'||authorize!==null&&typeof authorize!=='function'||prepare!==null&&typeof prepare!=='function')throw new TypeError('A valid upload owner proof is required.');
      let dispatched=false;const check=()=>{if(current()!==true)throw Object.assign(new Error('El contexto de la carga cambió. Verifica los documentos actuales antes de volver a cargar.'),{status:409,policyUploadDispatched:dispatched})};
      check();const mediaType=file.type,byteSize=file.size;
      const bytes=await file.arrayBuffer();check();
      if(!(bytes instanceof ArrayBuffer)||bytes.byteLength!==byteSize)throw new TypeError('Policy bytes do not match the selected file size.');
      if(authorize&&await authorize()!==true){check();throw Object.assign(new Error('Upload authority could not be verified.'),{status:403,policyUploadDispatched:false})}check();
      if(prepare){const contentFingerprint=await policyUploadContentFingerprint(bytes);check();if(await prepare(Object.freeze({clientId,policyId,fileName,mediaType,byteSize,contentFingerprint}))!==true){check();throw Object.assign(Error('Policy upload could not retain its recovery marker.'),{status:409,policyUploadDispatched:false})}check()}
      const headers = { accept: 'application/json', 'content-type': 'application/octet-stream', 'x-ocs-agency-id': agencyId,
        'x-ocs-file-name': fileName, 'x-ocs-file-media-type': mediaType, 'idempotency-key': idempotencyKey };
      if (policyId) headers['x-ocs-policy-id'] = policyId;
      dispatched=true;const response = await fetchImpl(`/v1/clients/${encodeURIComponent(clientId)}/policy-documents/upload`, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers, body: bytes,
      });
      check();let body = null;
      try { body = await response.json(); } catch { /* handled by the response error below */ }
      check();if (!response.ok) {
        const error = new Error(typeof body?.error === 'string' ? body.error : `No se pudo cargar el documento (HTTP ${response.status}).`);
        error.status = response.status; throw error;
      }
      if (!validateDocument(body, { clientId }) || body.documentType !== 'policy_source' || body.fileName !== fileName
        || body.mediaType !== mediaType || body.byteSize !== byteSize || body.policyId !== policyId || body.claimId !== null
        || body.classification !== 'internal' || body.visibility !== 'internal'
        || body.status !== 'quarantined' || body.scanStatus !== 'pending') throw new Error('La respuesta de carga no pasó la validación segura del cliente.');
      return Object.freeze({ id: body.id, clientId: body.clientId, propertyId: body.propertyId, policyId: body.policyId,
        claimId: body.claimId, documentType: body.documentType, fileName: body.fileName, mediaType: body.mediaType,
        byteSize: body.byteSize, classification: body.classification, scanStatus: body.scanStatus,
        status: body.status, visibility: body.visibility, version: body.version });
    },
    async readPolicyExtractionDrafts(clientId, documentId, { status = null, cursor = null, limit = 100 } = {}) {
      if (!UUID.test(clientId || '') || !UUID.test(documentId || '') || (status !== null && !['draft', 'pending_review', 'approved', 'rejected', 'applied'].includes(status))
        || !Number.isInteger(limit) || limit < 1 || limit > 100 || (cursor !== null && !validText(cursor, 500))) throw new TypeError('Policy extraction draft filters are invalid.');
      const query = new URLSearchParams({ limit: String(limit) }); if (status) query.set('status', status); if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/policy-documents/${encodeURIComponent(documentId)}/extraction-drafts?${query}`);
      return validateCursorPage(body, item => validatePolicyExtractionDraft(item, clientId, documentId), item => ({
        id: item.id, clientId: item.clientId, documentId: item.documentId, sourceMethod: item.sourceMethod, engine: item.engine, candidates: item.candidates,
        acceptedFields: Object.freeze([...item.acceptedFields]), reviewNote: item.reviewNote ?? '', status: item.status,
        version: item.version, createdBy: item.createdBy, reviewedBy: item.reviewedBy, createdAt: item.createdAt, updatedAt: item.updatedAt,
      }), 'borradores de extracción', limit);
    },
    async readPolicyExtractionDraft(clientId, documentId, draftId) {
      if (!UUID.test(clientId || '') || !UUID.test(documentId || '') || !UUID.test(draftId || '')) throw new TypeError('Policy extraction draft identifiers are invalid.');
      const body = await requestJson(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/policy-documents/${encodeURIComponent(documentId)}/extraction-drafts/${encodeURIComponent(draftId)}`);
      if (!validatePolicyExtractionDraft(body, clientId, documentId) || body.id !== draftId) throw new Error('El borrador de extracción no pasó la validación del cliente.');
      return Object.freeze({
        id: body.id, clientId: body.clientId, documentId: body.documentId, sourceMethod: body.sourceMethod, engine: body.engine,
        candidates: body.candidates, acceptedFields: Object.freeze([...body.acceptedFields]), reviewNote: body.reviewNote ?? '', status: body.status,
        version: body.version, createdBy: body.createdBy, reviewedBy: body.reviewedBy, createdAt: body.createdAt, updatedAt: body.updatedAt,
      });
    },
    async createPolicyExtractionDraft(clientId, documentId, candidates, idempotencyKey = globalThis.crypto?.randomUUID?.(), {current=()=>true,prepare=null}={}) {
      if (!UUID.test(clientId || '') || !UUID.test(documentId || '') || !validatePolicyCandidates(candidates) || !Object.keys(candidates).length) throw new TypeError('Policy extraction candidates are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      if(typeof current!=='function'||prepare!==null&&typeof prepare!=='function')throw new TypeError('Invalid manual draft ownership proof.');
      const check=()=>{if(!current())throw Object.assign(Error('Manual draft context changed.'),{status:409})};check();const payload=structuredClone(candidates);
      if(prepare){if(await prepare(payload)!==true)throw Object.assign(Error('Manual draft preparation changed.'),{status:409});check()}
      const body = await requestMutation(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/policy-documents/${encodeURIComponent(documentId)}/extraction-drafts`, { method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: { candidates:payload }, entity: 'document' });check();
      if (!validatePolicyExtractionDraft(body, clientId, documentId) || body.status !== 'draft') throw new Error('El borrador de extracción no pasó la validación del cliente.');
      return body;
    },
    async updatePolicyExtractionDraft(clientId, documentId, draftId, version, candidates, idempotencyKey = globalThis.crypto?.randomUUID?.(), options = {}) {
      if (![clientId, documentId, draftId].every(value => UUID.test(value || '')) || !Number.isSafeInteger(version) || version < 1
        || !validatePolicyCandidates(candidates) || !Object.keys(candidates).length) throw new TypeError('Policy extraction draft update is invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const {payload,check}=await prepareStaffManualDraftWrite({candidates},options);
      const body = await requestMutation(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/policy-documents/${encodeURIComponent(documentId)}/extraction-drafts/${encodeURIComponent(draftId)}`, { method: 'PATCH', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: payload, entity: 'document' });
      check();
      if (!validatePolicyExtractionDraft(body, clientId, documentId) || body.id !== draftId || body.version <= version || body.status !== 'draft') throw new Error('La actualización del borrador no pasó la validación del cliente.');
      return body;
    },
    async submitPolicyExtractionDraft(clientId, documentId, draft, idempotencyKey = globalThis.crypto?.randomUUID?.(), options = {}) {
      if (!draft || !validatePolicyExtractionDraft(draft, clientId, documentId)) throw new TypeError('A valid policy extraction draft is required.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const {payload,check}=await prepareStaffManualDraftWrite({},options);
      const body = await requestMutation(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/policy-documents/${encodeURIComponent(documentId)}/extraction-drafts/${encodeURIComponent(draft.id)}/submit`, { method: 'POST', headers: { 'if-match': `"${draft.version}"`, 'idempotency-key': idempotencyKey }, body: payload, entity: 'document' });
      check();
      if (!validatePolicyExtractionDraft(body, clientId, documentId) || body.id !== draft.id || body.version <= draft.version || body.status !== 'pending_review') throw new Error('El envío del borrador no pasó la validación del cliente.');
      return body;
    },
    async reviewPolicyExtractionDraft(clientId, documentId, draft, { decision, acceptedFields = [], reviewNote = '' }, idempotencyKey = globalThis.crypto?.randomUUID?.(), options = {}) {
      if (!draft || !validatePolicyExtractionDraft(draft, clientId, documentId) || !['approve', 'reject'].includes(decision)
        || !Array.isArray(acceptedFields) || acceptedFields.length > 30 || new Set(acceptedFields).size !== acceptedFields.length
        || typeof reviewNote !== 'string' || reviewNote.length > 1000) throw new TypeError('Policy extraction review is invalid.');
      const candidatePaths = new Set(Object.entries(draft.candidates).flatMap(([group, fields]) => Object.keys(fields).map(name => `${group}.${name}`)));
      if (acceptedFields.some(field => !candidatePaths.has(field)) || (decision === 'approve' && !acceptedFields.length) || (decision === 'reject' && acceptedFields.length)) throw new TypeError('Review must select valid candidate fields for approval, or none for rejection.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const {payload,check}=await prepareStaffManualDraftWrite({decision,acceptedFields,reviewNote},options);
      const body = await requestMutation(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/policy-documents/${encodeURIComponent(documentId)}/extraction-drafts/${encodeURIComponent(draft.id)}/review`, {
        method: 'POST', headers: { 'if-match': `"${draft.version}"`, 'idempotency-key': idempotencyKey },
        body: payload, entity: 'document',
      });
      const expectedStatus = decision === 'approve' ? 'approved' : 'rejected';
      check();
      if (!validatePolicyExtractionDraft(body, clientId, documentId) || body.id !== draft.id || body.version <= draft.version || body.status !== expectedStatus
        || body.acceptedFields.length !== acceptedFields.length || acceptedFields.some(field => !body.acceptedFields.includes(field))) throw new Error('La respuesta de revisión no pasó la validación del cliente.');
      return body;
    },
    async readPolicyExtractionApplyTargets(clientId, documentId, draftId, { policyholderCursor = null, policyholderLimit = 50 } = {}) {
      if (![clientId, documentId, draftId].every(value => UUID.test(value || '')) || !Number.isInteger(policyholderLimit) || policyholderLimit < 1 || policyholderLimit > 100
        || (policyholderCursor !== null && !validText(policyholderCursor, 500))) throw new TypeError('Policy extraction targets request is invalid.');
      const query = new URLSearchParams({ policyholderLimit: String(policyholderLimit) }); if (policyholderCursor) query.set('policyholderCursor', policyholderCursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/policy-documents/${encodeURIComponent(documentId)}/extraction-drafts/${encodeURIComponent(draftId)}/apply-targets?${query}`);
      const validVersioned = item => item && UUID.test(item.id) && Number.isSafeInteger(item.version) && item.version > 0;
      const arrays = ['properties', 'policies', 'mortgages', 'claims', 'policyholders'];
      if (!body?.client || body.client.id !== clientId || !Number.isSafeInteger(body.client.version) || body.client.version < 1
        || arrays.some(key => !Array.isArray(body[key]) || body[key].length > policyholderLimit && key === 'policyholders')
        || !body.properties.every(item => validVersioned(item) && validText(item.addressLine1, 200) && validText(item.city, 100) && /^[A-Z]{2}$/.test(item.region))
        || !body.policies.every(item => validVersioned(item) && UUID.test(item.propertyId) && validText(item.carrierName, 120))
        || !body.mortgages.every(item => validVersioned(item) && UUID.test(item.propertyId) && validText(item.lenderName, 160))
        || !body.claims.every(item => validVersioned(item) && UUID.test(item.propertyId) && (item.policyId === null || UUID.test(item.policyId)) && LOSS_TYPES.has(item.lossType))
        || !body.policyholders.every(item => UUID.test(item.id) && validText(item.displayName, 200))
        || !(body.policyholdersNextCursor === null || validText(body.policyholdersNextCursor, 500))
        || !(body.workflow === null || validVersioned(body.workflow) && validText(body.workflow.initialStage, 100))) throw new Error('Los destinos disponibles no pasaron la validación del cliente.');
      return Object.freeze({ client: Object.freeze({ ...body.client }), properties: Object.freeze(body.properties.map(item => Object.freeze({ ...item }))),
        policies: Object.freeze(body.policies.map(item => Object.freeze({ ...item }))), mortgages: Object.freeze(body.mortgages.map(item => Object.freeze({ ...item }))),
        claims: Object.freeze(body.claims.map(item => Object.freeze({ ...item }))), policyholders: Object.freeze(body.policyholders.map(item => Object.freeze({ ...item }))),
        policyholdersNextCursor: body.policyholdersNextCursor, workflow: body.workflow ? Object.freeze({ ...body.workflow }) : null });
    },
    async applyPolicyExtractionDraft(clientId, documentId, draft, targets, idempotencyKey = globalThis.crypto?.randomUUID?.(), options = {}) {
      const allowed = new Set(['carrierId','carrierVersion','clientVersion', 'propertyId', 'propertyVersion', 'createProperty', 'policyId', 'policyVersion', 'createPolicy', 'mortgageId', 'mortgageVersion', 'createMortgage', 'claimId', 'claimVersion', 'createClaim', 'claimPolicyholderIds', 'workflowId', 'workflowVersion']);
      if (!draft || !validatePolicyExtractionDraft(draft, clientId, documentId) || draft.status !== 'approved' || !targets || typeof targets !== 'object' || Array.isArray(targets)
        || Object.keys(targets).some(key => !allowed.has(key)) || !Number.isSafeInteger(targets.clientVersion) || targets.clientVersion < 1
        || typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('Policy extraction application request is invalid.');
      for (const key of ['propertyVersion', 'policyVersion', 'mortgageVersion', 'claimVersion', 'workflowVersion']) if (Object.hasOwn(targets, key) && (!Number.isSafeInteger(targets[key]) || targets[key] < 1)) throw new TypeError('A related record version is invalid.');
      for (const key of ['propertyId', 'policyId', 'mortgageId', 'claimId', 'workflowId']) if (Object.hasOwn(targets, key) && !UUID.test(targets[key] || '')) throw new TypeError('A related record ID is invalid.');
      for (const key of ['createProperty', 'createPolicy', 'createMortgage', 'createClaim']) if (Object.hasOwn(targets, key) && typeof targets[key] !== 'boolean') throw new TypeError('A create-target flag is invalid.');
      if (Object.hasOwn(targets, 'claimPolicyholderIds') && (!Array.isArray(targets.claimPolicyholderIds) || !targets.claimPolicyholderIds.length || targets.claimPolicyholderIds.length > 10 || new Set(targets.claimPolicyholderIds).size !== targets.claimPolicyholderIds.length || targets.claimPolicyholderIds.some(id => !UUID.test(id)))) throw new TypeError('Claim policyholder targets are invalid.');
      const hasCarrier=Object.hasOwn(targets,'carrierId'),hasVersion=Object.hasOwn(targets,'carrierVersion');if(hasCarrier!==hasVersion||hasCarrier&&!(targets.carrierId===null&&targets.carrierVersion===null||UUID.test(targets.carrierId||'')&&Number.isSafeInteger(targets.carrierVersion)&&targets.carrierVersion>=1&&targets.carrierVersion<=2147483647)||hasCarrier&&!draft.acceptedFields.includes('policy.carrierName'))throw new TypeError('A Carrier selection requires a complete pair and an approved policy name.');
      const {payload,check}=await prepareStaffManualDraftWrite({targets},options);
      const body = await requestMutation(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/policy-documents/${encodeURIComponent(documentId)}/extraction-drafts/${encodeURIComponent(draft.id)}/apply`, {
        method: 'POST', headers: { 'if-match': `"${draft.version}"`, 'idempotency-key': idempotencyKey }, body: payload, entity: 'document',
      });
      check();
      if (!body?.draft || !validatePolicyExtractionDraft(body.draft, clientId, documentId) || body.draft.id !== draft.id || body.draft.version <= draft.version || body.draft.status !== 'applied'
        || !body.applied || typeof body.applied !== 'object' || Array.isArray(body.applied)
        || Object.entries(body.applied).some(([key, item]) => !['client', 'property', 'policy', 'mortgage', 'claim'].includes(key) || !item || !UUID.test(item.id) || !Number.isSafeInteger(item.version))) throw new Error('La respuesta aplicada no pasó la validación del cliente.');
      return Object.freeze({ draft: body.draft, applied: Object.freeze(Object.fromEntries(Object.entries(body.applied).map(([key, item]) => [key, Object.freeze({ ...item })]))) });
    },
    async readClaimDocument(claimId, documentId) {
      if (!UUID.test(claimId || '') || !UUID.test(documentId || '')) throw new TypeError('Valid claim and document IDs are required.');
      const body = await requestJson(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/documents/${encodeURIComponent(documentId)}`);
      return projectClaimDocumentReadRecord(body, claimId, documentId);
    },
    async readClaimDocuments(claimId, cursor = null, { documentType = '', status = '', classification = '', q = '', limit = 25 } = {}) {
      if (!UUID.test(claimId || '')) throw new TypeError('A valid claim ID is required.');
      if (typeof documentType !== 'string' || documentType.length > 80 || !['', 'metadata_only', 'quarantined', 'available_internal', 'archived'].includes(status)
        || !['', 'internal', 'customer_shareable', 'restricted'].includes(classification) || typeof q !== 'string' || q.trim().length > 100
        || (cursor !== null && !validText(cursor, 500)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Claim document filters are invalid.');
      const query = new URLSearchParams({ limit: String(limit) }); if (documentType.trim()) query.set('documentType', documentType.trim()); if (status) query.set('status', status); if (classification) query.set('classification', classification); if (q.trim()) query.set('q', q.trim()); if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/documents?${query}`);
      return validateCursorPage(body, (item) => validateDocument(item, { claimId }) && Number.isSafeInteger(item.visibilityRevision) && item.visibilityRevision > 0,
        (item) => ({ id: item.id, claimId: item.claimId, documentType: item.documentType, fileName: item.fileName, mediaType: item.mediaType,
          byteSize: item.byteSize, classification: item.classification, scanStatus: item.scanStatus, status: item.status,
          visibility: item.visibility, policyholderId: item.policyholderId, templateSource: item.templateSource ? Object.freeze({ ...item.templateSource }) : null,
          version: item.version, visibilityRevision: item.visibilityRevision, createdAt: item.createdAt, updatedAt: item.updatedAt }), 'documentos del claim');
    },
    async readClaimDocumentExtractionDrafts(claimId, { status = null, cursor = null, limit = 25 } = {}) {
      if (!UUID.test(claimId || '') || (status !== null && !['draft', 'pending_review', 'approved', 'rejected'].includes(status))
        || (cursor !== null && !validText(cursor, 500)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Claim document extraction filters are invalid.');
      const query = new URLSearchParams({ limit: String(limit) }); if (status) query.set('status', status); if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/document-extraction-drafts?${query}`);
      return validateCursorPage(body, item => validateClaimDocumentExtractionDraft(item, claimId), item => Object.freeze({
        id: item.id, agencyId: item.agencyId, claimId: item.claimId, documentId: item.documentId, documentType: item.documentType,
        candidates: item.candidates, acceptedFields: Object.freeze([...item.acceptedFields]), reviewNote: item.reviewNote,
        status: item.status, version: item.version, createdBy: item.createdBy, reviewedBy: item.reviewedBy,
        reviewedAt: item.reviewedAt, appliedFields: Object.freeze([...item.appliedFields]), appliedBy: item.appliedBy,
        appliedAt: item.appliedAt, createdAt: item.createdAt, updatedAt: item.updatedAt,
      }), 'borradores de extracción del claim', limit);
    },
    async createClaimDocumentExtractionDraft(claimId, document, candidates, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(claimId || '') || !document || !validateDocument(document, { claimId }) || document.status !== 'available_internal'
        || document.scanStatus !== 'clean' || document.visibility !== 'internal' || document.classification !== 'internal'
        || !validateClaimDocumentExtractionCandidates(document.documentType, candidates)) throw new TypeError('Solo se puede proponer extracción manual para un documento interno, limpio y compatible.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/documents/${encodeURIComponent(document.id)}/extraction-drafts`, {
        method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: { candidates }, entity: 'document',
      });
      if (!validateClaimDocumentExtractionDraft(body, claimId) || body.documentId !== document.id || body.status !== 'draft') throw new Error('El borrador de extracción no pasó la validación del cliente.');
      return body;
    },
    async updateClaimDocumentExtractionDraft(claimId, draft, candidates, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!draft || !validateClaimDocumentExtractionDraft(draft, claimId) || draft.status !== 'draft'
        || !validateClaimDocumentExtractionCandidates(draft.documentType, candidates)) throw new TypeError('Claim document extraction update is invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/document-extraction-drafts/${encodeURIComponent(draft.id)}`, {
        method: 'PATCH', headers: { 'if-match': `"${draft.version}"`, 'idempotency-key': idempotencyKey }, body: { candidates }, entity: 'document',
      });
      if (!validateClaimDocumentExtractionDraft(body, claimId) || body.id !== draft.id || body.version <= draft.version || body.status !== 'draft') throw new Error('La actualización del borrador no pasó la validación del cliente.');
      return body;
    },
    async submitClaimDocumentExtractionDraft(claimId, draft, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!draft || !validateClaimDocumentExtractionDraft(draft, claimId) || draft.status !== 'draft') throw new TypeError('A claim document extraction draft is required.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/document-extraction-drafts/${encodeURIComponent(draft.id)}/submit`, {
        method: 'POST', headers: { 'if-match': `"${draft.version}"`, 'idempotency-key': idempotencyKey }, body: {}, entity: 'document',
      });
      if (!validateClaimDocumentExtractionDraft(body, claimId) || body.id !== draft.id || body.version <= draft.version || body.status !== 'pending_review') throw new Error('El envío del borrador no pasó la validación del cliente.');
      return body;
    },
    async reviewClaimDocumentExtractionDraft(claimId, draft, { decision, acceptedFields = [], reviewNote = '' } = {}, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!draft || !validateClaimDocumentExtractionDraft(draft, claimId) || draft.status !== 'pending_review'
        || !['approve', 'reject'].includes(decision) || !Array.isArray(acceptedFields) || acceptedFields.length > 30
        || new Set(acceptedFields).size !== acceptedFields.length || typeof reviewNote !== 'string' || reviewNote.length > 500) throw new TypeError('Claim document extraction review is invalid.');
      const proposed = new Set(Object.entries(draft.candidates).flatMap(([group, fields]) => Object.keys(fields).map(name => `${group}.${name}`)));
      if (acceptedFields.some(field => !proposed.has(field)) || (decision === 'approve' && !acceptedFields.length) || (decision === 'reject' && acceptedFields.length)) throw new TypeError('Review must select proposed fields for approval or none for rejection.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/document-extraction-drafts/${encodeURIComponent(draft.id)}/review`, {
        method: 'POST', headers: { 'if-match': `"${draft.version}"`, 'idempotency-key': idempotencyKey }, body: { decision, acceptedFields, reviewNote }, entity: 'document',
      });
      const expectedStatus = decision === 'approve' ? 'approved' : 'rejected';
      if (!validateClaimDocumentExtractionDraft(body, claimId) || body.id !== draft.id || body.version <= draft.version || body.status !== expectedStatus) throw new Error('La respuesta de revisión no pasó la validación del cliente.');
      return body;
    },
    async applyClaimDocumentExtractionDraft(claimId, draft, { claimVersion, appliedFields } = {}, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!draft || !validateClaimDocumentExtractionDraft(draft, claimId) || draft.status !== 'approved' || draft.appliedAt
        || !Number.isSafeInteger(claimVersion) || claimVersion < 1 || !Array.isArray(appliedFields) || appliedFields.length < 1 || appliedFields.length > 2
        || new Set(appliedFields).size !== appliedFields.length || appliedFields.some(field => !['claim.lossType', 'claim.lossDate'].includes(field) || !draft.acceptedFields.includes(field))) throw new TypeError('Claim document extraction application is invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/document-extraction-drafts/${encodeURIComponent(draft.id)}/apply`, {
        method: 'POST', headers: { 'if-match': `"${draft.version}"`, 'idempotency-key': idempotencyKey }, body: { claimVersion, appliedFields }, entity: 'document',
      });
      if (!body?.draft || !validateClaimDocumentExtractionDraft(body.draft, claimId) || body.draft.id !== draft.id || body.draft.version <= draft.version
        || body.draft.status !== 'approved' || !body.draft.appliedAt || !body.claim || body.claim.id !== claimId
        || !Number.isSafeInteger(body.claim.version) || body.claim.version <= claimVersion
        || !Array.isArray(body.appliedFields) || body.appliedFields.length !== appliedFields.length || appliedFields.some(field => !body.appliedFields.includes(field))) throw new Error('La aplicación de extracción no pasó la validación del cliente.');
      return Object.freeze({ draft: body.draft, claim: Object.freeze({ ...body.claim }), appliedFields: Object.freeze([...body.appliedFields]) });
    },
    async createClaimDocument(claimId, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(claimId || '') || !fields || typeof fields !== 'object' || Array.isArray(fields)
        || Object.keys(fields).some(key => !['fileName', 'mediaType', 'documentType', 'byteSize', 'classification', 'policyholderId'].includes(key))
        || !validText(fields.fileName?.trim(), 255) || /[\\/\u0000-\u001f\u007f]/.test(fields.fileName)
        || !['application/pdf', 'image/jpeg', 'image/png'].includes(fields.mediaType)
        || !validText(fields.documentType?.trim(), 80) || fields.documentType === 'generated_template'
        || !(fields.byteSize === undefined || fields.byteSize === null || Number.isSafeInteger(fields.byteSize) && fields.byteSize >= 0 && fields.byteSize <= 10 * 1024 * 1024)
        || (fields.classification !== undefined && !['internal', 'customer_shareable', 'restricted'].includes(fields.classification))
        || !(fields.policyholderId === undefined || fields.policyholderId === null || UUID.test(fields.policyholderId))) throw new TypeError('Claim document metadata is invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const payload = { fileName: fields.fileName.trim(), mediaType: fields.mediaType, documentType: fields.documentType.trim(), byteSize: fields.byteSize ?? null,
        classification: fields.classification || 'internal', ...(fields.policyholderId ? { policyholderId: fields.policyholderId } : {}) };
      const body = await requestMutation(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/documents`, {
        method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: payload, entity: 'document',
      });
      if (!validateDocument(body, { claimId }) || body.fileName !== payload.fileName || body.documentType !== payload.documentType
        || body.mediaType !== payload.mediaType || body.classification !== payload.classification || body.status !== 'metadata_only'
        || body.scanStatus !== 'not_uploaded' || body.visibility !== 'internal') throw new Error('La respuesta de alta documental no pasó la validación del cliente.');
      return Object.freeze({ ...body });
    },
    async readClaimDocumentContentUploadIntent(claimId, documentId, key, signal) {
      const path = documentContentUploadIntentPath(claimId, documentId, key);
      const body = await requestJson(fetchImpl, agencyId, path, { 'idempotency-key': key }, signal);
      return projectDocumentContentUploadIntent(body, claimId, documentId);
    },
    async cancelClaimDocumentContentUploadIntent(claimId, documentId, key, signal) {
      const path = documentContentUploadIntentPath(claimId, documentId, key);
      const body = await requestMutation(fetchImpl, agencyId, path + '/cancel', {
        method: 'POST', headers: { 'idempotency-key': key }, body: {}, entity: 'document', signal,
      });
      return projectDocumentContentUploadIntent(body, claimId, documentId);
    },
    async uploadClaimDocumentContent(claimId, documentId, file, idempotencyKey = globalThis.crypto?.randomUUID?.(), signal = null, reviewed = null) {
      if (!UUID.test(claimId || '') || !UUID.test(documentId || '') || !file || typeof file.name !== 'string'
        || !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 10 * 1024 * 1024
        || typeof file.arrayBuffer !== 'function') throw new TypeError('El archivo debe ser PDF, JPEG o PNG y no superar 10 MiB.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      if (signal !== null && (typeof signal !== 'object' || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function')) throw new TypeError('A valid AbortSignal is required.');
      const headers = { accept: 'application/json', 'content-type': 'application/octet-stream', 'x-ocs-agency-id': agencyId,
        'x-ocs-file-media-type': file.type, 'idempotency-key': idempotencyKey };
      if (reviewed !== null) {
        if (!validateDocument(reviewed, {claimId}) || reviewed.id !== documentId
          || !Number.isSafeInteger(reviewed.visibilityRevision) || reviewed.visibilityRevision < 1
          || reviewed.fileName !== file.name || reviewed.mediaType !== file.type
          || (reviewed.byteSize !== null && reviewed.byteSize !== file.size)
          || reviewed.status !== 'metadata_only' || reviewed.scanStatus !== 'not_uploaded' || reviewed.visibility !== 'internal') {
          throw new TypeError('The selected file must match the reviewed metadata.');
        }
        headers['if-match'] = `"${reviewed.version}-${reviewed.visibilityRevision}"`;
      }
      const response = await fetchImpl(`/v1/claims/${encodeURIComponent(claimId)}/documents/${encodeURIComponent(documentId)}/content`, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers, body: await file.arrayBuffer(), ...(signal ? { signal } : {}),
      });
      let body = null; try { body = await response.json(); } catch { /* checked below */ }
      if (!response.ok) { const error = new Error(typeof body?.error === 'string' ? body.error : `No se pudo guardar el archivo (HTTP ${response.status}).`); error.status = response.status; throw error; }
      if (!validateDocument(body, { claimId }) || body.id !== documentId || body.mediaType !== file.type || body.byteSize !== file.size
        || body.scanStatus !== 'pending' || body.status !== 'quarantined' || body.visibility !== 'internal') throw new Error('La respuesta de carga no pasó la validación de cuarentena.');
      return Object.freeze({ ...body });
    },
    async updateClaimDocument(claimId, document, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      const allowed = ['fileName', 'mediaType', 'documentType', 'byteSize', 'classification', 'status'];
      if (!UUID.test(claimId || '') || !document || !validateDocument(document, { claimId }) || !Number.isSafeInteger(document.visibilityRevision)
        || !fields || typeof fields !== 'object' || Array.isArray(fields) || !Object.keys(fields).length || Object.keys(fields).some(key => !allowed.includes(key))
        || (Object.hasOwn(fields, 'fileName') && (!validText(fields.fileName?.trim(), 255) || /[\\/\u0000-\u001f\u007f]/.test(fields.fileName)))
        || (Object.hasOwn(fields, 'mediaType') && !['application/pdf', 'image/jpeg', 'image/png'].includes(fields.mediaType))
        || (Object.hasOwn(fields, 'documentType') && (!validText(fields.documentType?.trim(), 80) || fields.documentType === 'generated_template'))
        || (Object.hasOwn(fields, 'byteSize') && !(fields.byteSize === null || Number.isSafeInteger(fields.byteSize) && fields.byteSize >= 0 && fields.byteSize <= 10 * 1024 * 1024))
        || (Object.hasOwn(fields, 'classification') && !['internal', 'customer_shareable', 'restricted'].includes(fields.classification))
        || (Object.hasOwn(fields, 'status') && !['metadata_only', 'available_internal', 'archived'].includes(fields.status))) throw new TypeError('Claim document update is invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const payload = { ...fields };
      if (typeof payload.fileName === 'string') payload.fileName = payload.fileName.trim();
      if (typeof payload.documentType === 'string') payload.documentType = payload.documentType.trim();
      const body = await requestMutation(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/documents/${encodeURIComponent(document.id)}`, {
        method: 'PATCH', headers: { 'content-type': 'application/merge-patch+json', 'if-match': `"${document.version}-${document.visibilityRevision}"`, 'idempotency-key': idempotencyKey },
        body: payload, entity: 'document',
      });
      if (!validateDocument(body, { claimId }) || body.id !== document.id || body.version <= document.version
        || body.visibilityRevision !== document.visibilityRevision) throw new Error('La respuesta de edición documental no pasó la validación del cliente.');
      return Object.freeze({ ...body });
    },
    async downloadClaimDocument(claimId, document, { signal } = {}) {
      if (!UUID.test(claimId || '') || !document || !validateDocument(document, { claimId })
        || document.status !== 'available_internal' || document.scanStatus !== 'clean' || document.visibility !== 'internal'
        || !['application/pdf', 'image/jpeg', 'image/png'].includes(document.mediaType)
        || !(signal === undefined || typeof signal?.aborted === 'boolean' && typeof signal?.addEventListener === 'function')) throw new TypeError('Solo se pueden descargar documentos internos disponibles y escaneados.');
      const response = await fetchImpl(`/v1/claims/${encodeURIComponent(claimId)}/documents/${encodeURIComponent(document.id)}/content`, {
        method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { accept: document.mediaType, 'x-ocs-agency-id': agencyId }, ...(signal ? { signal } : {}),
      });
      if (!response.ok) { const error = new Error(`No se pudo descargar el documento (HTTP ${response.status}).`); error.status = response.status; throw error; }
      const mediaType = response.headers?.get?.('content-type')?.split(';')[0]?.trim().toLowerCase();
      if (mediaType !== document.mediaType || typeof response.blob !== 'function') throw new Error('El archivo descargado no coincide con sus metadatos.');
      const blob = await response.blob();
      if (document.byteSize !== null && blob.size !== document.byteSize) throw new Error('El tamaño del archivo descargado no coincide con sus metadatos.');
      return blob;
    },
    async setClaimDocumentPublication(claimId, document, { visibility, policyholderId, confirmed }, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(claimId || '') || !document || !validateDocument(document, { claimId }) || !Number.isSafeInteger(document.visibilityRevision)
        || !['internal', 'customer'].includes(visibility) || !UUID.test(policyholderId || '') || confirmed !== true
        || typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('Document publication confirmation is invalid.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/documents/${encodeURIComponent(document.id)}/publication`, {
        method: 'PUT', headers: { 'if-match': `"${document.visibilityRevision}"`, 'idempotency-key': idempotencyKey },
        body: { visibility, policyholderId, confirmed }, entity: 'document',
      });
      if (!body || body.documentId !== document.id || body.visibility !== visibility || body.policyholderId !== (visibility === 'customer' ? policyholderId : null)
        || !Number.isSafeInteger(body.visibilityRevision) || body.visibilityRevision < document.visibilityRevision
        || typeof body.updatedAt !== 'string' || !Number.isFinite(Date.parse(body.updatedAt))) throw new Error('La respuesta de publicación documental no pasó la validación del cliente.');
      return Object.freeze({ documentId: body.documentId, visibility: body.visibility, policyholderId: body.policyholderId, visibilityRevision: body.visibilityRevision, updatedAt: body.updatedAt });
    },
    async readDocuments({ clientId = null, documentType = '', status = '', classification = '', q = '', cursor = null, limit = 25 } = {}) {
      if ((clientId !== null && !UUID.test(clientId || '')) || !['', 'metadata_only', 'quarantined', 'available_internal', 'archived'].includes(status)
        || !['', 'internal', 'customer_shareable', 'restricted'].includes(classification)
        || typeof documentType !== 'string' || documentType.length > 80 || typeof q !== 'string' || q.trim().length > 100
        || (cursor !== null && !validText(cursor, 500)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        throw new TypeError('Document filters are invalid.');
      }
      const query = new URLSearchParams({ limit: String(limit) });
      if (clientId) query.set('clientId', clientId);
      if (documentType.trim()) query.set('documentType', documentType.trim());
      if (status) query.set('status', status);
      if (classification) query.set('classification', classification);
      if (q.trim()) query.set('q', q.trim());
      if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/documents?${query}`);
      return validateCursorPage(body, (item) => Boolean(item && UUID.test(item.id)
        && (item.claimId === null || UUID.test(item.claimId)) && (item.claimReference === null || validText(item.claimReference, 120))
        && UUID.test(item.clientId) && validText(item.clientReference, 40) && validText(item.documentType, 80)
        && validText(item.fileName, 255) && validText(item.mediaType, 127)
        && (item.byteSize === null || Number.isSafeInteger(item.byteSize) && item.byteSize >= 0)
        && ['internal', 'customer_shareable', 'restricted'].includes(item.classification)
        && ['not_uploaded', 'pending', 'clean', 'rejected'].includes(item.scanStatus)
        && ['metadata_only', 'quarantined', 'available_internal', 'archived'].includes(item.status)
        && ['internal', 'customer'].includes(item.visibility) && Number.isSafeInteger(item.version) && item.version > 0
        && Number.isSafeInteger(item.visibilityRevision) && item.visibilityRevision > 0
        && typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))
        && typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))
        && (item.templateSource === null || item.templateSource && UUID.test(item.templateSource.draftId)
          && Number.isSafeInteger(item.templateSource.version) && validText(item.templateSource.name, 120)
          && Number.isSafeInteger(item.templateSource.claimVersion))),
      (item) => ({ id: item.id, claimId: item.claimId, claimReference: item.claimReference, clientId: item.clientId,
        clientReference: item.clientReference, documentType: item.documentType, fileName: item.fileName, mediaType: item.mediaType,
        byteSize: item.byteSize, classification: item.classification, scanStatus: item.scanStatus, status: item.status,
        visibility: item.visibility, templateSource: item.templateSource ? Object.freeze({ ...item.templateSource }) : null,
        version: item.version, visibilityRevision: item.visibilityRevision, createdAt: item.createdAt, updatedAt: item.updatedAt }),
      'documentos de agencia', limit);
    },
    async readPortalWriteIntent(claimId,requestId,kind,version,key){
      validatePortalWriteIntent(claimId,requestId,kind,version,key);const query=new URLSearchParams({kind,version:String(version)});
      const body=await requestJson(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/portal-requests/${encodeURIComponent(requestId)}/write-intent?${query}`,{'idempotency-key':key});return projectPortalWriteIntent(body,claimId,requestId,kind,version);
    },
    async cancelPortalWriteIntent(claimId,requestId,kind,version,key){
      validatePortalWriteIntent(claimId,requestId,kind,version,key);
      const body=await requestMutation(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/portal-requests/${encodeURIComponent(requestId)}/write-intent/cancel`,{method:'POST',headers:{'idempotency-key':key},body:{kind,version},entity:'portal-request'});return projectPortalWriteIntent(body,claimId,requestId,kind,version);
    },
    async readPortalRequest(claimId,requestId) {
      if(!UUID.test(claimId||'')||!UUID.test(requestId||''))throw new TypeError('Valid Claim and Portal request IDs are required.');
      return projectPortalRequest(await requestJson(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/portal-requests/${encodeURIComponent(requestId)}`),claimId,requestId);
    },
    async readPortalRequests(claimId,{status='all',cursor=null}={}) {
      if(!UUID.test(claimId||'')||!['all','new','in_review','answered','closed'].includes(status)||!(cursor===null||validText(cursor,500)))throw new TypeError('Valid Portal request filters are required.');
      const query=new URLSearchParams({limit:'25'});if(status!=='all')query.set('status',status);if(cursor)query.set('cursor',cursor);
      const page=await requestJson(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/portal-requests?${query}`);
      return validateCursorPage(page,item=>Boolean(projectPortalRequest(item,claimId)),item=>projectPortalRequest(item,claimId),'solicitudes Portal',25);
    },
    async updatePortalRequest(claimId,requestId,version,fields,idempotencyKey) {
      if(!UUID.test(claimId||'')||!UUID.test(requestId||'')||!Number.isSafeInteger(version)||version<1||!validText(idempotencyKey,200)||idempotencyKey.length<16)throw new TypeError('A current Portal request intent is required.');
      if(!fields||typeof fields!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(fields))||!Object.keys(fields).length||Reflect.ownKeys(fields).some(k=>!['status','response'].includes(k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(fields,k),'value'))||Object.hasOwn(fields,'status')&&!['new','in_review','answered','closed'].includes(fields.status)||Object.hasOwn(fields,'response')&&(typeof fields.response!=='string'||fields.response.length>2000))throw new TypeError('Invalid Portal request update.');
      const body=await requestMutation(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/portal-requests/${encodeURIComponent(requestId)}`,{method:'PATCH',headers:{'if-match':`"${version}"`,'idempotency-key':idempotencyKey},body:fields,entity:'portal-request'});
      return projectPortalRequest(body,claimId,requestId);
    },
    async schedulePortalRequest(claimId,requestId,version,fields,idempotencyKey) {
      if(!UUID.test(claimId||'')||!UUID.test(requestId||'')||!Number.isSafeInteger(version)||version<1||!validText(idempotencyKey,200)||idempotencyKey.length<16)throw new TypeError('A current Portal appointment intent is required.');
      if(!fields||typeof fields!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(fields))||!['title','startsAt','endsAt'].every(k=>Object.hasOwn(fields,k))||Reflect.ownKeys(fields).some(k=>!['title','startsAt','endsAt','location','description'].includes(k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(fields,k),'value'))||!validText(fields.title,200)||!['startsAt','endsAt'].every(k=>typeof fields[k]==='string'&&Number.isFinite(Date.parse(fields[k])))||Date.parse(fields.endsAt)<=Date.parse(fields.startsAt)||Object.hasOwn(fields,'location')&&(typeof fields.location!=='string'||fields.location.length>300)||Object.hasOwn(fields,'description')&&(typeof fields.description!=='string'||fields.description.length>2000))throw new TypeError('Invalid Portal appointment fields.');
      const body=await requestMutation(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/portal-requests/${encodeURIComponent(requestId)}/schedule`,{method:'POST',headers:{'if-match':`"${version}"`,'idempotency-key':idempotencyKey},body:fields,entity:'portal-request'}),keys=['id','claimId','title','description','eventType','startsAt','endsAt','location','assigneeMembershipId','status','version','createdAt','updatedAt'];
      if(!body||typeof body!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(body))||Reflect.ownKeys(body).length!==13||keys.some(k=>!Object.hasOwn(body,k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(body,k),'value'))||!validateCalendarEvent(body,claimId)||body.eventType!=='appointment'||!['createdAt','updatedAt'].every(k=>typeof body[k]==='string'&&Number.isFinite(Date.parse(body[k]))))throw Error('Invalid scheduled Portal appointment response.');
      return Object.freeze(Object.fromEntries(keys.map(k=>[k,body[k]])));
    },
    async readNoteWriteIntent(claimId,kind,noteId=null,version=null,key){
      return noteWriteIntentRequest(fetchImpl,agencyId,claimId,kind,noteId,version,key,false);
    },
    async cancelNoteWriteIntent(claimId,kind,noteId=null,version=null,key){
      return noteWriteIntentRequest(fetchImpl,agencyId,claimId,kind,noteId,version,key,true);
    },
    async readNote(claimId,noteId) {
      if (!UUID.test(claimId||'') || !UUID.test(noteId||'')) throw new TypeError('Valid Claim and note IDs are required.');
      const item=await requestJson(fetchImpl,agencyId,`/v1/claims/${encodeURIComponent(claimId)}/notes/${encodeURIComponent(noteId)}`);
      const keys=['id','claimId','title','body','classification','visibility','status','version','createdAt','updatedAt'];
      if (!item || typeof item!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(item)) || Reflect.ownKeys(item).length!==keys.length || keys.some(k=>!Object.hasOwn(item,k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(item,k),'value'))) throw Error('Invalid note response.');
      if(item.id!==noteId || item.claimId!==claimId) throw Object.assign(Error('Note source changed.'),{status:409,code:'STAFF_NOTE_SOURCE_CHANGED'});
      if(!validateNote(item,claimId))throw Error('Invalid note response.');
      return Object.freeze(Object.fromEntries(keys.map(k=>[k,item[k]])));
    },
    async readNotes(claimId, { classification = '', status = 'active', q = '', cursor = null } = {}) {
      if (!UUID.test(claimId || '')) throw new TypeError('A valid claim ID is required.');
      if (!['', 'internal', 'restricted'].includes(classification) || !['active', 'archived'].includes(status)
        || typeof q !== 'string' || q.length > 100) throw new TypeError('Note filters are invalid.');
      const query = new URLSearchParams({ limit: '25', status });
      if (classification) query.set('classification', classification);
      if (q.trim()) query.set('q', q.trim());
      if (cursor) query.set('cursor', cursor);
      const body = await requestJson(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/notes?${query}`);
      return validateNotePage(body, claimId);
    },
    async createNote(claimId, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(claimId || '')) throw new TypeError('A valid claim ID is required.');
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)
        || Object.keys(fields).some((key) => !['title', 'body', 'classification'].includes(key))
        || typeof fields.title !== 'string' || !fields.title.trim() || fields.title.length > 160
        || typeof fields.body !== 'string' || !fields.body.trim() || fields.body.length > 5000
        || (fields.classification !== undefined && !['internal', 'restricted'].includes(fields.classification))) throw new TypeError('Note fields are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/notes`, {
        method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: fields, entity: 'note',
      });
      if (!validateNote(body, claimId)) throw new Error('La nota creada no pasó la validación del cliente.');
      return Object.freeze({ id: body.id, claimId: body.claimId, title: body.title, body: body.body, classification: body.classification, visibility: body.visibility, status: body.status, version: body.version, createdAt: body.createdAt, updatedAt: body.updatedAt });
    },
    async updateNote(claimId, noteId, version, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(claimId || '') || !UUID.test(noteId || '')) throw new TypeError('Valid claim and note IDs are required.');
      if (!Number.isSafeInteger(version) || version < 1 || !fields || typeof fields !== 'object' || Array.isArray(fields)
        || Object.keys(fields).some((key) => !['title', 'body', 'classification', 'status'].includes(key)) || !Object.keys(fields).length
        || (Object.hasOwn(fields, 'title') && (typeof fields.title !== 'string' || !fields.title.trim() || fields.title.length > 160))
        || (Object.hasOwn(fields, 'body') && (typeof fields.body !== 'string' || !fields.body.trim() || fields.body.length > 5000))
        || (Object.hasOwn(fields, 'classification') && !['internal', 'restricted'].includes(fields.classification))
        || (Object.hasOwn(fields, 'status') && !['active', 'archived'].includes(fields.status))) throw new TypeError('Note fields are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/notes/${encodeURIComponent(noteId)}`, {
        method: 'PATCH', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: fields, entity: 'note',
      });
      if (!validateNote(body, claimId) || body.id !== noteId) throw new Error('La nota actualizada no pasó la validación del cliente.');
      return Object.freeze({ id: body.id, claimId: body.claimId, title: body.title, body: body.body, classification: body.classification, visibility: body.visibility, status: body.status, version: body.version, createdAt: body.createdAt, updatedAt: body.updatedAt });
    },
    async updateClient(clientId, version, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(clientId || '')) throw new TypeError('A valid client ID is required.');
      if (!Number.isSafeInteger(version) || version < 1) throw new TypeError('A current client version is required.');
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new TypeError('Client fields are required.');
      if (Object.keys(fields).some((key) => !['displayName', 'email', 'phone'].includes(key))
        || (Object.hasOwn(fields, 'displayName') && (typeof fields.displayName !== 'string' || !fields.displayName.trim() || fields.displayName.length > 200))
        || (Object.hasOwn(fields, 'email') && !(fields.email === null || (typeof fields.email === 'string' && fields.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email))))
        || (Object.hasOwn(fields, 'phone') && !(fields.phone === null || (typeof fields.phone === 'string' && fields.phone.length <= 40)))
        || !Object.keys(fields).length) throw new TypeError('Client fields are invalid.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 128) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}`, {
        method: 'PATCH', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: fields, entity: 'client',
      });
      return validateClientProfile(body, clientId);
    },
    async deleteClient(clientId, version, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(clientId || '') || !Number.isSafeInteger(version) || version < 1) throw new TypeError('A valid client ID and current version are required.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 128) throw new TypeError('A valid idempotency key is required.');
      const response = await fetchImpl(`/v1/clients/${encodeURIComponent(clientId)}`, {
        method: 'DELETE', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { accept: 'application/json', 'x-ocs-agency-id': agencyId, 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey },
      });
      if (response.status === 401) throw Object.assign(new Error('La sesión expiró. Vuelve a iniciar sesión.'), { status: 401 });
      if (response.status === 403) throw Object.assign(new Error('Tu rol no tiene permiso para eliminar clientes.'), { status: 403 });
      if (response.status === 404) throw Object.assign(new Error('El cliente no existe o está fuera del alcance de tu rol.'), { status: 404 });
      if (response.status === 412) throw Object.assign(new Error('El perfil cambió desde que lo abriste. Actualiza la cartera y vuelve a intentarlo.'), { status: 412 });
      if (response.status === 409) throw Object.assign(new Error('La solicitud de eliminación no coincide con el intento anterior o cambió el acceso. Actualiza el perfil y confirma de nuevo.'), { status: 409 });
      if (!response.ok) throw Object.assign(new Error(`No se pudo eliminar el cliente (HTTP ${response.status}).`), { status: response.status });
      const body = await response.json();
      if (!body || body.id !== clientId || body.status !== 'deleted' || !Number.isSafeInteger(body.version) || body.version < version + 1) throw new Error('La respuesta de eliminación no pasó la validación del cliente.');
      return Object.freeze({ id: body.id, status: body.status, version: body.version });
    },
    async restoreClient(clientId, version, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(clientId || '') || !Number.isSafeInteger(version) || version < 1) throw new TypeError('A valid client ID and current version are required.');
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/clients/${encodeURIComponent(clientId)}/restore`, {
        method: 'POST', headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey }, body: {}, entity: 'client',
      });
      if (!body || body.id !== clientId || body.status !== 'active' || !Number.isSafeInteger(body.version) || body.version < version + 1
        || typeof body.updatedAt !== 'string' || !Number.isFinite(Date.parse(body.updatedAt))) throw new Error('La respuesta de restauración no pasó la validación del cliente.');
      return Object.freeze({ id: body.id, status: body.status, version: body.version, updatedAt: body.updatedAt });
    },
    async update(claimId, version, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (!UUID.test(claimId || '')) throw new TypeError('A valid claim ID is required.');
      if (!Number.isSafeInteger(version) || version < 1) throw new TypeError('A current claim version is required.');
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new TypeError('Claim fields are required.');
      const policyOnly=closedClientRelationObject(fields,['policyId'])&&(fields.policyId===null||UUID.test(fields.policyId));
      const holdersOnly=closedClientRelationObject(fields,['policyholderIds']);
      const payload=holdersOnly?{policyholderIds:canonicalClaimHolderIds(fields.policyholderIds)}:fields;
      if (!holdersOnly&&!policyOnly&&(Object.keys(fields).some((key) => !['lossType', 'lossDate', 'region'].includes(key))
        || !LOSS_TYPES.has(fields.lossType) || !/^\d{4}-\d{2}-\d{2}$/.test(fields.lossDate) || !/^[A-Z]{2}$/.test(fields.region))) {
        throw new TypeError('Claim fields are invalid.');
      }
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('A valid idempotency key is required.');
      const body = await requestMutation(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}`, {
        method: 'PATCH',
        headers: { 'if-match': `"${version}"`, 'idempotency-key': idempotencyKey },
        body: payload,
      });
      if(holdersOnly){
        if(!closedClientRelationObject(body,['id','clientId','version','policyholderIds'],['claimNumber','propertyId','policyId','lossType','lossDate','region','stage','status','assigneeMembershipId','createdAt'])||
          body.id!==claimId||!UUID.test(body.clientId)||!Number.isSafeInteger(body.version)||body.version!==version+1)throw Error('Invalid claim policyholder receipt.');
        const ids=canonicalClaimHolderIds(body.policyholderIds);
        if(ids.length!==payload.policyholderIds.length||ids.some((id,i)=>id!==payload.policyholderIds[i]))throw Error('Claim policyholder receipt mismatch.');
        return Object.freeze({id:claimId,clientId:body.clientId,version:body.version,policyholderIds:ids});
      }
      return policyOnly?projectClaimLink(body,claimId):validateClaimUpdate(body,claimId);
    },
  });
}

export {validateTask as validateStaffTaskRecord,projectTask as projectStaffTaskRecord};
