import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertLoopbackDatabaseUrl, localQaAdminDatabaseUrl, localQaAppDatabaseUrl } from './local-config.js';
import { qaRetentionWorkerSpecs } from './qa-retention-workers.js';
import { safeOperationalErrorCode } from '../safe-operational-error.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const env = {
  ...process.env,
  ADMIN_DATABASE_URL: assertLoopbackDatabaseUrl(localQaAdminDatabaseUrl()).href,
  DATABASE_URL: assertLoopbackDatabaseUrl(localQaAppDatabaseUrl()).href,
  OCS_RUNTIME: 'local-development',
  PORT: process.env.OCS_QA_PORT ?? '4180',
};
const children = [
  spawn(process.execPath, [fileURLToPath(new URL('../index.js', import.meta.url))], { cwd: root, env, stdio: 'inherit' }),
];
for (const worker of qaRetentionWorkerSpecs({ env })) {
  children.push(spawn(process.execPath, [worker.script], { cwd: root, env: worker.env, stdio: 'inherit' }));
}

let stopping = false;
function stopChildren(signal) {
  stopping = true;
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill(signal);
}
for (const child of children) {
  child.once('error', (error) => {
    process.stderr.write(`Could not start an isolated local QA process [code=${safeOperationalErrorCode(error)}].\n`);
    process.exitCode = 1;
    stopChildren('SIGTERM');
  });
  child.once('exit', (code, signal) => {
    if (stopping) return;
    process.exitCode = signal ? 1 : code ?? 1;
    stopChildren('SIGTERM');
  });
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    stopChildren(signal);
  });
}
