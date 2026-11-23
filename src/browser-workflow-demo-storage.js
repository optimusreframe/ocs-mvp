import { AUTOMATION_EVENT_FIELDS } from './automation-event-catalog.js';
import { automationBrowserActionLine, parseAutomationBrowserForm } from './automation-browser-form.js';
import { parseWorkflowForm } from './workflow-form-state.js';

const AUTOMATION_KEY = 'ocs.automation.browser-demo.v1';
const WORKFLOW_KEY = 'ocs.workflow.browser-demo.v1';
const VERSION = 2;
const AUTOMATION_FIELDS = AUTOMATION_EVENT_FIELDS;
const AUTOMATION_EMPTY = Object.freeze({ items: [], versions: [], runs: [], proposals: [] });
const WORKFLOW_EMPTY = Object.freeze({ items: [], versions: [] });

function emptyDocument() { return { version: VERSION, byAgency: {} }; }
function isObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
function validText(value, max) { return typeof value === 'string' && value.trim().length > 0 && value.length <= max; }
function uniqueIds(items) { return new Set(items.map(item => item.id)).size === items.length; }
function statuses(value, allowed) { return allowed.has(value); }

function readDocument(storage, key, legacyShape) {
  const raw = storage.getItem(key);
  if (raw === null) return { document: emptyDocument(), legacy: false };
  const parsed = JSON.parse(raw);
  if (legacyShape(parsed)) return { document: emptyDocument(), legacy: true };
  if (parsed?.version !== VERSION || !isObject(parsed.byAgency)) throw new TypeError('El almacenamiento de la demo no tiene un formato válido.');
  return { document: parsed, legacy: false };
}

function automationRule(rule) {
  if (!isObject(rule) || !validText(rule.id, 200) || !statuses(rule.status, new Set(['draft', 'active', 'paused', 'archived']))
    || !Number.isSafeInteger(rule.version) || rule.version < 1 || !Number.isFinite(rule.createdAt) || !Number.isFinite(rule.updatedAt)) return false;
  const conditionsText = Array.isArray(rule.conditions) ? rule.conditions.map(row => `${row.field}|${row.operator}|${Array.isArray(row.value) ? row.value.join(',') : row.value}`).join('\n') : '';
  const actionsText = Array.isArray(rule.actions) ? rule.actions.map(automationBrowserActionLine).join('\n') : '';
  const parsed = parseAutomationBrowserForm({ name: rule.name, trigger: rule.trigger, conditionsText, actionsText, knownFields: AUTOMATION_FIELDS });
  return parsed.ok && JSON.stringify(parsed.value.conditions) === JSON.stringify(rule.conditions)
    && JSON.stringify(parsed.value.actions) === JSON.stringify(rule.actions);
}

function automationVersion(item) {
  return isObject(item) && validText(item.id, 200) && validText(item.ruleId, 200) && validText(item.reason, 120)
    && Number.isFinite(item.createdAt) && automationRule({ ...item, id: item.ruleId, createdAt: item.createdAt, updatedAt: item.createdAt });
}

function validAction(action) {
  if (!isObject(action)) return false;
  if (action.type === 'create_task_draft') return validText(action.title, 200) && new Set(['low', 'normal', 'high', 'urgent']).has(action.priority);
  return action.type === 'request_human_approval' && validText(action.actionType, 80) && validText(action.summary, 2000);
}

function automationProposal(item) {
  return isObject(item) && validText(item.id, 240) && validText(item.runId, 200) && validText(item.ruleId, 200)
    && validText(item.ruleName, 120) && Number.isSafeInteger(item.ruleVersion) && item.ruleVersion > 0
    && typeof item.claimRef === 'string' && item.claimRef.length <= 120 && validAction(item.action)
    && new Set(['pending_review', 'approved_demo', 'applied_demo', 'rejected_demo']).has(item.status)
    && Number.isFinite(item.createdAt) && Number.isFinite(item.updatedAt)
    && (item.reviewedAt === undefined || Number.isFinite(item.reviewedAt))
    && (item.externalEffects === undefined || item.externalEffects === 0);
}

function automationRun(item) {
  return isObject(item) && validText(item.id, 200) && validText(item.ruleId, 200) && validText(item.ruleName, 120)
    && Number.isSafeInteger(item.ruleVersion) && item.ruleVersion > 0 && Object.hasOwn(AUTOMATION_FIELDS, item.trigger)
    && isObject(item.event) && Object.entries(item.event).every(([field,value]) => AUTOMATION_FIELDS[item.trigger].includes(field) && validText(value,255))
    && AUTOMATION_FIELDS[item.trigger].filter(field => !['clientId', 'parentType', ...(item.trigger.startsWith('task.') ? ['claimId'] : [])].includes(field)).every(field => validText(item.event[field], 255))
    && (item.trigger.startsWith('task.') ? (!item.event.claimId || !item.event.clientId) && (item.event.parentType === undefined ? validText(item.event.claimId, 255) : item.event.parentType === (item.event.claimId ? 'claim' : item.event.clientId ? 'client' : 'agency')) : true)
    && typeof item.matched === 'boolean' && Array.isArray(item.proposalIds) && item.proposalIds.length <= 10
    && item.proposalIds.every(id => validText(id, 240)) && Number.isFinite(item.createdAt)
    && item.executionEnabled === false && item.externalEffects === 0;
}

function automationSnapshot(value) {
  return isObject(value) && Array.isArray(value.items) && Array.isArray(value.versions)
    && Array.isArray(value.runs) && Array.isArray(value.proposals)
    && value.items.length <= 200 && value.versions.length <= 1000 && value.runs.length <= 500 && value.proposals.length <= 1000
    && value.items.every(automationRule) && uniqueIds(value.items)
    && value.versions.every(automationVersion) && uniqueIds(value.versions)
    && value.runs.every(automationRun) && uniqueIds(value.runs)
    && value.proposals.every(automationProposal) && uniqueIds(value.proposals);
}

function workflowValue(item) {
  if (!isObject(item) || !validText(item.id, 200) || !new Set(['draft', 'published', 'archived']).has(item.status)
    || !Number.isSafeInteger(item.version) || item.version < 1 || !Number.isFinite(item.createdAt) || !Number.isFinite(item.updatedAt)) return false;
  const stagesText = Array.isArray(item.stages) ? item.stages.map(stage => `${stage.key}|${stage.label}`).join('\n') : '';
  const transitionsText = Array.isArray(item.transitions) ? item.transitions.map(edge => `${edge.key}|${edge.from}|${edge.to}|${edge.requiredDocumentTypes?.join(',') || ''}`).join('\n') : '';
  const parsed = parseWorkflowForm({ name: item.name, initialStage: item.initialStage, stagesText, transitionsText });
  return parsed.errors.length === 0 && JSON.stringify(parsed.value.stages) === JSON.stringify(item.stages)
    && JSON.stringify(parsed.value.transitions) === JSON.stringify(item.transitions);
}

function workflowVersion(item) {
  return isObject(item) && validText(item.id, 200) && validText(item.workflowId, 200)
    && workflowValue({ ...item, id: item.workflowId, status: 'published', updatedAt: item.createdAt });
}

function workflowSnapshot(value) {
  return isObject(value) && Array.isArray(value.items) && Array.isArray(value.versions)
    && value.items.length <= 200 && value.versions.length <= 1000
    && value.items.every(workflowValue) && uniqueIds(value.items)
    && value.versions.every(workflowVersion) && uniqueIds(value.versions);
}

function agencyItems(storage, key, agencyId, legacyShape, validate, empty) {
  if (!storage || typeof storage.getItem !== 'function' || typeof agencyId !== 'string' || !agencyId.trim()) throw new TypeError('A browser storage adapter and agency ID are required.');
  const { document, legacy } = readDocument(storage, key, legacyShape);
  if (legacy) return { ...empty, legacy: true, invalid: false };
  const snapshot = document.byAgency[agencyId] ?? empty;
  if (!validate(snapshot)) return { ...empty, legacy: false, invalid: true };
  return { ...snapshot, legacy: false, invalid: false };
}

function writeAgencyItems(storage, key, agencyId, snapshot, legacyShape, validate) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function' || typeof agencyId !== 'string' || !agencyId.trim() || !validate(snapshot)) {
    throw new TypeError('A valid agency-scoped demo snapshot is required.');
  }
  const { document, legacy } = readDocument(storage, key, legacyShape);
  if (legacy) throw new TypeError('Los datos demo anteriores no tienen una agencia identificable; restablece el almacenamiento antes de guardar.');
  const next = { ...document, byAgency: { ...document.byAgency, [agencyId]: snapshot } };
  storage.setItem(key, JSON.stringify(next));
  return next;
}

function resetAgencyItems(storage, key, agencyId) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function' || typeof storage.removeItem !== 'function' || typeof agencyId !== 'string' || !agencyId.trim()) {
    throw new TypeError('A writable browser storage adapter and agency ID are required.');
  }
  let parsed;
  try { parsed = readDocument(storage, key, () => false); }
  catch { storage.removeItem(key); return emptyDocument(); }
  const { document, legacy } = parsed;
  if (legacy) { storage.removeItem(key); return emptyDocument(); }
  const byAgency = { ...document.byAgency };
  delete byAgency[agencyId];
  const next = { ...document, byAgency };
  storage.setItem(key, JSON.stringify(next));
  return next;
}

const isLegacyAutomation = value => Array.isArray(value) || (isObject(value) && Array.isArray(value.items) && Array.isArray(value.versions));
const isLegacyWorkflow = value => isObject(value) && Array.isArray(value.items) && Array.isArray(value.versions);

export function readAutomationBrowserDemo(storage, agencyId) { return agencyItems(storage, AUTOMATION_KEY, agencyId, isLegacyAutomation, automationSnapshot, AUTOMATION_EMPTY); }
export function writeAutomationBrowserDemo(storage, agencyId, snapshot) { return writeAgencyItems(storage, AUTOMATION_KEY, agencyId, snapshot, isLegacyAutomation, automationSnapshot); }
export function resetAutomationBrowserDemo(storage, agencyId) { return resetAgencyItems(storage, AUTOMATION_KEY, agencyId); }
export function readWorkflowBrowserDemo(storage, agencyId) { return agencyItems(storage, WORKFLOW_KEY, agencyId, isLegacyWorkflow, workflowSnapshot, WORKFLOW_EMPTY); }
export function writeWorkflowBrowserDemo(storage, agencyId, snapshot) { return writeAgencyItems(storage, WORKFLOW_KEY, agencyId, snapshot, isLegacyWorkflow, workflowSnapshot); }
export function resetWorkflowBrowserDemo(storage, agencyId) { return resetAgencyItems(storage, WORKFLOW_KEY, agencyId); }

/** Publish a proposed workflow snapshot to view state only after persistence succeeds. */
export function commitWorkflowBrowserDemoSnapshot(currentSnapshot, nextSnapshot, persist) {
  if (!workflowSnapshot(currentSnapshot) || !workflowSnapshot(nextSnapshot) || typeof persist !== 'function') {
    return { snapshot: currentSnapshot, persisted: false };
  }
  try {
    if (persist(nextSnapshot)) return { snapshot: nextSnapshot, persisted: true };
  } catch {
    // The persistence adapter retains the user-facing error; keep the confirmed snapshot here.
  }
  return { snapshot: currentSnapshot, persisted: false };
}

/** Persist all editable automation demo collections before publishing candidate state to the UI. */
export function commitAutomationBrowserDemoSnapshot(currentSnapshot, nextSnapshot, persist) {
  if (!automationSnapshot(currentSnapshot) || !automationSnapshot(nextSnapshot) || typeof persist !== 'function') {
    return { snapshot: currentSnapshot, persisted: false };
  }
  try {
    if (persist(nextSnapshot)) return { snapshot: nextSnapshot, persisted: true };
  } catch {
    // Preserve the confirmed local state; the adapter supplies the visible persistence error.
  }
  return { snapshot: currentSnapshot, persisted: false };
}
