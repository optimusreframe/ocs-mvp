import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { scheduledAutomationHistoryButtonState } from './automation-scheduled-history-state.js';

test('empty scheduled history selection is disabled without showing a false loading state', () => {
  assert.deepEqual(scheduledAutomationHistoryButtonState(), { loading: false, disabled: true });
  assert.deepEqual(scheduledAutomationHistoryButtonState({ actionId: '', busyActionId: '' }), { loading: false, disabled: true });
});

test('selected scheduled history loads only for its matching in-flight action', () => {
  assert.deepEqual(scheduledAutomationHistoryButtonState({ actionId: 'action-a', busyActionId: 'action-a' }), { loading: true, disabled: true });
  assert.deepEqual(scheduledAutomationHistoryButtonState({ actionId: 'action-a', busyActionId: '' }), { loading: false, disabled: false });
  assert.deepEqual(scheduledAutomationHistoryButtonState({ actionId: 'action-a', busyActionId: 'action-b' }), { loading: false, disabled: true });
});

test('automation history renderer uses the tested selection-aware button state', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ scheduledAutomationHistoryButtonState \} from '\.\/automation-scheduled-history-state\.js'/);
  assert.match(source, /scheduledAutomationHistoryButtonState\(\{actionId:eventSelect\.value,busyActionId:localAutomationWorkspace\.scheduledHistoryBusy\}\)/);
  assert.match(source, /historyButtonState\.loading\?'Cargando…':'Consultar historial'/);
  assert.match(source, /eventRefresh\.disabled=historyButtonState\.disabled/);
});
