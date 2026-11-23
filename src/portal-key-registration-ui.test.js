import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const styles = await readFile(new URL('./full-demo.css', import.meta.url), 'utf8');
const keyView = await readFile(new URL('./portal-delivery-key-admin-view.js', import.meta.url), 'utf8');

test('initial portal delivery key registration is visible in the existing Admin lifecycle view', () => {
  const lifecycle = keyView.match(/export function renderPortalDeliveryKeyChanges\(panel, context\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const registrations = keyView.match(/function renderPortalDeliveryKeyRegistrations\(panel, context\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(lifecycle, /renderPortalDeliveryKeyRegistrations\(panel,context\)/);
  assert.match(registrations, /Alta inicial de clave · doble revisión Admin/);
  assert.match(source, /alta\(s\) · tenant demo · solo metadatos, sin secretos/);
  assert.match(registrations, /No hay solicitudes de alta de clave/);
  assert.match(registrations, /No se pudo cargar la bandeja/);
  assert.match(registrations, /Cargando solicitudes/);
});

test('registration form accepts only a configured key ID and never collects secret material', () => {
  const submit = source.match(/async function submitPortalDeliveryKeyRegistration\(form\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const registrations = keyView.match(/function renderPortalDeliveryKeyRegistrations\(panel, context\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(registrations, /input\.name='keyId'/);
  assert.match(registrations, /input\.maxLength=32/);
  assert.match(registrations, /input\.pattern='\[A-Za-z0-9\._-\]\{1,32\}'/);
  assert.match(registrations, /El secreto se mantiene fuera de OCS y de esta pantalla/);
  assert.match(submit, /\/v1\/portal-delivery\/key-registrations/);
  assert.match(submit, /idempotency-key/);
  assert.match(submit, /keyId/);
  assert.doesNotMatch(submit, /new FormData\(form\)\.get\(['"](?:secret|ciphertext|keyMaterial|password)['"]\)/i);
  assert.doesNotMatch(registrations, /type=['"]password['"]|name=['"](?:secret|password|keyBytes)['"]/i);
  assert.match(submit, /localKeyRegistrations\.busy=false;localKeyRegistrations\.loaded=false;await loadPortalDeliveryKeyRegistrations\(\)/);
});

test('independent decisions require a second Admin, explicit confirmation, and optimistic concurrency', () => {
  const decision = source.match(/async function confirmPortalDeliveryKeyRegistrationDecision\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const registrations = keyView.match(/function renderPortalDeliveryKeyRegistrations\(panel, context\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(decision, /item\.requestedByMe/);
  assert.match(decision, /approvals\.decide/);
  assert.match(decision, /if-match/);
  assert.match(decision, /idempotency-key/);
  assert.match(decision, /loadPortalDeliveryKeyInventory\(\)/);
  assert.match(decision, /loadPortalDeliveryKeyHistory\(\)/);
  assert.match(registrations, /Revisor distinto requerido/);
  assert.match(registrations, /Confirmar decisión/);
  assert.match(registrations, /item\.status==='pending'&&!item\.requestedByMe&&!item\.reviewedByMe/);
  assert.match(source, /data-portal-key-registration-action/);
  assert.match(source, /data-portal-key-registration-form/);
  assert.match(source, /data-local-approval-action="review-as-reviewer"[\s\S]*?localKeyRegistrations\.request\+\+;localKeyRegistrations\.actor='';localKeyRegistrations\.items=\[\];localKeyRegistrations\.pending=null;localKeyRegistrations\.loaded=false/);
  assert.match(decision, /localKeyRegistrations\.busy=false;localKeyRegistrations\.loaded=false;await Promise\.all\(\[loadPortalDeliveryKeyRegistrations\(\)/);
});

test('registration queue turns into labeled cards on mobile without an internal scrollbar', () => {
  const registrations = keyView.match(/function renderPortalDeliveryKeyRegistrations\(panel, context\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(registrations, /td\.dataset\.label=name/);
  assert.match(styles, /@media\(max-width:720px\)\{\.portal-key-registration-queue \.tablewrap\{overflow:visible\}/);
  assert.match(styles, /\.portal-key-registration-queue td\[data-label\]::before\{content:attr\(data-label\)/);
});
