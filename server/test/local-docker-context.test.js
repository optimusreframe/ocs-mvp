import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLocalDockerContext } from '../db/local-docker-context.js';

function dockerStub({ context = 'desktop-linux', endpoint = 'unix:///Users/demo/.docker/run/docker.sock', statuses = [0, 0] } = {}) {
  const calls = [];
  const spawnSyncFn = (command, args, options) => {
    calls.push({ command, args, options });
    const index = calls.length - 1;
    return { status: statuses[index] ?? 0, stdout: index === 0 ? `${context}\n` : `${endpoint}\n`, stderr: '' };
  };
  return { calls, spawnSyncFn };
}

test('local Docker context is resolved and its name can be pinned for Compose commands', () => {
  const stub = dockerStub();
  assert.deepEqual(resolveLocalDockerContext({ env: {}, platform: 'darwin', spawnSyncFn: stub.spawnSyncFn }), {
    name: 'desktop-linux', endpoint: 'unix:///Users/demo/.docker/run/docker.sock',
  });
  assert.deepEqual(stub.calls.map(({ command, args }) => [command, args]), [
    ['docker', ['context', 'show']],
    ['docker', ['context', 'inspect', 'desktop-linux', '--format', '{{ .Endpoints.docker.Host }}']],
  ]);
});

test('remote Docker hosts, remote contexts, and Docker TLS overrides fail closed', () => {
  const remote = dockerStub({ endpoint: 'tcp://203.0.113.20:2376' });
  assert.throws(() => resolveLocalDockerContext({ env: {}, platform: 'darwin', spawnSyncFn: remote.spawnSyncFn }), /non-local Docker context/);
  const override = dockerStub();
  assert.throws(() => resolveLocalDockerContext({ env: { DOCKER_HOST: 'tcp://203.0.113.20:2376' }, platform: 'darwin', spawnSyncFn: override.spawnSyncFn }), /host or TLS overrides/);
  assert.equal(override.calls.length, 0);
});

test('Docker context command failures and malformed context names fail closed', () => {
  const commandFailure = dockerStub({ statuses: [1, 0] });
  assert.throws(() => resolveLocalDockerContext({ env: {}, platform: 'darwin', spawnSyncFn: commandFailure.spawnSyncFn }), /verified local Docker context/);
  const malformed = dockerStub({ context: 'remote context' });
  assert.throws(() => resolveLocalDockerContext({ env: {}, platform: 'darwin', spawnSyncFn: malformed.spawnSyncFn }), /verified local Docker context/);
  assert.equal(malformed.calls.length, 1);
});

test('Windows accepts only the local Docker engine named pipe', () => {
  const local = dockerStub({ endpoint: 'npipe:////./pipe/docker_engine' });
  assert.deepEqual(resolveLocalDockerContext({ env: {}, platform: 'win32', spawnSyncFn: local.spawnSyncFn }), {
    name: 'desktop-linux', endpoint: 'npipe:////./pipe/docker_engine',
  });
  const remote = dockerStub({ endpoint: 'npipe:////remote-host/pipe/docker_engine' });
  assert.throws(() => resolveLocalDockerContext({ env: {}, platform: 'win32', spawnSyncFn: remote.spawnSyncFn }), /non-local Docker context/);
});
