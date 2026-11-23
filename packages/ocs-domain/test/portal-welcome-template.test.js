import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError } from '../src/errors.js';
import { validateWelcomeTemplate } from '../src/portal.js';

test('welcome template accepts only supported merge fields and normalizes line endings', () => {
  const result = validateWelcomeTemplate({
    subject: 'Welcome {{agency_name}} · {{claim_number}}',
    body: 'Hello {{policyholder_name}}\r\nClaim {{claim_number}}',
  });

  assert.deepEqual(result, {
    subject: 'Welcome {{agency_name}} · {{claim_number}}',
    body: 'Hello {{policyholder_name}}\nClaim {{claim_number}}',
    placeholders: ['agency_name', 'claim_number', 'policyholder_name'],
  });
});

test('welcome template validates and canonicalizes a complete Spanish variant', () => {
  const result = validateWelcomeTemplate({
    subject: 'Welcome {{ agency_name }}', body: 'Hello {{policyholder_name}}',
    subjectEs: 'Bienvenido {{ agency_name }}', bodyEs: 'Hola {{policyholder_name}}\r\nClaim {{ claim_number }}',
  });
  assert.equal(result.subjectEs, 'Bienvenido {{agency_name}}');
  assert.equal(result.bodyEs, 'Hola {{policyholder_name}}\nClaim {{claim_number}}');
});

test('welcome template rejects an incomplete Spanish variant or unsupported Spanish merge field', () => {
  assert.throws(() => validateWelcomeTemplate({ subject: 'Welcome', body: 'Hello', subjectEs: 'Hola' }), /Spanish/);
  assert.throws(() => validateWelcomeTemplate({ subject: 'Welcome', body: 'Hello', subjectEs: 'Hola', bodyEs: '{{customer_email}}' }), /unsupported variable/);
});

test('welcome template rejects unknown, incomplete, multiline subject, and control characters', () => {
  for (const input of [
    { subject: 'Welcome {{unknown}}', body: 'Hello' },
    { subject: 'Welcome', body: 'Claim {{claim_number' },
    { subject: 'Welcome\n{{agency_name}}', body: 'Hello' },
    { subject: 'Welcome', body: 'Hello\u0001' },
  ]) {
    assert.throws(() => validateWelcomeTemplate(input), (error) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, 'VALIDATION_ERROR');
      assert.equal(error.status, 422);
      return true;
    });
  }
});

test('unknown welcome-template variables are not reflected in validation errors', () => {
  const canary = 'CANARY_PRIVATE_TEMPLATE_KEY_92fda';
  assert.throws(
    () => validateWelcomeTemplate({ subject: `Welcome {{${canary}}}`, body: 'Hello' }),
    (error) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, 'VALIDATION_ERROR');
      assert.equal(error.status, 422);
      assert.equal(error.message, 'Welcome template contains an unsupported variable.');
      assert.equal(error.message.includes(canary), false);
      return true;
    },
  );
});

test('welcome template enforces bounded subject and body lengths', () => {
  assert.throws(() => validateWelcomeTemplate({ subject: 'x'.repeat(201), body: 'Valid' }), /subject/);
  assert.throws(() => validateWelcomeTemplate({ subject: 'Valid', body: 'x'.repeat(4001) }), /body/);
});
