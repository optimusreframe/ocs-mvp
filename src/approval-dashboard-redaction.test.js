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

test('dashboard claims queue clears prior pages and fences the denied response', () => {
  const body = bodyOf('async function loadLocalDashboardQueue(', 'function renderLocalEmailClassificationSummary(');
  assert.match(body, /readAccessDenied\(error\)\)\{localDashboardQueue\.request\+\+;Object\.assign\(localDashboardQueue,\{items:\[\],nextCursor:null,busy:false,error:error\.message,loaded:true\}\)/);
});

test('approval read denial clears proposals, claim and assignee choices, previews, forms and related email cache', () => {
  const redactor = bodyOf('function redactLocalApprovalReadState(', 'async function loadLocalApprovals(');
  const approvalLoader = bodyOf('async function loadLocalApprovals(', 'function openWelcomeDraftReview(');
  const emailLoader = bodyOf('async function loadEmailApprovalDrafts(', 'async function queueEmailClassification(');
  for (const field of ['items=[]', 'claims=[]', 'taskAssignees=[]', 'selectedId=\'\'', 'confirmation=null', 'localEmailApprovalDrafts.items=[]']) assert.ok(redactor.includes(field));
  assert.match(redactor, /localApprovals\.requestToken\+\+;localApprovals\.claimsRequest\+\+;localApprovals\.taskAssigneeRequest\+\+/);
  assert.match(approvalLoader, /readAccessDenied\(error\)\)\{redactLocalApprovalReadState\(error\.message\);return\}/);
  assert.match(emailLoader, /readAccessDenied\(error\)\)\{redactLocalApprovalReadState\(error\.message\);return\}/);
});

test('approval claim choices clear cached pages and editing context on denied claim lookup', () => {
  const body = bodyOf('async function loadLocalApprovalClaims(', 'async function loadLocalApprovedTaskAssignees(');
  assert.match(body, /readAccessDenied\(error\)\)\{localApprovals\.claimsRequest\+\+;localApprovals\.claims=\[\];localApprovals\.claimsCursor=null/);
  assert.match(body, /localApprovals\.form='';localApprovals\.editing=null;renderLocalApprovals\(\);return/);
});

test('approval queue filter renders only controls defined by its own form', () => {
  const renderer = bodyOf('function renderLocalApprovals()', 'function localApiActorId()');
  const start = renderer.indexOf("filter.dataset.localApprovalFilter=''");
  const end = renderer.indexOf('const message=', start);
  const filter = renderer.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(filter, /filter\.append\(queryLabel,statusLabel,apply\)/);
  assert.doesNotMatch(filter, /overdueLabel/);
});
