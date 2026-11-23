import test from 'node:test';
import assert from 'node:assert/strict';
import { applyThemePreference, nextThemeMode, normalizeThemeMode, resolveTheme } from './theme-preference.js';

test('theme mode safely falls back to system and cycles through overrides', () => {
  assert.equal(normalizeThemeMode('unknown'), 'system');
  assert.equal(nextThemeMode('system'), 'light');
  assert.equal(nextThemeMode('light'), 'dark');
  assert.equal(nextThemeMode('dark'), 'system');
});

test('system preference resolves light and dark while explicit modes override it', () => {
  assert.equal(resolveTheme('system', 'dark'), 'dark');
  assert.equal(resolveTheme('system', 'light'), 'light');
  assert.equal(resolveTheme('light', 'dark'), 'light');
  assert.equal(resolveTheme('dark', 'light'), 'dark');
});

test('system changes update the document only while following system preference', () => {
  const listeners = new Set();
  const media = { matches: true, addEventListener: (_type, fn) => listeners.add(fn), removeEventListener: (_type, fn) => listeners.delete(fn) };
  const document = { documentElement: { dataset: {} } };
  const window = { matchMedia: () => media };
  const dispose = applyThemePreference({ document, window, mode: 'system' });
  assert.equal(document.documentElement.dataset.theme, 'dark');
  media.matches = false;
  for (const listener of listeners) listener();
  assert.equal(document.documentElement.dataset.theme, 'light');
  dispose();
  assert.equal(listeners.size, 0);
});

test('explicit theme does not subscribe to operating system changes', () => {
  let subscribed = false;
  const document = { documentElement: { dataset: {}, style: {} } };
  const media = { matches: false, addEventListener: () => { subscribed = true; } };
  applyThemePreference({ document, window: { matchMedia: () => media }, mode: 'dark' });
  assert.equal(document.documentElement.dataset.theme, 'dark');
  assert.equal(subscribed, false);
});
