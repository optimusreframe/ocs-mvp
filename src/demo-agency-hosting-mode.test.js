import assert from 'node:assert/strict';
import test from 'node:test';
import { DEMO_AGENCY_HOSTING_MODES, DEFAULT_DEMO_AGENCY_HOSTING_MODE, normalizeDemoAgencyHostingMode } from './demo-agency-hosting-mode.js';

test('both demo hosting modes retain the approved dedicated environment per agency', () => {
  assert.equal(DEMO_AGENCY_HOSTING_MODES.length, 2);
  assert.ok(DEMO_AGENCY_HOSTING_MODES.every(mode => mode.label.includes('entorno dedicado por agencia')));
  assert.equal(DEFAULT_DEMO_AGENCY_HOSTING_MODE, DEMO_AGENCY_HOSTING_MODES[0].value);
});

test('legacy demo hosting values migrate to their dedicated operation labels', () => {
  assert.equal(normalizeDemoAgencyHostingMode('SaaS hospedado por OCS'), DEMO_AGENCY_HOSTING_MODES[0].value);
  assert.equal(normalizeDemoAgencyHostingMode('Full Suite · infraestructura propia'), DEMO_AGENCY_HOSTING_MODES[1].value);
  assert.equal(normalizeDemoAgencyHostingMode(DEMO_AGENCY_HOSTING_MODES[1].label), DEMO_AGENCY_HOSTING_MODES[1].value);
  assert.equal(normalizeDemoAgencyHostingMode(DEMO_AGENCY_HOSTING_MODES[1].value), DEMO_AGENCY_HOSTING_MODES[1].value);
  assert.equal(normalizeDemoAgencyHostingMode('unexpected'), DEFAULT_DEMO_AGENCY_HOSTING_MODE);
});
