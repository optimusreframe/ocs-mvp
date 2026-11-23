import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

test('local permission bootstrap has a bounded API read and fails closed after timeout', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const loadCapabilities = source.match(/async function loadLocalActiveCapabilities\(\)\{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(source, /import \{ fetchWithTimeout \} from '\.\/fetch-with-timeout\.js'/);
  assert.match(loadCapabilities, /fetchWithTimeout\(fetch,assertLocalApiPath\('\/v1\/agency\/my-capabilities',window\.location\.origin\)/);
  assert.match(loadCapabilities, /redirect:'error',headers:localApiActorHeaders\(actor\)\},8000\)/);
  assert.match(loadCapabilities, /localActiveCapabilitiesStatus='unavailable';localActiveCapabilitiesError='No se pudieron verificar los permisos del rol demo\. El acceso permanece cerrado\.'/);
  const refreshCapabilities = source.match(/function refreshActiveAutomationWorkspaceAfterCapabilities\(\)\{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(refreshCapabilities, /document\.querySelector\('\.screen\.active'\)\?\.id!=='automations'\)return/);
  assert.match(refreshCapabilities, /renderLocalAutomationRules\(\)/);
  assert.match(loadCapabilities, /refreshActiveAutomationWorkspaceAfterCapabilities\(\)/);
});
