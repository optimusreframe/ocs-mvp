import test from 'node:test';
import assert from 'node:assert/strict';
import { isMembershiplessSupportReadRoute, isMemberSupportReadRoute, isSingleClaimSupportExportRequest } from '../support-read-routes.js';

const claim = '31111111-1111-4111-8111-111111111111';
const doc = '41111111-1111-4111-8111-111111111111';
const exportId = '51111111-1111-4111-8111-111111111111';

test('membershipless JIT admits exact claim reads and claim-filtered association lists', () => {
  for (const path of [
    `/v1/claims/${claim}`,
    `/v1/claims/${claim}/summary`,
    `/v1/claims/${claim}/activity`,
    `/v1/claims/${claim}/documents`,
    `/v1/claims/${claim}/documents/${doc}`,
    `/v1/claims/${claim}/documents/${doc}/content`,
  ]) assert.equal(isMembershiplessSupportReadRoute('GET', path), true, `${path} is an explicit membershipless read`);
  for (const path of ['/v1/email-matches','/v1/phone-matches']) {
    assert.equal(isMembershiplessSupportReadRoute('GET', path, claim), true, `${path} admits a filtered read for this claim`);
    assert.equal(isMembershiplessSupportReadRoute('GET', path), false, `${path} without a claim filter is not admitted`);
    assert.equal(isMembershiplessSupportReadRoute('GET', path, 'not-a-uuid'), false, `${path} with an invalid claim filter is not admitted`);
  }

  for (const [method, path] of [
    ['POST', `/v1/claims/${claim}`],
    ['DELETE', `/v1/claims/${claim}`],
    ['GET', `/v1/claims/${claim}/workflow`],
    ['GET', `/v1/claims/${claim}/documents/${doc}/content/extra`],
    ['GET', '/v1/claims'],
    ['GET', '/v1/exports'],
    ['GET', '/v1/reports/assignees'],
    ['GET', '/v1/activity'],
    ['GET', '/v1/support-tickets'],
    ['GET', '/v1/platform/operators'],
    ['GET', '/v1/platform/support-grants'],
    ['GET', '/v1/finance/source-rows'],
    ['GET', '/v1/finance/claim-options'],
    ['GET', `/v1/exports/${exportId}/content`],
    ['GET', '/v1/email-matches/'],
  ]) assert.equal(isMembershiplessSupportReadRoute(method, path), false, `${method} ${path} is outside the allowlist`);

  assert.equal(isMembershiplessSupportReadRoute('HEAD', `/v1/claims/${claim}`), true);
  assert.equal(isMembershiplessSupportReadRoute('GET', `/v1/claims/${claim.replace('-4111-', '-9111-')}`), false, 'UUID version nibble must be valid');
});

test('member JIT reads remain exact and filtered association routes require a valid claim ID', () => {
  for (const path of ['/v1/claims', '/v1/dashboard/summary', '/v1/exports', `/v1/claims/${claim}/workflow`, `/v1/exports/${exportId}/content`]) {
    assert.equal(isMemberSupportReadRoute('GET', path), true, `${path} is an explicit member read`);
  }
  assert.equal(isMemberSupportReadRoute('HEAD', '/v1/email-matches', claim), true);
  assert.equal(isMemberSupportReadRoute('GET', '/v1/phone-matches', claim), true);
  assert.equal(isMemberSupportReadRoute('GET', '/v1/email-matches'), false, 'unfiltered communication lists are not admitted');
  assert.equal(isMemberSupportReadRoute('GET', '/v1/email-matches', 'not-a-uuid'), false);
  assert.equal(isMemberSupportReadRoute('PUT', '/v1/email-matches', claim), false);
  assert.equal(isMemberSupportReadRoute('GET', `/v1/exports/${exportId}/content/extra`), false);
  assert.equal(isMemberSupportReadRoute('POST', '/v1/exports/claims'), false);
  assert.equal(isMemberSupportReadRoute('GET', '/v1/reports/assignees'), false, 'claim grants do not widen report assignee visibility');
  assert.equal(isMemberSupportReadRoute('GET', '/v1/activity'), false, 'claim grants do not widen the global audit feed');
  assert.equal(isMemberSupportReadRoute('GET', '/v1/support-tickets'), false, 'claim grants do not widen the agency support queue');
  assert.equal(isMemberSupportReadRoute('GET', '/v1/platform/operators'), false, 'claim grants do not expose global operator administration');
  assert.equal(isMemberSupportReadRoute('GET', '/v1/platform/support-grants'), false, 'claim grants do not expose global support administration');
});

test('support CSV export admission requires one exact claim and a valid UUID', () => {
  assert.equal(isSingleClaimSupportExportRequest('POST', '/v1/exports/claims', claim), true);
  assert.equal(isSingleClaimSupportExportRequest('POST', '/v1/exports/claims', null), false);
  assert.equal(isSingleClaimSupportExportRequest('POST', '/v1/exports/claims', 'bad-id'), false);
  assert.equal(isSingleClaimSupportExportRequest('GET', '/v1/exports/claims', claim), false);
  assert.equal(isSingleClaimSupportExportRequest('POST', '/v1/exports/claims/jobs', claim), false);
});
