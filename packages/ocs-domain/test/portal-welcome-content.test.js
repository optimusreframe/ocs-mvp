import assert from 'node:assert/strict';
import test from 'node:test';
import { portalWelcomeCustomerCopy } from '../src/portal-welcome-content.js';

test('approved portal welcome copy omits the legacy English staff-only draft footer', () => {
  const result = portalWelcomeCustomerCopy('Hello Alex.\n\nOpen the Client Portal.\n\nThis message is a draft for staff review.');
  assert.equal(result, 'Hello Alex.\n\nOpen the Client Portal.');
});

test('approved portal welcome copy omits the Spanish staff-only draft footer', () => {
  const result = portalWelcomeCustomerCopy('Hola Alex.\n\nAbre el Portal de cliente.\n\nEste mensaje es un borrador para revisión del personal.');
  assert.equal(result, 'Hola Alex.\n\nAbre el Portal de cliente.');
});

test('portal welcome projection preserves agency-authored copy and validates the bound', () => {
  assert.equal(portalWelcomeCustomerCopy('Welcome Alex.'), 'Welcome Alex.');
  assert.throws(() => portalWelcomeCustomerCopy(null), TypeError);
  assert.throws(() => portalWelcomeCustomerCopy('x'.repeat(4001)), TypeError);
});
