import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('temporary support access screen distinguishes the implemented API from local-only drafts', async () => {
  const html = await fullDemoShellHtml;
  const screen = html.match(/<section id="access"[\s\S]*?<\/section>/)?.[0];

  assert.ok(screen, 'temporary support access screen is present');
  assert.match(screen, /lifecycle JIT de la API local incluye solicitud, aprobación de agencia, activación, expiración y revocación/i);
  assert.match(screen, /esta pantalla aún guarda borradores locales; no usa OIDC ni concede acceso/i);
  assert.match(screen, /Lifecycle JIT de API<\/span><b>Implementado · OIDC pendiente<\/b>/);
  assert.match(screen, /Aprobación y revocación API<\/span><b>Implementadas · UI no conectada<\/b>/);
  assert.match(screen, /no llama a la API ni habilita acceso de Superadmin/i);
  assert.doesNotMatch(screen, /Grant temporal API<\/span><b>No implementado<\/b>/);
});

test('agency Admin support access review UI is local-only, versioned, and capability-scoped', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /function renderLocalSupportAccessAdmin\(parent\)/);
  assert.match(source, /renderLocalSupportAccessAdmin\(panel\)/);
  assert.match(source, /\/v1\/agency\/support-access-policy/);
  assert.match(source, /\/v1\/agency\/support-access-policy\/history/);
  assert.match(source, /restoreLocalSupportAccessPolicyHistory/);
  assert.match(source, /data-support-policy-restore-confirm/);
  assert.match(source, /\/v1\/agency\/support-grants\?/);
  assert.match(source, /\/v1\/agency\/support-grants\/\$\{grant\.id\}\/review/);
  assert.match(source, /\/v1\/agency\/support-grants\/\$\{grant\.id\}\/revoke/);
  assert.match(source, /'if-match':`"\$\{grant\.version\}"`/);
  assert.match(source, /buildSupportGrantReviewPayload\(grant/);
  assert.match(source, /buildSupportGrantRevocationPayload\(grant/);
  const policyMutation = source.match(/async function saveLocalSupportAccessPolicy\(\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
  const grantMutation = source.match(/async function submitLocalSupportGrantDialog\(form,dialogState\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(policyMutation && grantMutation, 'versioned policy and grant mutation handlers are present');
  assert.doesNotMatch(policyMutation, /idempotency-key/i, 'policy endpoint does not claim unsupported idempotency');
  assert.doesNotMatch(grantMutation, /idempotency-key/i, 'review/revoke endpoints rely on If-Match, not unsupported idempotency');
  assert.match(source, /if\(!import\.meta\.env\.DEV\|\|state\.roleDemo!==\s*'Admin'/);
  assert.match(source, /La aprobación no activa la sesión/);
  assert.match(source, /La consola de prueba no inicia sesión de plataforma ni contacta servicios externos/);
});
