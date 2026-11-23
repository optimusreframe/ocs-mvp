import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { hasStoredDemoAgency } from './demo-boot-policy.js';

test('first-run onboarding can stay lightweight until the user enters the demo', () => {
  assert.equal(hasStoredDemoAgency(null), false);
  assert.equal(hasStoredDemoAgency(''), false);
  assert.equal(hasStoredDemoAgency(JSON.stringify({ agency: null })), false);
  assert.equal(hasStoredDemoAgency(JSON.stringify({ clients: [] })), false);
  assert.equal(hasStoredDemoAgency(JSON.stringify({ agency: { publicName: 'Synthetic Agency' } })), true);
  assert.equal(hasStoredDemoAgency(JSON.stringify({ agency: 'recover through app' })), true);
  assert.equal(hasStoredDemoAgency('{malformed'), true);
});

test('bootstrap defers full demo loading until first-run onboarding continues', async () => {
  const source = await readFile(new URL('./demo-bootstrap.js', import.meta.url), 'utf8');
  assert.match(source, /const loadedApp\s*=\s*await import\('\.\/full-demo\.js'\)/);
  assert.match(source, /const loadedApp\s*=\s*await import\('\.\/full-demo\.js'\);\s*await loadedApp\.fullDemoReady;[\s\S]*?applicationLoaded\s*=\s*true/);
  assert.doesNotMatch(source, /portal-preview-i18n/);
  assert.doesNotMatch(source, /import\s+[^;]*from\s+['"]\.\/full-demo\.js['"]/);
  assert.match(source, /if\s*\(hasStoredAgency\(\)\)\s*void startApplication\(\);\s*else void prepareFirstRunOnboarding\(\)/);
  assert.match(source, /agencyForm\?\.addEventListener\('submit'[\s\S]*?pendingStartAction\s*=\s*\(\)\s*=>\s*agencyForm\.requestSubmit/);
  assert.match(source, /data-action="skip-onboarding"[\s\S]*?pendingStartAction\s*=\s*\(\)\s*=>\s*skip\.click\(\)/);
});
