import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readAccessDenied } from './read-access-denied.js';

test('approval and email readers fail closed for expired, denied, and hidden resources', () => {
  for (const status of [401, 403, 404]) assert.equal(readAccessDenied({ status }), true);
  for (const status of [400, 409, 429, 500]) assert.equal(readAccessDenied({ status }), false);
  assert.equal(readAccessDenied(new Error('network unavailable')), false);
});

test('approval, email, match, and claim-choice paginated reads clear stale cache on access denial', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const loaders = [
    source.slice(source.indexOf('async function loadLocalApprovals('), source.indexOf('function openWelcomeDraftReview(')),
    source.slice(source.indexOf('async function loadEmailApprovalDrafts('), source.indexOf('async function queueEmailClassification(')),
    source.slice(source.indexOf('async function loadLocalEmailMatchRecords('), source.indexOf('async function loadLocalPhoneMatchRecords(')),
    source.slice(source.indexOf('async function loadLocalApprovalClaims('), source.indexOf('async function loadLocalApprovedTaskAssignees(')),
    source.slice(source.indexOf('async function loadLocalDashboardQueue('), source.indexOf('function renderLocalDashboardPriorityInbox(')),
  ];
  assert.ok(loaders.every(body => body.includes('readAccessDenied(error)')));
  assert.match(loaders[2], /localEmailMatchRecords\.items=\[\];localEmailMatchRecords\.nextCursor=null/);
  assert.match(loaders[3], /localApprovals\.claims=\[\];localApprovals\.claimsCursor=null/);
  assert.match(loaders[4], /localDashboardQueue\.request\+\+;Object\.assign\(localDashboardQueue,\{items:\[\],nextCursor:null,busy:false,error:error\.message,loaded:true\}\)/);
});
