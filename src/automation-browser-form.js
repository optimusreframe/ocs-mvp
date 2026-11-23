import { buildAutomationActionFromForm } from './automation-form-state.js';

const operators = new Set(['eq', 'neq', 'in', 'not_in']);
const automationStatuses = new Set(['draft', 'active', 'paused', 'archived']);
const allowedStatusTransitions = Object.freeze({
  draft: new Set(['active', 'archived']),
  active: new Set(['paused', 'archived']),
  paused: new Set(['active', 'archived']),
  archived: new Set(['draft']),
});

export function createAutomationBrowserVersionSnapshot(rule, { id, createdAt = Date.now(), reason = 'updated' } = {}) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)
      || typeof rule.id !== 'string' || !rule.id.trim()
      || !automationStatuses.has(rule.status) || !Number.isInteger(rule.version) || rule.version < 1
      || typeof rule.name !== 'string' || typeof rule.trigger !== 'string'
      || !Array.isArray(rule.conditions) || !Array.isArray(rule.actions)
      || typeof id !== 'string' || !id.trim() || !Number.isFinite(createdAt)
      || typeof reason !== 'string' || !reason.trim()) return null;
  return {
    id,
    ruleId: rule.id,
    name: rule.name,
    trigger: rule.trigger,
    status: rule.status,
    version: rule.version,
    conditions: rule.conditions.map((condition) => ({ ...condition, value: Array.isArray(condition.value) ? [...condition.value] : condition.value })),
    actions: rule.actions.map((action) => ({ ...action })),
    reason,
    createdAt,
  };
}

export function transitionAutomationBrowserRule(rule, nextStatus, { id, now = Date.now() } = {}) {
  if (!automationStatuses.has(nextStatus) || !allowedStatusTransitions[rule?.status]?.has(nextStatus)) return null;
  const snapshot = createAutomationBrowserVersionSnapshot(rule, { id, createdAt: now, reason: `status:${rule.status}->${nextStatus}` });
  if (!snapshot) return null;
  return {
    snapshot,
    rule: { ...rule, status: nextStatus, version: rule.version + 1, updatedAt: now },
  };
}

export function normalizeAutomationBrowserStorage(value) {
  if (Array.isArray(value)) return { items: value, versions: [], runs: [], proposals: [] };
  return {
    items: Array.isArray(value?.items) ? value.items : [],
    versions: Array.isArray(value?.versions) ? value.versions : [],
    runs: Array.isArray(value?.runs) ? value.runs : [],
    proposals: Array.isArray(value?.proposals) ? value.proposals : [],
  };
}

export function parseAutomationBrowserForm({ name, trigger, conditionsText, actionsText, knownFields = {} } = {}) {
  const errors = [];
  const normalizedName = String(name ?? '').trim();
  const normalizedTrigger = String(trigger ?? '').trim();
  if (!normalizedName || normalizedName.length > 120) errors.push({ field: 'name', line: null, message: 'Escribe un nombre de 1 a 120 caracteres.' });
  if (!Array.isArray(knownFields[normalizedTrigger])) errors.push({ field: 'trigger', line: null, message: 'Selecciona un evento compatible.' });

  const conditions = String(conditionsText ?? '').split('\n').flatMap((line, index) => {
    const text = line.trim();
    if (!text) return [];
    const [field = '', operator = '', ...valueParts] = text.split('|').map((part) => part.trim());
    const rawValue = valueParts.join('|').trim();
    if (!knownFields[normalizedTrigger]?.includes(field)) errors.push({ field: 'conditions', line: index + 1, message: `El campo “${field || '(vacío)'}” no corresponde al evento.` });
    if (!operators.has(operator)) errors.push({ field: 'conditions', line: index + 1, message: 'Usa eq, neq, in o not_in.' });
    const value = ['in', 'not_in'].includes(operator) ? rawValue.split(',').map((part) => part.trim()).filter(Boolean) : rawValue;
    if (['in', 'not_in'].includes(operator) ? !value.length : !rawValue) errors.push({ field: 'conditions', line: index + 1, message: 'Añade un valor de condición.' });
    return [{ field, operator, value }];
  });
  if (!conditions.length) errors.push({ field: 'conditions', line: null, message: 'Añade al menos una condición.' });
  if (conditions.length > 20) errors.push({ field: 'conditions', line: null, message: 'Incluye como máximo 20 condiciones.' });

  const actions = String(actionsText ?? '').split('\n').flatMap((line, index) => {
    const text = line.trim();
    if (!text) return [];
    const [kind = '', second = '', third = '', ...rest] = text.split('|').map((part) => part.trim());
    try {
      if (kind === 'task') {
        const title = [third, ...rest].join('|').trim();
        return [buildAutomationActionFromForm({ type: 'create_task_draft', title, priority: second })];
      }
      if (kind === 'approval') {
        const isAi = second === 'ai_proposal';
        const actionScope = isAi ? third : '';
        const summary = (isAi ? rest : [third, ...rest]).join('|').trim();
        return [buildAutomationActionFromForm({ type: 'request_human_approval', approvalActionType: second, actionScope, summary })];
      }
      throw new Error('Usa task|prioridad|título o approval|tipo|resumen; para ai_proposal incluye el scope.');
    } catch (error) {
      errors.push({ field: 'actions', line: index + 1, message: error.message });
      return [];
    }
  });
  if (!actions.length) errors.push({ field: 'actions', line: null, message: 'Añade al menos una propuesta.' });
  if (actions.length > 10) errors.push({ field: 'actions', line: null, message: 'Incluye como máximo 10 propuestas.' });

  return {
    ok: errors.length === 0,
    errors,
    value: { name: normalizedName, trigger: normalizedTrigger, conditions, actions },
  };
}

export function automationBrowserActionLine(action) {
  if (action?.type === 'create_task_draft') return `task|${action.priority}|${action.title}`;
  if (action?.type === 'request_human_approval') {
    return action.actionType === 'ai_proposal'
      ? `approval|ai_proposal|${action.actionScope}|${action.summary}`
      : `approval|${action.actionType}|${action.summary}`;
  }
  return '';
}

export function createAutomationDraftFromVersion(snapshot, { id, now = Date.now(), knownFields = {} } = {}) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
  if (typeof id !== 'string' || !id.trim() || typeof snapshot.name !== 'string' || !snapshot.name.trim() || typeof snapshot.trigger !== 'string' || !Number.isInteger(snapshot.version) || snapshot.version < 1) return null;
  if (!Array.isArray(snapshot.conditions) || !Array.isArray(snapshot.actions)) return null;
  const conditionsText = snapshot.conditions.map((condition) => `${condition.field}|${condition.operator}|${Array.isArray(condition.value) ? condition.value.join(',') : condition.value}`).join('\n');
  const actionsText = snapshot.actions.map(automationBrowserActionLine).join('\n');
  const parsed = parseAutomationBrowserForm({ name: `${snapshot.name} · borrador desde v${snapshot.version}`, trigger: snapshot.trigger, knownFields, conditionsText, actionsText });
  if (!parsed.ok) return null;
  return { id, ...parsed.value, status: 'draft', version: 1, createdAt: now, updatedAt: now, restoredFromVersion: snapshot.version };
}
