import { DomainError } from './errors.js';

const keyPattern = /^[a-z][a-z0-9_-]{0,39}$/;
const fail = (message) => { throw new DomainError('VALIDATION_ERROR', message, 400); };

/** Validate a tenant workflow draft. Drafts are preview-only and cannot activate claim transitions. */
export function validateWorkflowDraft(input, current = {}) {
  const name = String(input.name ?? current.name ?? '').trim();
  const initialStage = String(input.initialStage ?? current.initialStage ?? '').trim();
  const stages = input.stages ?? current.stages;
  const transitions = input.transitions ?? current.transitions;
  if (!name || name.length > 120) fail('Workflow name must contain 1–120 characters.');
  if (!Array.isArray(stages) || stages.length < 1 || stages.length > 30) fail('Workflow must contain 1–30 stages.');
  if (!Array.isArray(transitions) || transitions.length > 100) fail('Workflow must contain no more than 100 transitions.');
  const normalizedStages = stages.map((stage) => {
    const key = String(stage?.key ?? '').trim();
    const label = String(stage?.label ?? '').trim();
    if (!keyPattern.test(key) || !label || label.length > 80) fail('Each stage needs a valid key and a label of 1–80 characters.');
    return { key, label };
  });
  const keys = normalizedStages.map((stage) => stage.key);
  if (new Set(keys).size !== keys.length) fail('Stage keys must be unique.');
  if (!keys.includes(initialStage)) fail('Initial stage must match a workflow stage.');
  const normalizedTransitions = transitions.map((transition) => {
    const key = String(transition?.key ?? '').trim();
    const from = String(transition?.from ?? '').trim();
    const to = String(transition?.to ?? '').trim();
    const requiredDocumentTypes = transition?.requiredDocumentTypes ?? [];
    if (!keyPattern.test(key) || !keys.includes(from) || !keys.includes(to) || from === to) fail('Each transition needs a unique key and valid distinct stages.');
    if (!Array.isArray(requiredDocumentTypes) || requiredDocumentTypes.length > 20 || requiredDocumentTypes.some((type) => typeof type !== 'string' || !keyPattern.test(type))) fail('Required document types must be valid keys.');
    return { key, from, to, requiredDocumentTypes: [...new Set(requiredDocumentTypes)] };
  });
  if (new Set(normalizedTransitions.map((transition) => transition.key)).size !== normalizedTransitions.length) fail('Transition keys must be unique.');
  if (JSON.stringify(normalizedStages).length + JSON.stringify(normalizedTransitions).length > 24000) fail('Workflow configuration is too large.');
  return { name, initialStage, stages: normalizedStages, transitions: normalizedTransitions };
}
