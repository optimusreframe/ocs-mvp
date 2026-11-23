import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
function bodyOf(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(start, -1, `missing source marker: ${startMarker}`);
  assert.notEqual(end, -1, `missing source marker: ${endMarker}`);
  return source.slice(start, end);
}

test('email approval drafts clear prior pages after denied list or pagination reads', () => {
  const body = bodyOf('async function loadEmailApprovalDrafts(', 'async function queueEmailClassification(');
  assert.match(body, /readAccessDenied\(error\)\)\{redactLocalApprovalReadState\(error\.message\);return\}/);
});

test('email and phone claim associations are purged when scoped association reads fail', () => {
  const email = bodyOf('async function loadLocalEmailMatchRecords(', 'async function loadLocalPhoneMatchRecords(');
  const phone = bodyOf('async function loadLocalPhoneMatchRecords(', 'async function persistLocalPhoneMatch(');
  assert.match(email, /readAccessDenied\(error\)\)\{localEmailMatchRecords\.request\+\+;localEmailMatchRecords\.items=\[\];localEmailMatchRecords\.nextCursor=null/);
  assert.match(email, /delete state\.emailMatches\[title\]/);
  assert.match(phone, /localPhoneMatchRecords\.items=\[\];localPhoneMatchRecords\.nextCursor=null/);
  assert.match(phone, /state\.phoneMatches=\{\}/);
});

test('claim export, assignee and job reads preserve HTTP status and clear related projections on 403', () => {
  const redactor = bodyOf('function redactLocalClaimExportReadState(', 'async function loadLocalClaimExportJobs(');
  const jobs = bodyOf('async function loadLocalClaimExportJobs(', 'async function queueLocalClaimExport(');
  const exports = bodyOf('async function loadLocalClaimExports(', 'async function loadLocalClaimExportAssignees(');
  const assignees = bodyOf('async function loadLocalClaimExportAssignees(', 'async function downloadLocalClaimExport(');
  assert.match(redactor, /requestToken\+\+;localClaimExports\.assigneeRequestToken\+\+;localClaimExports\.jobsRequestToken\+\+/);
  for (const value of ['items=[]', 'assignees=[]', 'jobs=[]', 'nextCursor=null', 'jobsCursor=null']) assert.ok(redactor.includes(value));
  assert.match(redactor, /filters\.assigneeMembershipId=''/, 'a denied report read clears the selected membership identifier');
  for (const body of [jobs, exports, assignees]) {
    assert.match(body, /status:response\.status/);
    assert.match(body, /error\.status===403/);
    assert.match(body, /redactLocalClaimExportReadState\(/);
  }
});
