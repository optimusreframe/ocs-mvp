import assert from 'node:assert/strict';
import test from 'node:test';
import { collectLocalReadinessSnapshot } from './local-readiness-snapshot.js';

test('local readiness snapshot uses an empty environment and strips requirements and identifiers', () => {
  let passedEnv;
  const snapshot = collectLocalReadinessSnapshot({
    collect: (options) => {
      passedEnv = options.env;
      return {
        status: 'blocked', ready: false, externalConnectionsAttempted: false,
        checks: [{ name: 'worker.x', status: 'blocked', code: 'missing', requirements: { secret: 'omit' }, workerId: 'private-id' }],
        humanDecisionGates: [{ id: 'D-14', topic: 'global_operator_authority', readinessChecks: ['private'] }],
      };
    },
    now: () => new Date('2026-11-10T15:00:00.000Z'),
  });
  assert.deepEqual(passedEnv, {});
  assert.equal(snapshot.capturedAt, '2026-11-10T15:00:00.000Z');
  assert.equal(snapshot.externalConnectionsAttempted, false);
  assert.deepEqual(snapshot.checks, [{ name: 'worker.x', status: 'blocked', code: 'missing' }]);
  assert.deepEqual(snapshot.humanDecisionGates, [{ id: 'D-14', topic: 'global_operator_authority' }]);
  assert.doesNotMatch(JSON.stringify(snapshot), /secret|private-id|readinessChecks/);
});

test('local readiness snapshot rejects an injected collector that attempts external connections', () => {
  assert.throws(() => collectLocalReadinessSnapshot({ collect: () => ({ externalConnectionsAttempted: true }) }));
});
