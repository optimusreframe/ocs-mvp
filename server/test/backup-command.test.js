import assert from 'node:assert/strict';
import test from 'node:test';
import { runBackupCommand } from '../db/backup-command.js';

const node = process.execPath;

test('backup command captures bounded stdout and forwards buffered stdin', async () => {
  const input = Buffer.from('synthetic input payload');
  const result = await runBackupCommand(node, ['-e', 'let data="";process.stdin.setEncoding("utf8");process.stdin.on("data", chunk => data += chunk);process.stdin.on("end", () => process.stdout.write(data));'], {
    input,
    maxStdoutBytes: 1024,
    timeoutMs: 5_000,
  });
  assert.deepEqual(result.stdout, input);
  assert.equal(result.stderr, '');
});

test('backup command stops when stdout exceeds its configured limit', async () => {
  await assert.rejects(
    runBackupCommand(node, ['-e', 'process.stdout.write(Buffer.alloc(4096))'], { maxStdoutBytes: 128, timeoutMs: 5_000 }),
    (error) => error.code === 'EFBIG',
  );
});

test('backup command bounds diagnostics and times out a hung local process', async () => {
  const privateDiagnostic = 'password=synthetic-secret database=private.example';
  await assert.rejects(
    runBackupCommand(node, ['-e', `process.stderr.write(${JSON.stringify(privateDiagnostic)});process.exit(1)`], { maxStderrBytes: 64, timeoutMs: 5_000 }),
    (error) => error.code === 'ELOCALCOMMAND'
      && error.message.length < 200
      && !error.message.includes(privateDiagnostic)
      && !error.message.includes('synthetic-secret'),
  );
  await assert.rejects(
    runBackupCommand(node, ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 50 }),
    (error) => error.code === 'ETIMEDOUT',
  );
});

test('backup command rejects invalid limits before launching a process', async () => {
  await assert.rejects(runBackupCommand(node, ['-e', 'process.exit(0)'], { timeoutMs: 0 }), /positive safe integer/);
  await assert.rejects(runBackupCommand(node, ['-e', 'process.exit(0)'], { input: 'not a buffer' }), /must be a Buffer/);
});

test('backup command redacts process startup errors and command paths', async () => {
  const privateCommand = 'ocs-synthetic-private-command-path';
  await assert.rejects(runBackupCommand(privateCommand, [], { timeoutMs: 5_000 }), (error) => {
    assert.equal(error.code, 'ELOCALCOMMAND');
    assert.match(error.message, /could not be started/);
    assert.doesNotMatch(error.message, /ocs-synthetic-private-command-path|ENOENT/);
    return true;
  });
});
