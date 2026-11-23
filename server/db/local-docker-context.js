import { spawnSync } from 'node:child_process';

const contextNamePattern = /^[A-Za-z0-9_.-]{1,128}$/;
const unixSocketPattern = /^unix:\/\/\/[^?#\u0000-\u001f]+$/;
const localWindowsPipePattern = /^npipe:\/{4}\.\/pipe\/docker_engine$/i;

function runDocker(args, env, spawnSyncFn) {
  try {
    return spawnSyncFn('docker', args, { encoding: 'utf8', env, timeout: 3000, windowsHide: true });
  } catch {
    throw new Error('Backup rehearsal requires a verified local Docker context.');
  }
}

/** Resolve and pin a local Docker daemon without contacting or starting it. */
export function resolveLocalDockerContext({ env = process.env, platform = process.platform, spawnSyncFn = spawnSync } = {}) {
  if (!env || typeof env !== 'object' || typeof spawnSyncFn !== 'function') throw new Error('Backup rehearsal requires a verified local Docker context.');
  if (['DOCKER_HOST', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH'].some((name) => typeof env[name] === 'string' && env[name].trim())) {
    throw new Error('Backup rehearsal refuses Docker host or TLS overrides.');
  }

  const current = runDocker(['context', 'show'], env, spawnSyncFn);
  const contextName = typeof current?.stdout === 'string' ? current.stdout.trim() : '';
  if (current?.status !== 0 || !contextNamePattern.test(contextName)) throw new Error('Backup rehearsal requires a verified local Docker context.');

  const inspected = runDocker(['context', 'inspect', contextName, '--format', '{{ .Endpoints.docker.Host }}'], env, spawnSyncFn);
  const endpoint = typeof inspected?.stdout === 'string' ? inspected.stdout.trim() : '';
  const localEndpoint = platform === 'win32'
    ? localWindowsPipePattern.test(endpoint)
    : unixSocketPattern.test(endpoint);
  if (inspected?.status !== 0 || !localEndpoint) throw new Error('Backup rehearsal refuses a non-local Docker context.');
  return Object.freeze({ name: contextName, endpoint });
}
