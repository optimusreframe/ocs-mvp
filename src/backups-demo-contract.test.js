import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await fullDemoShellHtml;
const section = html.match(/<!-- BACKUPS -->\s*(<section id="backups".*?<\/section>)/s)?.[1] ?? '';

test('backup screen labels local simulations and does not claim real backup capability', () => {
  assert.notEqual(section, '');
  for (const expected of [
    'Create backup demo',
    'localStorage',
    'No configurados',
    'Desconectada',
    'No conectado',
    'Pendientes de aprobación',
    'No disponible',
  ]) assert.ok(section.includes(expected), `backup screen should show: ${expected}`);
  assert.equal(section.includes('All types'), false, 'an empty real-backup table should not show an inoperative filter');
  for (const claim of ['Encrypted · verified', 'Email delivery enabled', '84 GB', 'Permanent purge', 'Full agency dataset']) {
    assert.equal(section.includes(claim), false, `backup screen must not claim: ${claim}`);
  }
});
