import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const screen = readFileSync(resolve(root, 'src/staff-access-policies-admin.js'), 'utf8');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const staffAuthGateView = readFileSync(resolve(root, 'src/staff-auth-gate-view.js'), 'utf8');
const authenticatedWorkspace = `${demo}\n${staffAuthGateView}`;

test('access policy administration is reachable only from the authenticated agency Admin workspace', () => {
  const gate = authenticatedWorkspace.match(/if\(context.staffClaimsView==='home'\)\{([\s\S]*?)\n    \}else if\(context.staffClaimsView==='custom-fields'\)/)?.[1] || '';
  assert.match(gate, /auth\.selectedAgency\.role==='agency_admin'\)button\('Alcance y visibilidad'/);
  assert.match(gate, /createStaffAccessPoliciesAdmin\(\{client/);
  assert.match(authenticatedWorkspace, /context.staffClaimsView==='access-policies'[\s\S]*?staffAccessPoliciesAdmin\.mount\(mount\)/);
  assert.doesNotMatch(screen, /localApiDemoActor|x-ocs-local-demo-actor/);
});

test('access policy controls cover all enforced client, claim, task, contact, mortgage and document scopes', () => {
  for (const field of ['clientScope', 'claimScope', 'taskScope', 'clientContactVisibility', 'mortgageVisibility', 'documentAccess', 'noteAccess']) {
    assert.match(screen, new RegExp(`\\['${field}',`));
  }
  assert.match(screen, /La API vuelve a aplicar la política por solicitud/);
  assert.match(screen, /select\.dataset\.accessPolicyField = key/);
  assert.match(screen, /data-access-policy-save/);
  assert.match(screen, /data-access-policy-discard/);
});

test('access policy edits require confirmation and history restores are paginated, confirmed new versions', () => {
  assert.match(screen, /if \(!confirm\(`Guardar reglas de alcance y visibilidad/);
  assert.match(screen, /updateAccessPolicy\(state\.role, current\.version, fields\)/);
  assert.match(screen, /readAccessPolicyHistory\(role, \{ cursor, limit: 25 \}\)/);
  assert.match(screen, /restoreAccessPolicyHistory\(state\.role, version, current\.version\)/);
  assert.match(screen, /Se creará una nueva versión auditada/);
  assert.match(screen, /state\.historyRequest\+\+; render\(\)/);
});

test('agency membership label inputs have distinct accessible names even when IDs share a prefix', () => {
  assert.match(demo, /labelInput\.setAttribute\('aria-label',`Etiqueta visible de agencia para \$\{member\.displayLabel\|\|'membresía'\} · ID termina en \$\{member\.id\.slice\(-6\)\}`\)/);
  assert.doesNotMatch(demo, /aria-label`, `Etiqueta visible de membresía \$\{member\.id\.slice\(0,8\)\}`/);
});
