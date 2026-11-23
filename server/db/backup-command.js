import { spawn } from 'node:child_process';

const DEFAULT_STDOUT_LIMIT = 256 * 1024 * 1024;
const DEFAULT_STDERR_LIMIT = 8 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;
const TERMINATION_GRACE_MS = 1_000;

/** Run a bounded local backup utility without buffering unbounded diagnostics or waiting forever. */
export function runBackupCommand(command, args, {
  cwd,
  env = process.env,
  input = null,
  maxStdoutBytes = DEFAULT_STDOUT_LIMIT,
  maxStderrBytes = DEFAULT_STDERR_LIMIT,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (typeof command !== 'string' || !Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) {
    return Promise.reject(new TypeError('Backup command and arguments must be strings.'));
  }
  for (const [name, value] of Object.entries({ maxStdoutBytes, maxStderrBytes, timeoutMs })) {
    if (!Number.isSafeInteger(value) || value < 1) return Promise.reject(new TypeError(`${name} must be a positive safe integer.`));
  }
  if (input !== null && !Buffer.isBuffer(input)) return Promise.reject(new TypeError('Backup command input must be a Buffer.'));

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, { cwd, env, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    } catch (error) {
      reject(error);
      return;
    }

    const stdout = [];
    let stdoutBytes = 0;
    const stderr = [];
    let stderrBytes = 0;
    let stdoutExceeded = false;
    let timedOut = false;
    let spawnError = null;
    let inputError = null;
    let killTimer;
    let terminationStarted = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      terminate();
    }, timeoutMs);
    timeout.unref?.();

    function terminate() {
      if (terminationStarted || child.exitCode !== null || child.signalCode !== null) return;
      terminationStarted = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), TERMINATION_GRACE_MS);
      killTimer.unref?.();
    }

    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxStdoutBytes) {
        stdoutExceeded = true;
        terminate();
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on('data', (chunk) => {
      if (stderrBytes >= maxStderrBytes) return;
      const remaining = maxStderrBytes - stderrBytes;
      const boundedChunk = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stderr.push(boundedChunk);
      stderrBytes += boundedChunk.length;
    });
    child.once('error', (error) => { spawnError = error; });
    child.once('close', (code, signal) => {
      clearTimeout(timeout);
      clearTimeout(killTimer);
      const diagnostic = Buffer.concat(stderr).toString('utf8');
      if (spawnError) reject(Object.assign(new Error('Backup command could not be started.'), { code: 'ELOCALCOMMAND' }));
      else if (timedOut) reject(Object.assign(new Error('Backup command timed out.'), { code: 'ETIMEDOUT' }));
      else if (stdoutExceeded) reject(Object.assign(new Error('Backup command output exceeded its configured limit.'), { code: 'EFBIG' }));
      else if (inputError) reject(Object.assign(new Error('Backup command input could not be delivered.'), { code: 'ELOCALCOMMAND' }));
      else if (code === 0) resolve({ stdout: Buffer.concat(stdout), stderr: diagnostic });
      else reject(Object.assign(new Error(`Backup command failed (${signal || code}).`), { code: 'ELOCALCOMMAND' }));
    });

    if (input) {
      child.stdin.on('error', (error) => {
        inputError = error;
      });
      child.stdin.end(input);
    }
  });
}
