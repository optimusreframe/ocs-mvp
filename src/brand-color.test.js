import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBrandColor } from './brand-color.js';

test('brand color accepts only six digit hexadecimal values', () => {
  assert.equal(normalizeBrandColor('#3867D6'), '#3867D6');
  for (const invalid of ['red', 'transparent', '#fff', '#12345678', 'url(javascript:alert(1))', null, 42]) {
    assert.equal(normalizeBrandColor(invalid), '#007aff');
  }
});

test('brand color uses a validated fallback and then the built-in fallback', () => {
  assert.equal(normalizeBrandColor('', '#1d1d1f'), '#1d1d1f');
  assert.equal(normalizeBrandColor('', 'red'), '#007aff');
});
