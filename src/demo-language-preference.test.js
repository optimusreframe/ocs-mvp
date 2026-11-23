import test from 'node:test';
import assert from 'node:assert/strict';
import { preferredDemoLanguage } from './demo-language-preference.js';

test('startup uses the saved supported interface language before the device locale', () => {
  const storage = { getItem: () => JSON.stringify({ uiLanguage: 'es-MX' }) };
  assert.equal(preferredDemoLanguage(storage, 'en-US'), 'es');
  assert.equal(preferredDemoLanguage({ getItem: () => JSON.stringify({ uiLanguage: 'en-GB' }) }, 'es-MX'), 'en');
});

test('startup falls back to device locale for missing or invalid demo state', () => {
  assert.equal(preferredDemoLanguage({ getItem: () => null }, 'es-PR'), 'es');
  assert.equal(preferredDemoLanguage({ getItem: () => JSON.stringify({ uiLanguage: 'fr' }) }, 'es-PR'), 'es');
  assert.equal(preferredDemoLanguage({ getItem: () => '{' }, 'es-PR'), 'es');
  assert.equal(preferredDemoLanguage({ getItem: () => { throw new Error('storage unavailable'); } }, 'es-PR'), 'es');
});

test('startup negotiates the first supported device language when the primary locale is unsupported', () => {
  assert.equal(preferredDemoLanguage({ getItem: () => null }, ['fr-FR', 'es-MX', 'en-US']), 'es');
  assert.equal(preferredDemoLanguage({ getItem: () => null }, ['fr-FR', 'en-GB']), 'en');
  assert.equal(preferredDemoLanguage({ getItem: () => null }, ['es-PR', 'en-US']), 'es');
});

test('saved interface language still takes precedence over the device language list', () => {
  assert.equal(preferredDemoLanguage({ getItem: () => JSON.stringify({ uiLanguage: 'en-GB' }) }, ['es-MX', 'en-US']), 'en');
});
