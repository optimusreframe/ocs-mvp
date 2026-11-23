import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await fullDemoShellHtml;
const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const section = html.match(/<section id="superadmin".*?<\/section>/s)?.[0] ?? '';

test('platform administration does not present unconfigured production metrics as live', () => {
  assert.notEqual(section, '');
  for (const expected of [
    'Solo datos ficticios',
    'No hay agencias, suscripciones, medición de IA ni servicios productivos conectados',
    'Facturación no implementada',
    'Requiere operador global autenticado',
    'Sin monitoreo/telemetría de producción',
    'API local · identidad pendiente',
    'Operadores de plataforma',
    'Sesión global requerida',
    'el rol de demo no concede acceso',
    'Solo runtime local',
    'No disponibles',
  ]) assert.ok(section.includes(expected), `platform admin should disclose: ${expected}`);
  for (const falseClaim of ['$1,284', '$500 / month', 'Healthy', 'Last completed 2:00 AM', 'Pending agency approval']) {
    assert.equal(section.includes(falseClaim), false, `platform admin must not claim: ${falseClaim}`);
  }
  assert.match(section, /Plans & pricing/);
  assert.match(section, /Billing y créditos IA · simulador/);
  assert.match(section, /Escenario de consumo ficticio/);
  assert.match(section, /data-billing-apply/);
  assert.match(section, /data-billing-reset/);
  assert.match(section, /data-billing-ledger/);
  assert.match(section, /no son uso, costos ni saldos reales/);
  assert.match(demo, /state\.billingDemoScenario/);
  assert.match(demo, /billingDemoScenario: 'medium'/);
  assert.match(demo, /Desglose de créditos demo/);
  assert.doesNotMatch(demo, /\$500\/mes|\$8,000–\$10,000/);
  assert.match(section, /Review access feature/);
  assert.match(demo, /review access feature[\s\S]*?window\.go\?\.\('access'\)/i);
});
