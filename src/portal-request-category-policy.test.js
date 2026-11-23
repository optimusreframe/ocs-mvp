import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePortalRequestCategoryState } from './portal-request-category-policy.js';

test('request category visibility applies request, appointment, document, and support policies independently', () => {
  const all = resolvePortalRequestCategoryState({}, 'appointment');
  assert.deepEqual(all.enabledCategories, ['general', 'appointment', 'documents', 'other']);
  assert.equal(all.selectedCategory, 'appointment');
  assert.equal(all.hasEnabledCategory, true);

  const filtered = resolvePortalRequestCategoryState({ requests: true, appointments: false, documents: true, support: false }, 'appointment');
  assert.deepEqual(filtered.enabledCategories, ['documents']);
  assert.equal(filtered.selectedCategory, 'documents', 'an invalid current selection falls back to the first permitted type');
  assert.equal(filtered.hasEnabledCategory, true);
});

test('disabling all request surfaces leaves no selected type and no submit path', () => {
  for (const preferences of [
    { requests: false },
    { requests: true, appointments: false, documents: false, support: false },
  ]) {
    const result = resolvePortalRequestCategoryState(preferences, 'general');
    assert.deepEqual(result.enabledCategories, []);
    assert.equal(result.selectedCategory, '');
    assert.equal(result.hasEnabledCategory, false);
  }
});

test('changing a hidden category preserves a still-permitted current selection', () => {
  const result = resolvePortalRequestCategoryState({ requests: true, appointments: false, documents: true, support: true }, 'general');
  assert.deepEqual(result.enabledCategories, ['general', 'documents', 'other']);
  assert.equal(result.selectedCategory, 'general');
});

test('all request visibility combinations return exactly the categories the agency enabled', () => {
  const keys = ['requests', 'appointments', 'documents', 'support'];
  const mayUse = (category, preferences) => preferences.requests
    && (category === 'appointment' ? preferences.appointments
      : category === 'documents' ? preferences.documents
        : preferences.support);
  const categories = ['general', 'appointment', 'documents', 'other'];
  for (let mask = 0; mask < 16; mask += 1) {
    const preferences = Object.fromEntries(keys.map((key, index) => [key, Boolean(mask & (1 << index))]));
    const actual = resolvePortalRequestCategoryState(preferences, 'appointment');
    const expected = categories.filter((category) => mayUse(category, preferences));
    assert.deepEqual(actual.enabledCategories, expected, `visibility combination ${JSON.stringify(preferences)}`);
    assert.equal(actual.hasEnabledCategory, expected.length > 0);
    assert.equal(actual.selectedCategory, expected.includes('appointment') ? 'appointment' : expected[0] || '');
  }
});
