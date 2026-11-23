const IMAGE = 'postgres:17-alpine';
const SAFE_SUFFIX = /^[a-f0-9]{12,32}$/;
const SAFE_CONTAINER = /^ocs-backup-db-[a-f0-9]{12,32}$/;
const SAFE_NETWORK = /^ocs-backup-net-[a-f0-9]{12,32}$/;
const OWNERSHIP_LABEL = 'com.ocs.backup-rehearsal-id';

function assertLocalSocket(endpoint) {
  if (typeof endpoint !== 'string' || !/^unix:\/\/\//.test(endpoint)) {
    throw new Error('Backup rehearsal requires a local Unix-socket Docker context.');
  }
}

function assertPassword(password) {
  if (typeof password !== 'string' || !/^[a-f0-9]{48,64}$/.test(password)) {
    throw new Error('Backup rehearsal requires a fresh random local password.');
  }
}

function parseLoopbackPort(output) {
  const match = /^127\.0\.0\.1:(\d+)\s*$/.exec(String(output ?? '').trim());
  const port = match ? Number(match[1]) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Disposable PostgreSQL did not publish a loopback port.');
  }
  return port;
}

/** Start a fresh, no-NAT, volume-free PostgreSQL instance using only a cached image. */
export async function startDisposablePostgresCluster({ endpoint, suffix, adminPassword, run }) {
  assertLocalSocket(endpoint);
  assertPassword(adminPassword);
  if (typeof suffix !== 'string' || !SAFE_SUFFIX.test(suffix) || typeof run !== 'function') {
    throw new TypeError('A random suffix and command runner are required.');
  }
  const containerName = `ocs-backup-db-${suffix}`;
  const networkName = `ocs-backup-net-${suffix}`;
  if (!SAFE_CONTAINER.test(containerName) || !SAFE_NETWORK.test(networkName)) throw new Error('Unsafe disposable PostgreSQL resource name.');
  const invoke = (args, options = {}) => run(['--host', endpoint, ...args], options);
  let networkMayExist = false;
  let containerMayExist = false;
  let cleaned = false;
  const cleanup = async () => {
    if (cleaned) return;
    const errors = [];
    if (containerMayExist) {
      try {
        const ownership = await invoke(['container', 'inspect', '--format', `{{ index .Config.Labels "${OWNERSHIP_LABEL}" }}`, containerName], { timeoutMs: 10_000, maxStdoutBytes: 1024 * 1024 });
        if (ownership.stdout.toString('utf8').trim() !== suffix) throw new Error('Disposable container is not owned by this rehearsal.');
        await invoke(['rm', '--force', '--volumes', containerName], { timeoutMs: 30_000, maxStdoutBytes: 1024 * 1024 });
      }
      catch (error) { errors.push(error); }
    }
    if (networkMayExist) {
      try {
        const ownership = await invoke(['network', 'inspect', '--format', `{{ index .Labels "${OWNERSHIP_LABEL}" }}`, networkName], { timeoutMs: 10_000, maxStdoutBytes: 1024 * 1024 });
        if (ownership.stdout.toString('utf8').trim() !== suffix) throw new Error('Disposable network is not owned by this rehearsal.');
        await invoke(['network', 'rm', networkName], { timeoutMs: 30_000, maxStdoutBytes: 1024 * 1024 });
      }
      catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'Disposable PostgreSQL cleanup failed.');
    cleaned = true;
  };

  try {
    await invoke(['image', 'inspect', IMAGE], { timeoutMs: 10_000, maxStdoutBytes: 1024 * 1024 });
    networkMayExist = true;
    await invoke([
      'network', 'create', '--driver', 'bridge',
      '--opt', 'com.docker.network.bridge.enable_ip_masquerade=false',
      '--opt', 'com.docker.network.bridge.enable_icc=false',
      '--label', `${OWNERSHIP_LABEL}=${suffix}`, networkName,
    ], { timeoutMs: 30_000, maxStdoutBytes: 1024 * 1024 });
    containerMayExist = true;
    await invoke([
      'run', '--detach', '--pull=never', '--name', containerName,
      '--label', `${OWNERSHIP_LABEL}=${suffix}`,
      '--network', networkName, '--publish', '127.0.0.1::5432',
      '--tmpfs', '/var/lib/postgresql/data:rw,noexec,nosuid,size=256m',
      '--env', 'POSTGRES_USER=ocs_admin', '--env', `POSTGRES_PASSWORD=${adminPassword}`,
      '--env', 'POSTGRES_DB=ocs_rehearsal', IMAGE,
    ], { timeoutMs: 60_000, maxStdoutBytes: 1024 * 1024 });
    const portResult = await invoke(['port', containerName, '5432/tcp'], { timeoutMs: 10_000, maxStdoutBytes: 1024 * 1024 });
    return Object.freeze({
      containerName,
      networkName,
      port: parseLoopbackPort(portResult.stdout.toString('utf8')),
      cleanup,
    });
  } catch (error) {
    await cleanup().catch(() => {});
    throw error;
  }
}

export function buildDisposablePostgresPgCommand({ endpoint, containerName, adminPassword, command, args }) {
  assertLocalSocket(endpoint);
  assertPassword(adminPassword);
  if (typeof containerName !== 'string' || !SAFE_CONTAINER.test(containerName)) throw new Error('Unsafe disposable PostgreSQL container name.');
  if (!['pg_dump', 'pg_restore'].includes(command) || !Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) {
    throw new TypeError('Only PostgreSQL backup utilities may run in the disposable container.');
  }
  return ['--host', endpoint, 'exec', '--interactive', '--env', `PGPASSWORD=${adminPassword}`, containerName, command, '--host=127.0.0.1', '--username=ocs_admin', ...args];
}

export { parseLoopbackPort };
