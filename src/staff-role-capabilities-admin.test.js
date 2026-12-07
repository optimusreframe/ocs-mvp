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
  assert.match(screen, /state\.historyRequest\+\+;[\s\S]*?render\(\)/);
});

test('role updates and history restoration require confirmation and create audited versions', () => {
  assert.match(screen, /if\s*\(!confirm\(text\(message\)\)\) return/);
  assert.match(screen, /updateRoleCapabilities\(role, version, \[\.\.\.state\.draft\], key\)/);
  assert.match(screen, /restoreRoleCapabilityHistory\(role, version, currentVersion, key\)/);
  assert.match(screen, /Se guardará como un cambio nuevo y auditado/);
  assert.match(screen, /Restaurar como nueva versión/);
});

test('switching roles confirms before discarding an unsaved capability draft', () => {
  const roleChange = screen.match(/select\.addEventListener\('change',[\s\S]*?\n    \}\);/)?.[0] || '';
  assert.ok(roleChange);
  assert.match(roleChange, /if\s*\(dirty\(\)\s*&&\s*!confirm\(/);
  assert.match(roleChange, /select\.value = state\.selectedRole;\s*return/);
  assert.match(roleChange, /state\.selectedRole = nextRole;[\s\S]*?setDraft\(selectedPolicy\(\)\?\.capabilities \|\| \[\]\)/);
});

test('role-capability writes require current reviewed versions and ambiguous acknowledgements reconcile without replay', () => {
  assert.match(screen, /error\?\.status === 412/);
  assert.match(screen, /const loaded = await load\(\)/);
  assert.match(screen, /reconcileUncertain\(\{ kind: 'update', role, version, capabilities: \[\.\.\.state\.draft\], key \}\)/);
  assert.match(screen, /readRoleCapabilities\(\)/);
  assert.match(screen, /readRoleCapabilityHistory\(role/);
  assert.match(screen, /No se repetirá este envío/);
  assert.match(screen, /Confirmar revisión del estado e historial/);
  assert.match(screen, /state\.uncertain \|\| !dirty\(\)/);
});

test('dedicated launcher and return action are separately labeled from Access scope in both languages', () => {
  const entry = readFileSync(resolve(root, 'src/staff-entry.js'), 'utf8');
  const adapter = readFileSync(resolve(root, 'src/staff-entry-role-capabilities-admin.js'), 'utf8');
  const i18n = readFileSync(resolve(root, 'src/staff-role-capabilities-i18n.js'), 'utf8');
  assert.match(entry, /t\('Roles y permisos', 'Role permissions'\)/);
  assert.match(entry, /t\('Alcance y visibilidad', 'Access scope and visibility'\)/);
  assert.match(entry, /\.dataset\.staffRoleCapabilitiesOpen/);
  assert.match(entry, /\.dataset\.staffRoleCapabilitiesBack/);
  assert.match(adapter, /agency\.access\.manage/);
  assert.match(adapter, /requireAuthority\(\)[\s\S]*?client\[name\][\s\S]*?requireAuthority\(\)/);
  assert.match(i18n, /'Ver tareas', 'View tasks'/);
  assert.match(i18n, /'Guardar permisos', 'Save permissions'/);
});
