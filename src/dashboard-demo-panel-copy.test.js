import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardDemoPanelCopy, dashboardDemoPanelCopyKeys } from './dashboard-demo-panel-copy.js';

test('dashboard activity panels provide a complete, distinct English and Spanish copy set', () => {
  const keys = dashboardDemoPanelCopyKeys();
  const es = dashboardDemoPanelCopy('es');
  const en = dashboardDemoPanelCopy('en-US');
  assert.deepEqual(Object.keys(es), keys);
  assert.deepEqual(Object.keys(en), keys);
  assert.notEqual(es.journeyTitle, en.journeyTitle);
  assert.notEqual(es.scenariosDescription, en.scenariosDescription);
  assert.notEqual(es.changeAudit, en.changeAudit);
  assert.notEqual(es.emptyTaskHistory, en.emptyTaskHistory);
  assert.notEqual(es.seedTaskTitle, en.seedTaskTitle);
  assert.notEqual(es.contactLabel, en.contactLabel);
  assert.equal(es.journeySteps.length, 5);
  assert.equal(en.journeySteps.length, 5);
  assert.equal(es.scenarios.length, 3);
  assert.equal(en.scenarios.length, 3);
  assert.equal(en.journeyClaimDescription({ ocsId: 'OCS-DEMO-1', customer: 'Sofia Rivera' }), 'OCS-DEMO-1 · Sofia Rivera · fictional records saved in this browser');
  assert.equal(es.stepDescription('claim'), 'Paso 1 del recorrido guiado · datos ficticios guardados solo en este navegador. Nada se envía.');
  assert.equal(dashboardDemoPanelCopy('fr').journeyTitle, es.journeyTitle, 'unsupported locales fall back to the current Spanish demo copy');
});
