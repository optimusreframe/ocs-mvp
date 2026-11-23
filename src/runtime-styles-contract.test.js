import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = resolve(root, 'src');
const demo = readFileSync(resolve(sourceDir, 'full-demo.js'), 'utf8');
const styles = readFileSync(resolve(sourceDir, 'full-demo.css'), 'utf8');
const localClaimsStyles = readFileSync(resolve(sourceDir, 'local-claims-demo.css'), 'utf8');

test('static component styles are loaded from the shared stylesheet, not appended as runtime style elements', () => {
  assert.match(demo, /import '\.\/full-demo\.css'/);
  const runtimeStyleCreation = /createElement\(\s*['"]style['"]\s*\)|\b(?:el|element)\(\s*['"]style['"]\s*\)|style\.textContent/;
  const modules = readdirSync(sourceDir).filter((name) => name.endsWith('.js') && !name.endsWith('.test.js'));
  const violations = modules.filter((name) => runtimeStyleCreation.test(readFileSync(resolve(sourceDir, name), 'utf8')));
  assert.deepEqual(violations, [], `Move component style blocks into CSS files: ${violations.join(', ')}`);
});

test('runtime components do not write inline style attributes under the production CSP', () => {
  const modules = readdirSync(sourceDir).filter((name) => name.endsWith('.js') && !name.endsWith('.test.js'));
  const runtimeStyleAccess = /\.style\b|\[\s*['"]style['"]\s*\]|\bsetAttribute\(\s*['"]style['"]/;
  const violations = modules.filter((name) => runtimeStyleAccess.test(readFileSync(resolve(sourceDir, name), 'utf8')));
  const html = readFileSync(resolve(root, 'index.html'), 'utf8');
  assert.deepEqual(violations, [], `Use a CSS class or validated stylesheet instead of inline style/CSSOM access: ${violations.join(', ')}`);
  assert.doesNotMatch(html, runtimeStyleAccess, 'the legacy shell script must not access inline styles');
  assert.match("item.style.display = 'none'", runtimeStyleAccess);
  assert.match("item['style']['display'] = 'none'", runtimeStyleAccess);
  assert.match("item.style.setProperty('display', 'none')", runtimeStyleAccess);
  assert.match("item.setAttribute('style', 'display:none')", runtimeStyleAccess);
});

test('extracted workspace styles remain represented in the shared runtime stylesheet', () => {
  for (const selector of [
    '.local-support-workspace{',
    '.local-welcome-template-editor{',
    '.local-adjuster-licenses{',
    '.local-access-policy-history{',
    '.ocs-first-agency-form{',
    '.ocs-staff-claim-create{',
    '.offline-customer-dossier{',
    '.staff-access-policies{',
    '.staff-agency-branding{',
    '.staff-claim-documents{',
    '.staff-client-directory{',
    '.staff-custom-field-admin{',
    '.staff-document-library{',
    '.staff-role-capabilities{',
    '.staff-task-inbox{',
  ]) assert.ok(styles.includes(selector), `Missing extracted styles for ${selector}`);
  assert.match(demo,/if\(import\.meta\.env\.DEV\)void import\('\.\/local-claims-demo\.css'\)/);
  assert.ok(localClaimsStyles.includes('#claims .local-api-claims-panel .tablewrap{'), 'Missing dev-only local claims styles');
  assert.match(localClaimsStyles,/#claims \.local-api-claims-panel \.tablewrap\{overflow:visible\}/);
});
