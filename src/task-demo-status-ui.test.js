import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

test('browser demo editor and Kanban expose only valid lifecycle transitions', () => {
  assert.match(source, /for\(const value of demoTaskStatusOptions\(item\?\.status\|\|'open'\)\.filter\(value=>value!=='cancelled'\|\|item\?\.status==='cancelled'\|\|draft\?\.status==='cancelled'\)\)/);
  assert.match(source, /for\(const statusValue of demoTaskStatusOptions\(item\.status\)\)/);
  assert.match(source, /const requestedStatus=String\(values\.get\('status'\)\);if\(requestedStatus==='cancelled'&&current\.status!=='cancelled'&&localTasksIndex\.cancelConfirmedTaskId!==current\.id\)\{localTasksIndex\.cancelConfirmationTaskId=current\.id;localTasksIndex\.cancelConfirmationSource='browser-editor'/);
  assert.match(source, /const transitioned=moveDemoTaskStatus\(before,\{taskId:current\.id,status:requestedStatus,updatedAt:now\}\)/);
  assert.match(source, /New demo tasks must start open/);
});

test('button save and keyboard form submit share validation and persistence behavior', () => {
  assert.match(source, /action==='save'\)\{saveBrowserDemoTaskEditor\(browserTaskButton\.closest\('form'\)\)/);
  assert.match(source, /document\.addEventListener\('submit',event=>\{const form=event\.target\.closest\?\.\('\[data-browser-task-editor\]'\);if\(!form\)return;event\.preventDefault\(\);event\.stopImmediatePropagation\(\);saveBrowserDemoTaskEditor\(form\)\}/);
});

test('failed task persistence restores the prior snapshot across editor, Kanban, and deletion', () => {
  assert.match(source, /const before=localTasksIndex\.browserItems/);
  assert.match(source, /const commit=commitTaskDemoSnapshot\(before,next,snapshot=>saveBrowserDemoTasks\(snapshot\)\);localTasksIndex\.browserItems=commit\.items;if\(!commit\.persisted\)\{renderLocalTasksIndex\(\);return\}/);
  assert.match(source, /if\(!commit\.persisted\)\{renderLocalTasksIndex\(\);return\}localTasksIndex\.error='';localTasksIndex\.message='Estado actualizado solo en la demo local\.'/);
  assert.match(source, /if\(action==='delete'&&item\)[\s\S]*?const commit=commitTaskDemoSnapshot\(before,next,snapshot=>saveBrowserDemoTasks\(snapshot\)\);localTasksIndex\.browserItems=commit\.items;if\(!commit\.persisted\)/);
});

test('API task cancellation requires an accessible in-page confirmation and terminal tasks stay protected', () => {
  assert.match(source, /cancelConfirmationTaskId:'',/);
  assert.match(source, /dialog\.setAttribute\('aria-labelledby','local-api-task-cancel-title'\)/);
  assert.match(source, /dialog\.setAttribute\('aria-describedby','local-api-task-cancel-description'\)/);
  assert.match(source, /dataset\.localApiTaskCancelDecision='keep'/);
  assert.match(source, /dataset\.localApiTaskCancelDecision='confirm'/);
  assert.match(source, /dataset\.localApiTaskCancelDecision==='confirm'[\s\S]*?if\(source==='api'\)\{renderLocalTasksIndex\(\);void updateLocalTask\(taskId,\{status:'cancelled'\}\);return\}/);
  assert.match(source, /if\(status==='cancelled'\)\{const item=localTasksIndex\.items\.find[\s\S]*?localTasksIndex\.cancelConfirmationSource='api';renderLocalTasksIndex\(\);return\}/);
  assert.match(source, /!\['done','cancelled'\]\.includes\(item\.status\)/);
  assert.doesNotMatch(source, /status==='cancelled'&&!window\.confirm/);
});

test('API task cancellation dialog follows the active Spanish or English interface locale', () => {
  assert.match(source, /const en=state\.uiLanguage==='en'/);
  assert.match(source, /en\?'Cancel task':'Cancelar tarea'/);
  assert.match(source, /en\?`Cancel “\$\{task\.title\}”\? This change will be recorded in the local audit history, and the task cannot be reopened\.`:`¿Cancelar/);
  assert.match(source, /en\?'Keep task':'Mantener tarea'/);
  assert.match(source, /en\?'Confirm cancellation':'Confirmar cancelación'/);
});

test('leaving Tasks closes its top-layer cancellation dialog and discards the pending choice', () => {
  assert.match(source, /active!=='tasks'&&localTasksIndex\.cancelConfirmationTaskId\)\{localTasksIndex\.cancelConfirmationTaskId='';localTasksIndex\.cancelConfirmationSource='';const dialog=document\.querySelector\('#tasks \.local-api-task-cancel-dialog'\);if\(dialog\?\.open\)dialog\.close\(\)\}/);
});

test('API and browser-only task cancellation paths all converge on the same confirmed action', () => {
  assert.match(source, /function renderBrowserDemoTasks\(panel\)[\s\S]*?renderLocalTaskCancellationDialog\(panel\)/);
  assert.match(source, /if\(action==='cancel'&&item&&!\['done','cancelled'\]\.includes\(item\.status\)\)\{localTasksIndex\.cancelConfirmationTaskId=item\.id;localTasksIndex\.cancelConfirmationSource='browser-action';renderLocalTasksIndex\(\);return\}/);
  assert.match(source, /taskStatus\.value==='cancelled'&&selected&&!\['done','cancelled'\]\.includes\(selected\.status\)\)\{localTasksIndex\.cancelConfirmationTaskId=selected\.id;localTasksIndex\.cancelConfirmationSource='browser-status';renderLocalTasksIndex\(\);return\}/);
  assert.match(source, /source==='browser-editor'[\s\S]*?cancelConfirmedTaskId=taskId;saveBrowserDemoTaskEditor\(form\)/);
});
