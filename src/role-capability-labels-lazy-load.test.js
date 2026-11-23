import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');

test('local role capability labels load only when Admin opens the policy panel', () => {
  assert.doesNotMatch(source, /import\s*\{[^}]*localCapabilityLabels[^}]*\}\s*from\s*['"]\.\/role-capability-labels\.js['"]/);
  assert.match(source, /if\(!import\.meta\.env\.DEV\)return Promise\.resolve\(null\);[\s\S]*?import\('\.\/role-capability-labels\.js'\)/);
  assert.match(source, /if\(document\.querySelector\('\.screen\.active'\)\?\.id==='admin'&&!localCapabilityLabelsPromise\)void loadLocalCapabilityLabels\(\)/);
  assert.match(source, /current\.textContent='No se pudieron cargar las etiquetas de permisos\.'/);
  assert.match(source, /retry\.addEventListener\('click',\(\)=>renderLocalAccessPolicyPanel\(\),\{once:true\}\)/);
  assert.match(source, /localCapabilityLabels\.forEach\(\(\[key,labelText\]\)/);
});
