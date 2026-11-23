import test from 'node:test';
import assert from 'node:assert/strict';
import { customerDirectoryRequestIsCurrent } from './customer-directory-request-scope.js';

const request = Object.freeze({
  requestId: 4,
  currentRequestId: 4,
  actor: 'adjuster-a',
  currentActor: 'adjuster-a',
  directoryActor: 'adjuster-a',
  agencyContext: 'agency-a|adjuster|clients.read',
  currentWorkspaceAgencyContext: 'agency-a|adjuster|clients.read',
  currentAgencyContext: 'agency-a|adjuster|clients.read',
});

test('Customer 360 applies a directory response only within its current request, actor, role and agency context', () => {
  assert.equal(customerDirectoryRequestIsCurrent(request), true);
  assert.equal(customerDirectoryRequestIsCurrent({ ...request, currentRequestId: 5 }), false);
  assert.equal(customerDirectoryRequestIsCurrent({ ...request, currentActor: 'admin-a' }), false);
  assert.equal(customerDirectoryRequestIsCurrent({ ...request, directoryActor: 'admin-a' }), false);
  assert.equal(customerDirectoryRequestIsCurrent({ ...request, currentWorkspaceAgencyContext: 'agency-b|adjuster|clients.read' }), false);
});

test('Customer 360 fences a response when session agency or role changed before the workspace rerendered', () => {
  assert.equal(customerDirectoryRequestIsCurrent({
    ...request,
    currentAgencyContext: 'agency-b|adjuster|clients.read',
  }), false);
  assert.equal(customerDirectoryRequestIsCurrent({
    ...request,
    currentAgencyContext: 'agency-a|admin|clients.read',
  }), false);
});

test('Customer 360 rejects malformed or missing directory request context', () => {
  assert.equal(customerDirectoryRequestIsCurrent({ ...request, requestId: 0 }), false);
  assert.equal(customerDirectoryRequestIsCurrent({ ...request, actor: '' }), false);
  assert.equal(customerDirectoryRequestIsCurrent({ ...request, agencyContext: '' }), false);
});
