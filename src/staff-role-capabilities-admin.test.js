import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const screen = readFileSync(resolve(root, 'src/staff-role-capabilities-admin.js'), 'utf8');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const staffAuthGateView = readFileSync(resolve(root, 'src/staff-auth-gate-view.js'), 'utf8');
const authenticatedWorkspace = `${demo}\n${staffAuthGateView}`;

test('authenticated agency admin can reach role management while the demo actor cannot', () => {
  const gate = authenticatedWorkspace.match(/if\(context.staffClaimsView==='home'\)\{([\s\S]*?)\n    \}else if\(context.staffClaimsView==='custom-fields'\)/)?.[1] || '';
  assert.match(gate, /auth\.selectedAgency\.role==='agency_admin'\)button\('Roles y permisos'/);
  assert.match(gate, /staffClaimsClientForSession\(\)/);
  assert.match(gate, /createStaffRoleCapabilitiesAdmin\(\{client/);
  assert.match(authenticatedWorkspace, /context.staffClaimsView==='role-capabilities'[\s\S]*?staffRoleCapabilitiesAdmin\.mount\(mount\)/);
  assert.doesNotMatch(screen, /localApiDemoActor|x-ocs-local-demo-actor/);
});

test('role permission checkboxes preserve focus and update save state without rebuilding the screen', () => {
  const checkboxHandler = screen.match(/checkbox\.addEventListener\('change',[\s\S]*?\n          \}\);/)?.[0] || '';
  assert.ok(checkboxHandler);
  assert.match(checkboxHandler, /state\.draft\.add\(capability\)/);
  assert.match(checkboxHandler, /state\.draft\.delete\(capability\)/);
  assert.match(checkboxHandler, /data-role-capability-count/);
  assert.match(checkboxHandler, /data-role-capability-save/);
  assert.match(checkboxHandler, /data-role-capability-discard/);
  assert.doesNotMatch(checkboxHandler, /render\(\)/);
});

test('role history is race-safe and paginates independently for each role', () => {
  assert.match(screen, /historyCursors: new Map\(\)/);
  assert.match(screen, /const request = \+\+state\.historyRequest/);
  assert.match(screen, /request !== state\.historyRequest \|\| state\.selectedRole !== role/);
  assert.match(screen, /state\.historyCursors\.set\(role, page\.nextCursor\)/);
  assert.match(screen, /state\.historyCursors\.get\(state\.selectedRole\)/);
  assert.match(screen, /state\.historyRequest\+\+; render\(\)/);
});

test('role updates and history restoration require confirmation and create audited versions', () => {
  assert.match(screen, /if\s*\(!confirm\(message\)\) return/);
  assert.match(screen, /updateRoleCapabilities\(state\.selectedRole, policy\.version, \[\.\.\.state\.draft\]\)/);
  assert.match(screen, /restoreRoleCapabilityHistory\(state\.selectedRole, version, policy\.version\)/);
  assert.match(screen, /Se guardará como un cambio nuevo y auditado/);
  assert.match(screen, /Restaurar como nueva versión/);
});

test('switching roles confirms before discarding an unsaved capability draft', () => {
  const roleChange = screen.match(/select\.addEventListener\('change',[\s\S]*?\n    \}\);/)?.[0] || '';
  assert.ok(roleChange);
  assert.match(roleChange, /if\s*\(dirty\(\)\s*&&\s*!confirm\(/);
  assert.match(roleChange, /select\.value = state\.selectedRole;\s*return/);
  assert.match(roleChange, /state\.selectedRole = nextRole; setDraft\(selectedPolicy\(\)\?\.capabilities \|\| \[\]\)/);
});
