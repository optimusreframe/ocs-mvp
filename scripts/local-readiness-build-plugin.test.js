import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalReadinessBuildPlugin } from './local-readiness-build-plugin.js';

test('production HTML and raw screen shell exclude the local development readiness route', () => {
  const plugin = createLocalReadinessBuildPlugin();
  const index = '<nav><button class="railbtn" title="Readiness y operaciones" data-screen="readiness">◷<span>Readiness y operaciones</span></button><button data-screen="claims">Claims</button></nav>';
  const shell = '<section id="claims" class="screen">claims</section><section id="readiness" class="screen"><h1>Readiness & operations</h1></section>';
  assert.equal(plugin.transformIndexHtml(index), '<nav><button data-screen="claims">Claims</button></nav>');
  assert.equal(plugin.transform(shell, '/repo/src/full-demo-screens.html?raw'), '<section id="claims" class="screen">claims</section>');
  assert.doesNotMatch(plugin.transformIndexHtml('<script>const names={admin:"Agency settings",readiness:"Readiness & operations",claims:"Claims"};</script>'), /readiness|Readiness & operations/);
});

test('production permission and translation bundles omit local-only readiness wording', () => {
  const plugin = createLocalReadinessBuildPlugin();
  const permissions = "'admin', 'readiness', 'superadmin'\nagencyAdmin: Object.freeze(['admin', 'readiness', 'import', 'offline', 'backups', 'access'])\n  if (route === 'readiness') return 'Readiness y operaciones están reservadas para Admin en esta demo.';\n";
  const translations = "const labels = [\n  ['Readiness y operaciones', 'Readiness & operations'],\n  ['Claims', 'Claims'],\n];";
  const cleanPermissions = plugin.transform(permissions, '/repo/src/demo-route-permissions.js');
  const cleanTranslations = plugin.transform(translations, '/repo/src/portal-preview-i18n.js');
  assert.doesNotMatch(cleanPermissions, /readiness|Readiness y operaciones/);
  assert.doesNotMatch(cleanTranslations, /Readiness y operaciones|Readiness & operations/);
});
