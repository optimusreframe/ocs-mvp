import test from 'node:test';
import assert from 'node:assert/strict';
import { canWriteMortgageSensitiveDocument, mortgageVisibilityAllows } from '../src/mortgage-access.js';

test('Mortgage visibility is an independent gate for mortgage metadata and policy source documents',()=>{
  assert.equal(mortgageVisibilityAllows('agency_admin','hidden'),true);
  assert.equal(mortgageVisibilityAllows('adjuster','visible'),true);
  assert.equal(mortgageVisibilityAllows('assistant','hidden'),false);
  assert.equal(canWriteMortgageSensitiveDocument('adjuster','hidden','policy_source'),false);
  assert.equal(canWriteMortgageSensitiveDocument('adjuster','hidden','mortgage_statement'),false);
  assert.equal(canWriteMortgageSensitiveDocument('adjuster','visible','policy_source'),true);
  assert.equal(canWriteMortgageSensitiveDocument('adjuster','hidden','estimate'),true,'the Mortgage gate applies only to Mortgage-sensitive documents');
  assert.equal(canWriteMortgageSensitiveDocument('agency_admin','hidden','policy_source'),true);
});
