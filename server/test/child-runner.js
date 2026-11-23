import { spawn } from 'node:child_process';

export const DEFAULT_API_TEST_TIMEOUT_MS = 30 * 60 * 1000;

export function runChildWithTimeout(command, args, {
  cwd,
  env,
  timeoutMs = DEFAULT_API_TEST_TIMEOUT_MS,
  killGraceMs = 5_000,
  spawnChild = spawn,
  onTimeout = () => process.stderr.write('API test process exceeded its time limit; stopping it so isolated database cleanup can run.\n'),
} = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new TypeError('Child timeout must be a positive safe integer.');
  if (!Number.isSafeInteger(killGraceMs) || killGraceMs < 1) throw new TypeError('Child termination grace must be a positive safe integer.');
  if (typeof command !== 'string' || !command || !Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) {
    throw new TypeError('A child command and string arguments are required.');
  }

  const child = spawnChild(command, args, { cwd, env, stdio: 'inherit' });
  return new Promise((resolve, reject) => {
    let timedOut = false;
    let timeout;
    let forceKill;
    const clearTimers = () => {
      clearTimeout(timeout);
      clearTimeout(forceKill);
    };

    child.once('error', (error) => {
      clearTimers();
      reject(error);
    });
    child.once('exit', (code, signal) => {
      clearTimers();
      resolve(timedOut ? 124 : (signal ? 1 : code ?? 1));
    });

    timeout = setTimeout(() => {
      timedOut = true;
      onTimeout();
      child.kill('SIGTERM');
      forceKill = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, killGraceMs);
    }, timeoutMs);
  });
}
