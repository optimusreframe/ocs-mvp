import test from 'node:test';
import assert from 'node:assert/strict';
import { customerTabClientAvailable, customerTabKeyboardTarget, resolveCustomerTabSelection } from './customer-tab-navigation.js';

test('Customer 360 tab keyboard navigation wraps and skips disabled tabs', () => {
  const enabled = ['profile', 'claims', 'mortgages'];
  assert.equal(customerTabKeyboardTarget(enabled, 'profile', 'ArrowLeft'), 'mortgages');
  assert.equal(customerTabKeyboardTarget(enabled, 'claims', 'ArrowRight'), 'mortgages');
  assert.equal(customerTabKeyboardTarget(enabled, 'mortgages', 'ArrowRight'), 'profile');
});

test('Customer 360 Home and End select the first and last enabled tabs', () => {
  const enabled = ['claims', 'documents', 'notes'];
  assert.equal(customerTabKeyboardTarget(enabled, 'documents', 'Home'), 'claims');
  assert.equal(customerTabKeyboardTarget(enabled, 'claims', 'End'), 'notes');
});

test('Customer 360 tab keyboard navigation ignores unrelated keys and empty tabs', () => {
  assert.equal(customerTabKeyboardTarget([], 'profile', 'ArrowRight'), null);
  assert.equal(customerTabKeyboardTarget(['profile'], 'profile', 'Enter'), null);
});

test('Customer 360 falls back to the first role-accessible tab when the selected tab is revoked', () => {
  const tabs = [['profile', 'Client'], ['claims', 'Claims'], ['mortgages', 'Mortgages']];
  const allowed = new Set(['profile', 'claims']);
  assert.equal(resolveCustomerTabSelection(tabs, 'mortgages', (id) => allowed.has(id)), 'profile');
  assert.equal(resolveCustomerTabSelection(tabs, 'claims', (id) => allowed.has(id)), 'claims');
  assert.equal(resolveCustomerTabSelection(tabs, 'mortgages', () => false), '');
  assert.equal(resolveCustomerTabSelection(null, 'mortgages', () => true), '');
});

test('Customer 360 has no selected tab while the directory has no authorized active client', () => {
  const tabs = [['profile', 'Client'], ['claims', 'Claims']];
  const roleAllowsTab = () => true;
  const clientAvailability = 'empty';
  const isSelectable = (id) => roleAllowsTab(id) && clientAvailability === 'available';
  assert.equal(resolveCustomerTabSelection(tabs, 'profile', isSelectable), '');
});

test('an explicitly scoped authorized claim remains open while client directory verification is pending', () => {
  const claims = [{ id: 'claim-a', clientId: 'client-a' }, { id: 'claim-b', clientId: 'client-b' }];
  assert.equal(customerTabClientAvailable('claims', 'loading', { claimId: 'claim-a', clientId: 'client-a', claims }), true);
  assert.equal(customerTabClientAvailable('profile', 'loading', { claimId: 'claim-a', clientId: 'client-a', claims }), false);
  assert.equal(customerTabClientAvailable('claims', 'empty', { claimId: 'claim-a', clientId: 'client-b', claims }), false);
  assert.equal(customerTabClientAvailable('claims', 'loading', { claimId: 'claim-missing', clientId: 'client-a', claims }), false);
  assert.equal(customerTabClientAvailable('claims', 'available', { clientId: 'client-a', claims }), true);
});
