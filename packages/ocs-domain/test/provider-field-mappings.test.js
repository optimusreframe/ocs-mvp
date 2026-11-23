import assert from 'node:assert/strict';
import test from 'node:test';
import { projectProviderCustomFieldValues, validateProviderFieldMappings } from '../src/provider-field-mappings.js';

const definitions = [
  { entityType: 'client', fieldKey: 'preferred_language', fieldType: 'select', options: ['en', 'es'], required: false, classification: 'internal', status: 'active' },
  { entityType: 'claim', fieldKey: 'deductible_note', fieldType: 'text', options: [], required: false, classification: 'sensitive', status: 'active' },
  { entityType: 'client', fieldKey: 'hidden_value', fieldType: 'text', options: [], required: false, classification: 'restricted', status: 'active' },
  { entityType: 'claim', fieldKey: 'estimated_amount', fieldType: 'number', options: [], required: false, classification: 'internal', status: 'active' },
  { entityType: 'claim', fieldKey: 'inspection_complete', fieldType: 'boolean', options: [], required: false, classification: 'internal', status: 'active' },
];

test('provider custom mappings are allowlisted by active tenant fields and drop raw source keys', () => {
  const mappings = validateProviderFieldMappings([
    { sourceField: 'language', entityType: 'client', fieldKey: 'preferred_language' },
    { sourceField: 'claim_note', entityType: 'claim', fieldKey: 'deductible_note' },
  ], definitions);
  const projected = projectProviderCustomFieldValues({ language: 'es', claim_note: 'Synthetic note', unmapped: 'drop this' }, mappings, definitions);
  assert.deepEqual(projected, { client: { preferred_language: 'es' }, claim: { deductible_note: 'Synthetic note' } });
  assert.equal(JSON.stringify(projected).includes('unmapped'), false);
});

test('provider custom mappings reject restricted, archived, missing and non-editable fields', () => {
  for (const fieldKey of ['hidden_value', 'missing_field']) {
    assert.throws(() => validateProviderFieldMappings([{ sourceField: 'source', entityType: 'client', fieldKey }], definitions));
  }
  assert.throws(() => validateProviderFieldMappings([{ sourceField: 'source', entityType: 'client', fieldKey: 'preferred_language' }], [{ ...definitions[0], status: 'archived' }]));
  assert.throws(() => validateProviderFieldMappings([{ sourceField: 'source', entityType: 'client', fieldKey: 'preferred_language' }], [{ ...definitions[0], canEdit: false }]));
});

test('provider custom mappings reject sensitive source headers, ambiguity and malformed values', () => {
  for (const sourceField of ['email', 'bank_account', 'cheque_number', 'access_token']) {
    assert.throws(() => validateProviderFieldMappings([{ sourceField, entityType: 'client', fieldKey: 'preferred_language' }], definitions));
  }
  assert.throws(() => validateProviderFieldMappings([
    { sourceField: 'same', entityType: 'client', fieldKey: 'preferred_language' },
    { sourceField: 'same', entityType: 'claim', fieldKey: 'deductible_note' },
  ], definitions));
  const mapping = [{ sourceField: 'language', entityType: 'client', fieldKey: 'preferred_language' }];
  assert.throws(() => projectProviderCustomFieldValues({ language: 'fr' }, mapping, definitions));
  assert.throws(() => projectProviderCustomFieldValues({ language: { value: 'es' } }, mapping, definitions));
});

test('provider custom mappings normalize typed numeric and boolean source values', () => {
  const projected = projectProviderCustomFieldValues({ amount: '1250.5', complete: true }, [
    { sourceField: 'amount', entityType: 'claim', fieldKey: 'estimated_amount' },
    { sourceField: 'complete', entityType: 'claim', fieldKey: 'inspection_complete' },
  ], definitions);
  assert.deepEqual(projected.claim, { estimated_amount: 1250.5, inspection_complete: true });
  assert.throws(() => projectProviderCustomFieldValues({ amount: 'NaN', complete: 'maybe' }, [
    { sourceField: 'amount', entityType: 'claim', fieldKey: 'estimated_amount' },
    { sourceField: 'complete', entityType: 'claim', fieldKey: 'inspection_complete' },
  ], definitions));
});
