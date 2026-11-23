import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { runChildWithTimeout } from './child-runner.js';

function fakeChild({ exitOnTerm = true } = {}) {
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.kills = [];
  child.kill = (signal) => {
    child.kills.push(signal);
    if (signal === 'SIGTERM' && exitOnTerm) {
      child.signalCode = signal;
      queueMicrotask(() => child.emit('exit', null, signal));
    }
    if (signal === 'SIGKILL') {
      child.signalCode = signal;
      queueMicrotask(() => child.emit('exit', null, signal));
    }
    return true;
  };
  return child;
}

test('child runner returns the child exit code and clears the timeout', async () => {
  const child = fakeChild();
  const result = runChildWithTimeout('node', ['--version'], {
    env: {},
    timeoutMs: 100,
    spawnChild: () => child,
  });
  child.exitCode = 7;
  child.emit('exit', 7, null);

  assert.equal(await result, 7);
  assert.deepEqual(child.kills, []);
});

test('child runner stops a timed out process and returns 124', async () => {
  const child = fakeChild();
  let timeoutNotices = 0;
  const result = runChildWithTimeout('node', ['--version'], {
    env: {},
    timeoutMs: 5,
    killGraceMs: 50,
    spawnChild: () => child,
    onTimeout: () => { timeoutNotices += 1; },
  });

  assert.equal(await result, 124);
  assert.deepEqual(child.kills, ['SIGTERM']);
  assert.equal(timeoutNotices, 1);
});

test('child runner escalates a process that ignores SIGTERM', async () => {
  const child = fakeChild({ exitOnTerm: false });
  const result = runChildWithTimeout('node', ['--version'], {
    env: {},
    timeoutMs: 5,
    killGraceMs: 5,
    spawnChild: () => child,
    onTimeout: () => {},
  });

  assert.equal(await result, 124);
  assert.deepEqual(child.kills, ['SIGTERM', 'SIGKILL']);
});

test('child runner rejects invalid timeout and command inputs', () => {
  const spawnChild = () => fakeChild();
  assert.throws(() => runChildWithTimeout('node', [], { timeoutMs: 0, spawnChild }), /positive safe integer/);
  assert.throws(() => runChildWithTimeout('', [], { spawnChild }), /command and string arguments/);
  assert.throws(() => runChildWithTimeout('node', [1], { spawnChild }), /command and string arguments/);
});
