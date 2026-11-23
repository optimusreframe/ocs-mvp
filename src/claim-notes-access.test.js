import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

test('claim note reads are fenced by actor, role, status, agency, access policy and request generation', () => {
  const loader = source.slice(source.indexOf('async function loadLocalClaimNotes('), source.indexOf('function currentLocalClaimNotesContext('));
  assert.match(loader, /const request=\+\+localClaimNotesRequest/);
  assert.match(loader, /actor===localApiDemoActor\(\).*?role===state\.roleDemo.*?status===localClaimNotesStatus/s);
  assert.match(loader, /context===currentLocalClaimNotesContext\(\)/);
  assert.match(loader, /if\(!isCurrent\(\)\)return;localClaimNotesErrorStatus=0;localClaimNotes=body\.items/);
  assert.match(loader, /catch\(error\)\{if\(!isCurrent\(\)\)return;localClaimNotes=\[\]/);
});

test('claim note cache and pending request are invalidated when authorization context changes', () => {
  const sync = source.match(/function syncLocalClaimNotesContext\(\)\{[\s\S]*?\n\}/)?.[0] || '';
  const renderer = source.slice(source.indexOf('function renderLocalClaimNotesPanel('), source.indexOf('async function loadLocalClaimNotes('));
  assert.match(sync, /localClaimNotesRequest\+\+/);
  assert.match(sync, /localClaimNotes=\[\]/);
  assert.match(sync, /localClaimNotesBusy=false/);
  assert.match(sync, /localNoteEditingId=''/);
  assert.match(renderer, /syncLocalClaimNotesContext\(\)/);
});
