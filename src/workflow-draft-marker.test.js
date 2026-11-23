import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

test('workflow demo markers can be individually removed with the same role gate as editing', () => {
  assert.match(demo, /remove\.dataset\.workflowDraftRemove = item\.id/);
  assert.match(demo, /setAttribute\('aria-label', `Eliminar marcador local:/);
  assert.match(demo, /event\.target\.closest\('\[data-workflow-draft-remove\]'\)/);
  assert.match(demo, /canManageDemoWorkflowScreen\(screenId\).*workflows\.manage/);
  assert.match(demo, /state\.workflowDraftItems = before\.filter\(\(item\) => item\.id !== id\)/);
  assert.match(demo, /Marcador local eliminado de la demo/);
});
