import test from 'node:test';
import assert from 'node:assert/strict';
import { claimDisplayReference } from './claim-display-reference.js';

test('claim display prefers a product claim number when present', () => {
  assert.equal(claimDisplayReference({ claimNumber: ' OCS-26-01482 ', id: '61111111-1111-4111-8111-111111111111' }), 'OCS-26-01482');
});

test('claim display never exposes a full internal UUID', () => {
  const reference = claimDisplayReference({ id: '61111111-1111-4111-8111-111111111111' });
  assert.equal(reference, 'OCS-61111111');
  assert.equal(reference.includes('61111111-1111-4111-8111-111111111111'), false);
});

test('claim display handles malformed and overlong references safely', () => {
  assert.equal(claimDisplayReference({ id: 'not-a-uuid' }), 'Claim sin referencia');
  assert.equal(claimDisplayReference({ claimNumber: `OCS-${'X'.repeat(80)}` }).length, 48);
});
