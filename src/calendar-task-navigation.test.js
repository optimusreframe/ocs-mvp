import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

test('Calendar task navigation invalidates the Tasks cache before routing with its search', () => {
  const handler = demo.match(/const calendarOpenTasks=event\.target\.closest\?\.\('\[data-local-task-calendar-open-tasks\]'\);[\s\S]*?window\.go\?\.\('tasks'\);return\}/)?.[0] ?? '';
  assert.notEqual(handler, '', 'Calendar task navigation handler should exist');
  assert.match(handler, /localTasksIndex\.q=task\?\.title\|\|''/);
  assert.match(handler, /localTasksIndex\.items=\[\];localTasksIndex\.nextCursor=null;localTasksIndex\.loaded=false;window\.go/);
});

test('returning to Calendar reloads task projections after edits made in Tasks', () => {
  const routeSync = demo.match(/const syncClaimsRoute=\(\)=>\{[\s\S]*?\};\s*const routeObserver=/)?.[0] ?? '';
  assert.notEqual(routeSync, '', 'screen route observer should exist');
  assert.match(routeSync, /if\(active==='tasks'\)\{[\s\S]*?localTasksIndex\.loaded=false;[\s\S]*?loadLocalTasksIndex\(\)\}/);
  assert.match(routeSync, /if\(active==='calendar'\)loadLocalCalendarWorkspace\(\)/);
});
