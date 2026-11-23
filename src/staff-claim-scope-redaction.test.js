import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
function bodyOf(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(start, -1, `missing source marker: ${startMarker}`);
  assert.notEqual(end, -1, `missing source marker: ${endMarker}`);
  return source.slice(start, end);
}

test('task list or checklist read denial clears the whole claim task scope and invalidates pending reads', () => {
  const redactor = bodyOf('function redactStaffTasksAfterDeniedRead(', 'function redactStaffTaskAssigneesAfterDeniedRead(');
  const list = bodyOf('async function loadStaffTasks(', 'function loadStaffTaskChecklist(');
  const checklist = bodyOf('async function loadStaffTaskChecklist(', 'function staffCalendarDateRange(');
  assert.match(redactor, /staffTaskGeneration\+\+;staffTaskChecklistGeneration\+\+;staffTaskAssigneeGeneration\+\+;staffTaskMutationGeneration\+\+/);
  for (const field of ['staffTaskPage=null', 'staffTaskCursor=null', 'staffTaskChecklist={taskId:', 'staffTaskAssignees=[]', 'staffTaskAssigneeCursor=null']) assert.ok(redactor.includes(field));
  assert.match(list, /loadStaffTasksWithContext/);
  assert.match(checklist, /loadStaffTaskChecklistWithContext/);
  const reader=readFileSync(new URL('./staff-task-reader.js',import.meta.url),'utf8');
  assert.match(reader,/if\(!scope.current\(\)\)return/);
  assert.match(reader,/await denied\(context,error,(?:scope|frame)\)/);
  assert.match(reader,/redactStaffClaimScopeAfterDeniedRead\(context,error/);
  assert.match(reader,/context.redactStaffTasksAfterDeniedRead\(error.message\)/);
});

test('activity and relationship history denials clear both caches and cancel paired requests', () => {
  const redactor = bodyOf('function redactStaffActivityAfterDeniedRead(', 'function redactStaffTasksAfterDeniedRead(');
  const activity = readFileSync(new URL('./staff-activity-reader.js', import.meta.url), 'utf8');
  const relationships = readFileSync(new URL('./staff-relationship-history-reader.js', import.meta.url), 'utf8');
  assert.match(redactor, /staffActivityGeneration\+\+;staffRelationshipHistoryGeneration\+\+/);
  assert.match(redactor, /staffActivityPage=null;staffActivityLoading=false/);
  assert.match(redactor, /staffRelationshipHistoryPage=null;staffRelationshipHistoryLoading=false/);
  assert.match(activity, /if \(\[403, 404\]\.includes\(error\.status\)\) \{context\.redactStaffActivityAfterDeniedRead\(error\.message\);return/);
  assert.match(relationships, /if \(\[403, 404\]\.includes\(error\.status\)\) \{context\.redactStaffActivityAfterDeniedRead\(error\.message\);return/);
});

test('calendar read denial clears cached events and edit form; write denial closes stale edit form', () => {
  const redactor = bodyOf('function redactStaffCalendarAfterDeniedRead(', 'function clearStaffClaimsWorkspace(');
  const load = bodyOf('async function loadStaffClaimCalendar(', 'function staffCalendarInputValue(');
  const save = bodyOf('async function saveStaffCalendarEvent(', 'async function cancelStaffCalendarEvent(');
  const cancel = bodyOf('async function cancelStaffCalendarEvent(', 'async function mutateStaffTaskChecklistItem(');
  assert.match(redactor, /staffCalendarGeneration\+\+;staffCalendarMutationGeneration\+\+/);
  assert.match(redactor, /staffCalendarData=null;staffCalendarFormOpen=false;staffCalendarEditing=null/);
  assert.match(load, /\[403,404\]\.includes\(error\.status\)\)\{redactStaffCalendarAfterDeniedRead\(error\.message\);return\}/);
  assert.match(load, /error\.status===401\)\{await handleStaffCalendarUnauthorized\(error,claimGeneration\);return\}/);
  assert.match(load, /await client\.readClaimCalendar\(claimId,\{\.\.\.range,includeTasks\}\);if\(!isCurrent\(\)\)return;[\s\S]*?staffCalendarData=data/);
  assert.match(save,/const operation=newStaffCalendarMutation\([\s\S]*operation\.calendarCivilProof=civilAttempt\.proof;return persistStaffCalendarMutation\(operation\)/);
  assert.match(cancel,/persistStaffCalendarMutation\(newStaffCalendarMutation\(/);
  const executor=bodyOf('async function persistStaffCalendarMutation(', 'function retryStaffCalendarMutation(');
  assert.match(executor,/error.status===401\)\{await handleStaffCalendarUnauthorized\(error,op.claimGeneration\)/);
  assert.match(executor,/error.status===404\|\|error.calendarIntentReadDenied\)\{redactStaffCalendarAfterDeniedRead\(error.message\)/);
  assert.match(executor,/staffCalendarWrite=false;staffCalendarFormOpen=false;staffCalendarEditing=null/);

});

test('calendar session denial redacts appointments before awaiting session inspection and preserves independent claim access', async () => {
  const redactor = bodyOf('function redactStaffCalendarAfterDeniedRead(', '\nasync function handleStaffCalendarUnauthorized(').split('\n')[0];
  const handler = bodyOf('async function handleStaffCalendarUnauthorized(', '\nfunction clearStaffClaimsWorkspace(').split('\n')[0];
  let resolveInspect; let clearCalls = 0; let renders = 0;
  const staffAuthSession = { snapshot: { mode: 'workspace-unavailable' }, inspect() { return new Promise(resolve => { resolveInspect = resolve; }); } };
  const run = new Function('staffAuthSession', 'renderStaffAuthGate', 'clearStaffClaimsWorkspace', `
    let staffCalendarPagination=null,staffCalendarPendingMutation=null,staffCalendarFormDraft=null;let staffCalendarGeneration=5,staffCalendarMutationGeneration=8,staffCalendarRead=true,staffCalendarWrite=true;
    let staffCalendarLoading=true,staffCalendarSaving=true,staffCalendarError='',staffCalendarData={items:[{id:'prior-appointment'}]},staffCalendarFormOpen=true,staffCalendarEditing={id:'appointment-a'};
    let staffClaimsGeneration=17;
    ${redactor}
    ${handler}
    return { handleStaffCalendarUnauthorized, get snapshot(){return {staffCalendarGeneration,staffCalendarMutationGeneration,staffCalendarRead,staffCalendarWrite,staffCalendarLoading,staffCalendarSaving,staffCalendarError,staffCalendarData,staffCalendarFormOpen,staffCalendarEditing,staffClaimsGeneration}} };
  `)(staffAuthSession, () => { renders++; }, () => { clearCalls++; });
  const denied=Object.assign(new Error('Calendar session expired.'),{status:401});
  const pending=run.handleStaffCalendarUnauthorized(denied,17);
  assert.equal(run.snapshot.staffCalendarRead,false);
  assert.equal(run.snapshot.staffCalendarWrite,false);
  assert.equal(run.snapshot.staffCalendarData,null);
  assert.equal(run.snapshot.staffCalendarEditing,null);
  assert.equal(run.snapshot.staffCalendarFormOpen,false);
  assert.equal(run.snapshot.staffCalendarSaving,false);
  assert.equal(run.snapshot.staffClaimsGeneration,17,'claim scope remains intact pending session inspection');
  assert.equal(clearCalls,0);
  staffAuthSession.snapshot={mode:'workspace-unavailable'};resolveInspect();await pending;
  assert.equal(clearCalls,0,'an unavailable OIDC session must not be mistaken for a different authorized claim context');
  assert.equal(renders,1);
});

test('denied assignee lookups clear cached membership choices', () => {
  const taskChoices = bodyOf('async function loadStaffTaskAssignees(', 'async function createStaffTask(');
  const claimChoices = bodyOf('async function loadStaffAssignees(', 'async function assignStaffClaim(');
  assert.match(taskChoices,/staffClaimMutationHelpers\?\.loadStaffTaskAssigneesWithContext/);
  const taskReader=readFileSync(new URL('./staff-task-assignee-reader.js',import.meta.url),'utf8');assert.match(taskReader,/error.status===403/);assert.match(taskReader,/hide\(context,error.message\);context.staffTasksWrite=false/);
  assert.match(claimChoices,/staffClaimMutationHelpers\.loadStaffAssigneesWithContext/);
  const assignmentModule=readFileSync(new URL('./staff-claim-assignment.js',import.meta.url),'utf8');
  assert.match(assignmentModule,/if \(error\.status === 403 \|\| error\.status === 404\) context\.staffCanAssign = false/);
  assert.match(assignmentModule,/hideAssignees\(context, \{ selected: readAccessDenied\(error\) \}\)/);
});

test('denied note reads invalidate only the note projection and editor through their shared redactor', () => {
  const notes = readFileSync(new URL('./staff-notes-reader.js', import.meta.url), 'utf8');
  assert.match(notes, /context\.clearStaffNotes\(\);context\.staffNotesError = message/);
  assert.match(notes, /if \(\[403, 404\]\.includes\(error\.status\)\) \{hideNotes\(context, error\.message\);return/);
});
