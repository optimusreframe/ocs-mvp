import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { OFFLINE_DEMO_POLICY_DEFAULTS, normalizeOfflineDemoPolicy, updateOfflineDemoPolicyPreference } from './offline-policy-demo.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const view = readFileSync(resolve(root, 'src/offline-policy-demo-view.js'), 'utf8');
const html = fullDemoShellHtml;

test('offline demo policy normalizes legacy values and never enables financial caching', () => {
  assert.deepEqual(normalizeOfflineDemoPolicy(null), OFFLINE_DEMO_POLICY_DEFAULTS);
  assert.deepEqual(normalizeOfflineDemoPolicy({ status: 'legacy', preferences: { assignedClaims: false, financialChecks: true, unexpected: true } }), {
    assignedClaims:false, selectedClaims:false, notesTasks:true, documentsPhotos:false, automaticDownload:true, financialChecks:false,
  });
});

test('offline demo policy changes allowlisted local preferences and rejects unknown or finance settings', () => {
  const updated = updateOfflineDemoPolicyPreference(OFFLINE_DEMO_POLICY_DEFAULTS, 'documentsPhotos', true);
  assert.equal(updated.documentsPhotos, true);
  assert.equal(updated.financialChecks, false);
  assert.throws(() => updateOfflineDemoPolicyPreference(updated, 'financialChecks', true), /editable local demo preference/);
  assert.throws(() => updateOfflineDemoPolicyPreference(updated, 'agencyId', true), /editable local demo preference/);
});

test('offline screen preferences are explicit local toggles and state only; no cache, download, or sync occurs', () => {
  assert.match(html, /id="offline"[\s\S]*?Save offline policy/);
  assert.doesNotMatch(html, /1\.2 GB · 42 claims|Encrypted local data is device-scoped/);
  assert.match(html, /Device cache[\s\S]*?Disabled · no files stored/);
  assert.match(demo, /function renderOfflineDemoPolicy\(\)[\s\S]*?import\('\.\/offline-policy-demo-view\.js'\)/);
  assert.match(view, /input\.dataset\.offlinePolicyKey = key/);
  assert.match(view, /function save\(\)/);
  const save = view.match(/function save\(\)\s*\{([\s\S]*?)\n  \}/)?.[1] || '';
  assert.match(save, /getRole\(\) !== 'Admin'/);
  assert.match(save, /preferences: normalized/);
  assert.doesNotMatch(save, /fetch\(|localCustomerRequest\(|downloadLocalBlob\(/);
  assert.match(view, /No se cifra, copia, descarga ni sincroniza información/);
  assert.doesNotMatch(demo, /from '\.\/offline-policy-demo\.js'/);
});

