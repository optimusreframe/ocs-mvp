import {validateWorkflowDraft} from '../packages/ocs-domain/src/workflow-drafts.js';
const keyPattern = /^[a-z][a-z0-9_-]{0,39}$/;

function nonEmptyLines(value) {
  return String(value ?? '').split('\n').flatMap((raw, index) => {
    const text = raw.trim();
    return text ? [{ line: index + 1, parts: text.split('|').map((part) => part.trim()) }] : [];
  });
}

export function workflowLineRange(value, line) {
  const text = String(value ?? '');
  const lines = text.split('\n');
  const start = lines.slice(0, Math.max(0, line - 1)).reduce((total, part) => total + part.length + 1, 0);
  return { start, end: start + (lines[line - 1]?.length ?? 0) };
}

export function parseWorkflowForm({ name, initialStage, stagesText, transitionsText }) {
  const errors = [];
  const addError = (field, line, code, message) => errors.push({ field, line, code, message });
  const normalizedName = String(name ?? '').trim();
  const normalizedInitial = String(initialStage ?? '').trim();
  const stageLines = nonEmptyLines(stagesText);
  const transitionLines = nonEmptyLines(transitionsText);

  if (!normalizedName || normalizedName.length > 120) addError('name', null, 'name_length', 'Escribe un nombre de 1 a 120 caracteres.');
  if (stageLines.length < 1 || stageLines.length > 30) addError('stages', null, 'stage_count', 'Incluye entre 1 y 30 fases.');
  if (transitionLines.length > 100) addError('transitions', null, 'transition_count', 'Incluye como máximo 100 transiciones.');

  const stages = [];
  const stageKeys = new Set();
  for (const { line, parts } of stageLines) {
    const key = parts[0] ?? '';
    const label = parts.slice(1).join('|').trim();
    if (!keyPattern.test(key)) addError('stages', line, 'stage_key', `La clave “${key || '(vacía)'}” debe comenzar con minúscula y usar solo letras, números, guion o guion bajo (máx. 40).`);
    if (!label || label.length > 80) addError('stages', line, 'stage_label', 'Añade un nombre de fase de 1 a 80 caracteres después de “|”.');
    if (stageKeys.has(key)) addError('stages', line, 'stage_duplicate', `La clave “${key}” está repetida; cada fase necesita una clave única.`);
    stageKeys.add(key);
    stages.push({ key, label });
  }

  if (!normalizedInitial || !stageKeys.has(normalizedInitial)) addError('initialStage', null, 'initial_stage', normalizedInitial ? `La fase inicial “${normalizedInitial}” no aparece en la lista de fases.` : 'Selecciona una fase inicial.');

  const transitions = [];
  const transitionKeys = new Set();
  for (const { line, parts } of transitionLines) {
    const [key = '', from = '', to = '', docs = ''] = parts;
    if (parts.length < 3) addError('transitions', line, 'transition_columns_min', 'Usa el formato clave|desde|hacia|documentos opcionales.');
    if (parts.length > 4) addError('transitions', line, 'transition_columns_max', 'Usa como máximo cuatro columnas: clave|desde|hacia|documentos opcionales.');
    if (!keyPattern.test(key)) addError('transitions', line, 'transition_key', `La clave “${key || '(vacía)'}” debe comenzar con minúscula y usar solo letras, números, guion o guion bajo (máx. 40).`);
    if (transitionKeys.has(key)) addError('transitions', line, 'transition_duplicate', `La clave de transición “${key}” está repetida.`);
    transitionKeys.add(key);
    if (!stageKeys.has(from)) addError('transitions', line, 'transition_from', `La fase de origen “${from || '(vacía)'}” no existe; revisa la columna “desde”.`);
    if (!stageKeys.has(to)) addError('transitions', line, 'transition_to', `La fase de destino “${to || '(vacía)'}” no existe; revisa la columna “hacia”.`);
    if (from && from === to) addError('transitions', line, 'transition_distinct', 'El origen y el destino deben ser fases distintas.');
    const requiredDocumentTypes = docs.split(',').map((value) => value.trim()).filter(Boolean);
    if (requiredDocumentTypes.length > 20) addError('transitions', line, 'document_count', 'Indica como máximo 20 tipos de documentos.');
    for (const documentType of requiredDocumentTypes) {
      if (!keyPattern.test(documentType)) addError('transitions', line, 'document_key', `El tipo de documento “${documentType}” no es una clave válida.`);
    }
    transitions.push({ key, from, to, requiredDocumentTypes: [...new Set(requiredDocumentTypes)] });
  }

  let value = { name: normalizedName, initialStage: normalizedInitial, stages, transitions };
  if (!errors.length) {
    try { value = validateWorkflowDraft(value); }
    catch { addError('transitions', null, 'configuration_size', 'La configuración es demasiado extensa. Reduce fases, transiciones o documentos requeridos.'); }
  }
  return { ok: errors.length === 0, errors, value };
}

const englishErrors = Object.freeze({
  name_length: 'Enter a workflow name of 1–120 characters.',
  stage_count: 'Include 1–30 stages, one per line.',
  transition_count: 'Include no more than 100 transitions.',
  stage_key: 'Stage keys must start with a lowercase letter and contain only lowercase letters, digits, hyphens or underscores (maximum 40 characters).',
  stage_label: 'Add a stage label of 1–80 characters after the pipe separator.',
  stage_duplicate: 'Each stage key must be unique; remove or rename this duplicate.',
  initial_stage: 'Enter an initial stage key that appears in the stages list.',
  transition_columns_min: 'Use key|from|to, with an optional fourth column for document types.',
  transition_columns_max: 'Use at most four columns: key|from|to|document types.',
  transition_key: 'Transition keys must start with a lowercase letter and contain only lowercase letters, digits, hyphens or underscores (maximum 40 characters).',
  transition_duplicate: 'Each transition key must be unique; remove or rename this duplicate.',
  transition_from: 'The source stage key must appear in the stages list.',
  transition_to: 'The destination stage key must appear in the stages list.',
  transition_distinct: 'Choose different source and destination stages.',
  document_count: 'Use no more than 20 document types per transition.',
  document_key: 'Document types must be lowercase keys starting with a letter, using only letters, digits, hyphens or underscores (maximum 40 characters).',
  configuration_size: 'The configuration is too large. Reduce stages, transitions or required document types.',
});
export function workflowFormErrorMessage(error, language = 'es') {
  if (language === 'es') return typeof error?.message === 'string' ? error.message : 'Revisa este campo.';
  return Object.hasOwn(englishErrors, error?.code) ? englishErrors[error.code] : 'Check this field.';
}
