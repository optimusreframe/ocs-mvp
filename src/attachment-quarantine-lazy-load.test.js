import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const source = readFileSync(fileURLToPath(new URL('./full-demo.js', import.meta.url)), 'utf8');

test('attachment quarantine loads only when the integrations screen is active', () => {
  assert.doesNotMatch(source, /import\s*\{\s*mountAttachmentQuarantineWorkspace\s*\}\s*from/,
    'the workspace must not be a static dependency of the full demo entry');
  assert.doesNotMatch(source, /import\s*\{[^}]*\}\s*from\s*['"]\.\/attachment-quarantine-(?:demo|api)\.js['"]/,
    'the feature state machine and API adapter must not be static dependencies of the full demo entry');
  assert.match(source, /Promise\.all\(\[import\('\.\/attachment-quarantine-workspace\.js'\),import\('\.\/attachment-quarantine-api\.js'\)\]\)/,
    'the workspace and server-backed adapter load together on demand');
  assert.match(source, /import \{ SYNTHETIC_ATTACHMENT_FILE_NAMES \} from '\.\/attachment-quarantine-fixtures\.js'/,
    'only the small synthetic metadata fixture is needed by the initial demo entry');
  const renderStart = source.indexOf('function renderIntegrationAdminActions()');
  const renderEnd = source.indexOf('\nfunction localAttachmentQuarantineApi(', renderStart);
  assert.ok(renderStart >= 0 && renderEnd > renderStart, 'integration settings renderer is present');
  const render = source.slice(renderStart, renderEnd);
  assert.ok(render.indexOf("document.querySelector('.screen.active')?.id!=='integrations'") < render.indexOf("import('./attachment-quarantine-workspace.js')"),
    'the feature route guard must run before requesting the module');
  assert.match(render, /role','status'/, 'a visible loading state is shown while the feature module loads');
  assert.match(render, /attachmentQuarantineWorkspaceLoad=null/, 'a failed import can be retried on a later navigation');
  assert.match(render, /attachmentQuarantineWorkspaceGeneration/, 'stale in-flight renders are fenced');
});
