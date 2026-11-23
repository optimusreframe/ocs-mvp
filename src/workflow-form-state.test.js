import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWorkflowForm, workflowLineRange } from './workflow-form-state.js';

const validForm = {
  name: 'Water loss intake',
  initialStage: 'intake',
  stagesText: 'intake|Intake\nreview|Review',
  transitionsText: 'submit_for_review|intake|review|estimate',
};

test('workflow editor parses valid stages and document gates into the API payload shape', () => {
  const result = parseWorkflowForm(validForm);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, {
    name: 'Water loss intake',
    initialStage: 'intake',
    stages: [{ key: 'intake', label: 'Intake' }, { key: 'review', label: 'Review' }],
    transitions: [{ key: 'submit_for_review', from: 'intake', to: 'review', requiredDocumentTypes: ['estimate'] }],
  });
});

test('workflow editor points to duplicate stage and transition keys by textarea line', () => {
  const result = parseWorkflowForm({
    ...validForm,
    stagesText: 'intake|Intake\nreview|Review\nintake|Duplicate intake',
    transitionsText: 'submit_for_review|intake|review\nsubmit_for_review|review|intake',
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors.filter((error) => /repetida/.test(error.message)).map(({ field, line }) => ({ field, line })), [
    { field: 'stages', line: 3 },
    { field: 'transitions', line: 2 },
  ]);
});

test('workflow editor explains missing initial stage, malformed node, transition, and document keys', () => {
  const result = parseWorkflowForm({
    ...validForm,
    initialStage: 'missing',
    stagesText: 'intake|Intake\nBad Key|',
    transitionsText: 'broken|missing|intake|bad type',
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'initialStage' && /no aparece en la lista/.test(error.message)));
  assert.ok(result.errors.some((error) => error.field === 'stages' && error.line === 2 && /clave/.test(error.message)));
  assert.ok(result.errors.some((error) => error.field === 'stages' && error.line === 2 && /nombre de fase/.test(error.message)));
  assert.ok(result.errors.some((error) => error.field === 'transitions' && error.line === 1 && /fase de origen/.test(error.message)));
  assert.ok(result.errors.some((error) => error.field === 'transitions' && error.line === 1 && /documento/.test(error.message)));
});

test('workflow editor reports empty required name and initial stage through its accessible validation result', () => {
  const result = parseWorkflowForm({ ...validForm, name: '   ', initialStage: '' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'name' && /1 a 120 caracteres/.test(error.message)));
  assert.ok(result.errors.some((error) => error.field === 'initialStage' && /Selecciona una fase inicial/.test(error.message)));
});

test('workflow editor locates invalid document requirements and a gate over the API limit', () => {
  const moreThanTwenty = Array.from({ length: 21 }, (_, index) => `doc_${index}`).join(',');
  const result = parseWorkflowForm({
    ...validForm,
    transitionsText: `submit_for_review|intake|review|bad type\nsecond_gate|intake|review|${moreThanTwenty}`,
  });
  assert.ok(result.errors.some((error) => error.field === 'transitions' && error.line === 1 && /clave válida/.test(error.message)));
  assert.ok(result.errors.some((error) => error.field === 'transitions' && error.line === 2 && /máximo 20 tipos/.test(error.message)));
});

test('workflow editor returns the exact source range for a reported textarea line', () => {
  assert.deepEqual(workflowLineRange('first\nsecond\nthird', 2), { start: 6, end: 12 });
  assert.deepEqual(workflowLineRange('first\nsecond', 4), { start: 13, end: 13 });
});

test('workflow editor rejects extra transition columns on the source line', () => {
  const result = parseWorkflowForm({ ...validForm, transitionsText: 'submit_for_review|intake|review|estimate|unexpected' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'transitions' && error.line === 1 && /cuatro columnas/.test(error.message)));
});
