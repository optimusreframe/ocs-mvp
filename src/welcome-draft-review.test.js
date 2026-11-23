import test from 'node:test';
import assert from 'node:assert/strict';
import { welcomeDraftApprovalFilter, welcomeDraftPortalTarget } from './welcome-draft-review.js';

test('filters the approval queue by a normalized claim reference', () => {
  assert.deepEqual(welcomeDraftApprovalFilter('  OCS-1234ABCD  '), { q: 'OCS-1234ABCD', status: '' });
});

test('does not create an unusable approval filter', () => {
  assert.equal(welcomeDraftApprovalFilter('   '), null);
  assert.equal(welcomeDraftApprovalFilter('x'.repeat(101)), null);
});

test('routes only the expected Welcome CTA to the local Client Portal', () => {
  assert.equal(welcomeDraftPortalTarget({ ctaLabel: 'VER CLAIMS', ctaPath: '/#portal' }), 'portal');
  assert.equal(welcomeDraftPortalTarget({ ctaLabel: 'Other', ctaPath: '/#portal' }), null);
  assert.equal(welcomeDraftPortalTarget({ ctaLabel: 'VER CLAIMS', ctaPath: 'https://example.invalid' }), null);
  assert.equal(welcomeDraftPortalTarget(null), null);
});
