import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const awaitReadAssignee=await readFile(new URL('./local-task-assignee-reader.js',import.meta.url),'utf8');
const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

test('denied task-list reads clear task rows, details and pending requests', () => {
  const loader = source.slice(source.indexOf('loadLocalTasksIndex=async function(append=false){'), source.indexOf('async function loadLocalTaskClaims(){'));
  assert.match(loader, /readAccessDenied\(error\)\)\{clearLocalTasksForAuthorizationChange\(\)/);
  assert.match(loader, /localTasksIndex\.error=error\.message;localTasksIndex\.loaded=true;renderLocalTasksIndex\(\)/);
});

test('denied claim-choice pages clear stale options and invalidate pagination', () => {
  const first = source.slice(source.indexOf('async function loadLocalTaskClaims(){'), source.indexOf('async function loadMoreLocalTaskClaims(){'));
  const more = source.slice(source.indexOf('async function loadMoreLocalTaskClaims(){'), source.indexOf('function renderLocalTasksIndexPreservingFormDraft(){'));
  for (const loader of [first, more]) {
    assert.match(loader, /readAccessDenied\(error\)\)/);
    assert.match(loader, /claimsRequest\+\+/);
    assert.match(loader, /claims=\[\];localTasksIndex\.claimsCursor=null/);
  }
});

test('denied task assignee, checklist and activity reads do not preserve previous rows or choices', () => {
  const assignees = source.slice(source.indexOf('async function loadLocalTaskAssignees('), source.indexOf('async function loadLocalTaskChecklist('));
  const checklist = source.slice(source.indexOf('async function loadLocalTaskChecklist('), source.indexOf('async function loadLocalTaskActivity('));
  const activity = source.slice(source.indexOf('async function loadLocalTaskActivity('), source.indexOf('async function updateLocalTaskChecklistItem('));
  assert.match(assignees,/loadLocalTaskAssigneesWithContext/);const reader=awaitReadAssignee;assert.match(reader,/if\(\[403,404\]\.includes\(error.status\)\)/);assert.match(reader,/items:\[\],region:null,nextCursor:null/);
  for(const reader of [checklist,activity])assert.match(reader, /readAccessDenied\(error\)\)\{await redactLocalTaskAccessAfterDenial\(error,\{taskId,reload:true\}\);return\}/);
});
