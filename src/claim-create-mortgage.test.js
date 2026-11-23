import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeClaimCreateMortgage } from './claim-create-mortgage.js';

test('manual claim onboarding leaves mortgage optional when no mortgage data is entered', () => {
  assert.equal(normalizeClaimCreateMortgage(), null);
  assert.equal(normalizeClaimCreateMortgage({ lenderName: '  ' }), null);
});

test('manual claim onboarding normalizes optional mortgage fields for the selected property', () => {
  assert.deepEqual(normalizeClaimCreateMortgage({
    lenderName: '  Synthetic Home Servicing  ', loanStatus: 'active', escrowStatus: 'escrowed', lastVerifiedOn: '2026-11-01',
  }), { lenderName: 'Synthetic Home Servicing', loanStatus: 'active', escrowStatus: 'escrowed', lastVerifiedOn: '2026-11-01' });
});

test('mortgage fields require a lender and valid status and calendar date', () => {
  assert.throws(() => normalizeClaimCreateMortgage({ loanStatus: 'active' }), /entidad hipotecaria/);
  assert.throws(() => normalizeClaimCreateMortgage({ lenderName: 'Synthetic Lender', loanStatus: 'pending' }), /estado hipotecario/);
  assert.throws(() => normalizeClaimCreateMortgage({ lenderName: 'Synthetic Lender', lastVerifiedOn: '2026-02-31' }), /fecha de verificación/);
  assert.throws(() => normalizeClaimCreateMortgage({ lenderName: `x${'x'.repeat(160)}` }), /160 caracteres/);
});
