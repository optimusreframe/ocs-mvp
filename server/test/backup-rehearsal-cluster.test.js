import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDisposablePostgresPgCommand, parseLoopbackPort, startDisposablePostgresCluster } from '../db/backup-rehearsal-cluster.js';

const endpoint = 'unix:///Users/example/.docker/run/docker.sock';
const suffix = '0123456789abcdef0123456789abcdef';
const password = 'a'.repeat(48);

function runResult(args, port = '127.0.0.1:55483') {
  if (args.includes('inspect')) return { stdout: Buffer.from(`${suffix}\n`) };
  if (args.includes('port')) return { stdout: Buffer.from(port) };
  return { stdout: Buffer.from('ok') };
}

test('disposable PostgreSQL uses a cached image, no-NAT private network, loopback mapping, and no volume', async () => {
  const calls = [];
  const cluster = await startDisposablePostgresCluster({
    endpoint, suffix, adminPassword: password,
    run: async (args) => {
      calls.push(args);
      return runResult(args);
    },
  });
  assert.equal(cluster.port, 55483);
  assert.equal(cluster.containerName, `ocs-backup-db-${suffix}`);
  assert.equal(cluster.networkName, `ocs-backup-net-${suffix}`);
  const network = calls.find((args) => args.includes('network'));
  assert.equal(network.at(-1), cluster.networkName);
  assert.ok(network.includes('com.docker.network.bridge.enable_ip_masquerade=false'));
  assert.ok(network.includes('com.docker.network.bridge.enable_icc=false'));
  assert.ok(network.includes(`com.ocs.backup-rehearsal-id=${suffix}`));
  assert.ok(!network.includes('--internal'));
  const run = calls.find((args) => args.includes('run'));
  assert.ok(run.includes('--pull=never'));
  assert.ok(run.includes('--network'));
  assert.ok(run.includes(`com.ocs.backup-rehearsal-id=${suffix}`));
  assert.ok(run.includes('--publish'));
  assert.ok(run.includes('127.0.0.1::5432'));
  assert.ok(!run.includes('--volume') && !run.includes('-v'));
  assert.equal(run[run.indexOf('--tmpfs') + 1], '/var/lib/postgresql/data:rw,noexec,nosuid,size=256m');
  assert.ok(!run.includes('ocs_local') && !run.includes('ocs_qa'));
  assert.ok(run.includes('POSTGRES_DB=ocs_rehearsal'));
  assert.ok(!run.some((arg) => arg.startsWith('--network=host')));
});

test('cleanup removes only generated container and private network, once', async () => {
  const calls = [];
  const cluster = await startDisposablePostgresCluster({
    endpoint, suffix, adminPassword: password,
    run: async (args) => { calls.push(args); return runResult(args); },
  });
  await cluster.cleanup();
  await cluster.cleanup();
  assert.deepEqual(calls.filter((args) => args.includes('rm')).map((args) => args.slice(2)), [
    ['rm', '--force', '--volumes', cluster.containerName],
    ['network', 'rm', cluster.networkName],
  ]);
  assert.ok(calls.at(-1).includes(cluster.networkName));
  assert.ok(calls.at(-1).includes('network'));
});

test('provisioning failures clean only generated resources at every partial stage', async () => {
  for (const failingStage of ['network', 'run', 'port']) {
    const calls = [];
    await assert.rejects(startDisposablePostgresCluster({
      endpoint, suffix, adminPassword: password,
      run: async (args) => {
        calls.push(args);
        const command = args[2];
        if (command === failingStage && failingStage !== 'network') throw new Error('synthetic command failure');
        if (command === 'network' && args.includes('create') && failingStage === 'network') throw new Error('synthetic command failure');
        return runResult(args, command === 'port' ? 'not-a-loopback-port' : '127.0.0.1:55483');
      },
    }));
    const cleanupCalls = calls.filter((args) => args.includes('rm'));
    if (failingStage === 'network') {
      assert.ok(cleanupCalls.some((args) => args.includes(`ocs-backup-net-${suffix}`)));
      assert.ok(!cleanupCalls.some((args) => args.includes(`ocs-backup-db-${suffix}`)));
    } else {
      assert.ok(cleanupCalls.some((args) => args.includes(`ocs-backup-db-${suffix}`)));
      assert.ok(cleanupCalls.some((args) => args.includes(`ocs-backup-net-${suffix}`)));
    }
    assert.ok(calls.every((args) => !args.includes('--volume') && !args.includes('-v')));
    assert.ok(calls.every((args) => !args.includes('ocs_local') && !args.includes('ocs_qa')));
  }
});

test('cleanup retries a failed generated-resource removal without changing its target', async () => {
  const calls = [];
  let failContainerRemoval = true;
  const cluster = await startDisposablePostgresCluster({
    endpoint, suffix, adminPassword: password,
    run: async (args) => {
      calls.push(args);
      if (args.includes('inspect')) return runResult(args);
      if (args.includes('port')) return runResult(args);
      if (args.includes('rm') && args.includes(clusterName(suffix)) && failContainerRemoval) {
        failContainerRemoval = false;
        throw new Error('synthetic transient cleanup failure');
      }
      return { stdout: Buffer.from('ok') };
    },
  });
  await assert.rejects(cluster.cleanup(), AggregateError);
  await cluster.cleanup();
  await cluster.cleanup();
  const removals = calls.filter((args) => args.includes('rm'));
  assert.equal(removals.filter((args) => args.includes(cluster.containerName)).length, 2);
  assert.equal(removals.filter((args) => args.includes(cluster.networkName)).length, 2);
});

test('cleanup never removes a container or network whose ownership label does not match', async () => {
  for (const collision of ['network', 'container']) {
    const calls = [];
    await assert.rejects(startDisposablePostgresCluster({
      endpoint, suffix, adminPassword: password,
      run: async (args) => {
        calls.push(args);
        const command = args[2];
        if (collision === 'network' && command === 'network' && args.includes('create')) throw new Error('name already exists');
        if (collision === 'container' && command === 'run') throw new Error('name already exists');
        if (args.includes('inspect')) return { stdout: Buffer.from(args[2] === 'container' ? 'foreign-container-owner' : collision === 'network' ? 'foreign-network-owner' : `${suffix}\n`) };
        return runResult(args);
      },
    }));
    if (collision === 'network') {
      assert.ok(!calls.some((args) => args.includes('network') && args.includes('rm')));
      assert.ok(!calls.some((args) => args.includes('rm') && args.includes(`ocs-backup-db-${suffix}`)));
    } else {
      assert.ok(!calls.some((args) => args.includes('rm') && args.includes(`ocs-backup-db-${suffix}`)));
      assert.ok(calls.some((args) => args.includes('network') && args.includes('rm') && args.includes(`ocs-backup-net-${suffix}`)));
    }
  }
});

function clusterName(value) { return `ocs-backup-db-${value}`; }

test('disposable PostgreSQL refuses remote Docker, malformed output, and invalid backup tools', async () => {
  await assert.rejects(startDisposablePostgresCluster({ endpoint: 'tcp://203.0.113.4:2376', suffix, adminPassword: password, run: async () => ({ stdout: Buffer.from('') }) }), /local Unix-socket/);
  await assert.rejects(startDisposablePostgresCluster({ endpoint, suffix, adminPassword: password, run: async (args) => args.includes('port') ? { stdout: Buffer.from('0.0.0.0:55483') } : { stdout: Buffer.from('ok') } }), /loopback port/);
  assert.throws(() => buildDisposablePostgresPgCommand({ endpoint, containerName: `ocs-backup-db-${suffix}`, adminPassword: password, command: 'psql', args: [] }), /Only PostgreSQL backup utilities/);
});

test('database dump and restore commands are constrained to the disposable container', () => {
  for (const command of ['pg_dump', 'pg_restore']) {
    const args = buildDisposablePostgresPgCommand({ endpoint, containerName: `ocs-backup-db-${suffix}`, adminPassword: password, command, args: ['--format=custom'] });
    assert.deepEqual(args.slice(-3), ['--host=127.0.0.1', '--username=ocs_admin', '--format=custom']);
    assert.ok(args.includes(`ocs-backup-db-${suffix}`));
    assert.ok(args.includes(`PGPASSWORD=${password}`));
  }
});

test('loopback port parser accepts one IPv4 loopback mapping only', () => {
  assert.equal(parseLoopbackPort('127.0.0.1:55432\n'), 55432);
  assert.throws(() => parseLoopbackPort('0.0.0.0:55432'), /loopback port/);
  assert.throws(() => parseLoopbackPort('127.0.0.1:0'), /loopback port/);
});
