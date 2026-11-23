import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await fullDemoShellHtml;
const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const section = html.match(/<section id="access".*?<\/section>/s)?.[0] ?? '';

test('temporary support access distinguishes the JIT API lifecycle from local non-granting drafts', () => {
  assert.notEqual(section, '');
  for (const expected of [
    'Create local request draft',
    'ni crean grants, sesiones o permisos',
    'Lifecycle JIT de API',
    'Implementado · OIDC pendiente',
    'Aprobación y revocación API',
    'Implementadas · UI no conectada',
    'Alcance API',
  ]) assert.ok(section.includes(expected), `access screen should state: ${expected}`);
  for (const falseClaim of ['SUP-9081', 'SUP-9055', 'Approved by', 'Access granted']) {
    assert.equal(section.includes(falseClaim), false, `access screen must not claim: ${falseClaim}`);
  }
  assert.match(demo, /accessrequest: 'accessRequests'/);
  assert.match(demo, /if \(config\.kind === 'accessrequest'\) values\.status = 'Borrador local · no otorga acceso'/);
  assert.match(demo, /no concede acceso ni cambia permisos/);
});
