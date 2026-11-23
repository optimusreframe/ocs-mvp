import test from 'node:test';
import assert from 'node:assert/strict';
import { demoProgressLevel } from './demo-progress-level.js';

test('maps percentages to clamped five-percent presentation levels', () => {
  for (const [input, expected] of [[0, 0], [2.49, 0], [2.5, 1], [52.5, 11], [100, 20], [150, 20], [-5, 0], ['invalid', 0]]) {
    assert.equal(demoProgressLevel(input), expected);
  }
});
