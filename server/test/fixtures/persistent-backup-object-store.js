import { randomUUID, createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';

const CATALOG_KEY = 'ocs/backups/catalog/index.json';
const ARTIFACT_ID = /^[a-f0-9-]{36}$/;
const JOB_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_BYTES = 256 * 1024 * 1024 + 64;
const LOCK_RETRIES = 500;

function invalid() {
  throw new Error('Persistent backup emulator contract is invalid or unavailable.');
}

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function exactKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...expected].sort().join(',');
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function withLock(lockPath, action) {
  let handle;
  for (let attempt = 0; attempt < LOCK_RETRIES; attempt += 1) {
    try { handle = await open(lockPath, 'wx', 0o600); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      await recoverDeadOwnerLock(lockPath);
      await wait(10);
    }
  }
  if (!handle) throw new Error('Persistent backup emulator lock timed out.');
  try { await handle.writeFile(`${process.pid}:${randomUUID()}`); await handle.sync(); return await action(); }
  finally { await handle.close(); await rm(lockPath, { force: true }); }
}

async function recoverDeadOwnerLock(lockPath) {
  let recovery;
  try { recovery = await open(`${lockPath}.recovery`, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') return;
    throw error;
  }
  try {
    let lock;
    try { lock = await open(lockPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    let owner;
    try {
      const stat = await lock.stat();
      if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || stat.size < 1 || stat.size > 128) return;
      owner = (await lock.readFile()).toString('utf8');
    } finally { await lock.close(); }
    const match = /^([1-9][0-9]{0,9}):([a-f0-9-]{36})$/.exec(owner ?? '');
    if (!match) return;
    try { process.kill(Number(match[1]), 0); }
    catch (error) {
      if (error.code === 'ESRCH') await rm(lockPath, { force: true });
      else if (error.code !== 'EPERM') throw error;
    }
  } finally {
    await recovery.close();
    await rm(`${lockPath}.recovery`, { force: true });
  }
}

export async function createPersistentBackupObjectStore(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) invalid();
  await mkdir(root, { recursive: true, mode: 0o700 });
  const rootInfo = await lstat(root);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory() || (rootInfo.mode & 0o777) !== 0o700) invalid();
  await mkdir(path.join(root, 'catalog'), { recursive: true, mode: 0o700 });
  await mkdir(path.join(root, 'artifacts'), { recursive: true, mode: 0o700 });
  await mkdir(path.join(root, 'leases'), { recursive: true, mode: 0o700 });
  for (const child of ['catalog', 'artifacts', 'leases']) {
    const childInfo = await lstat(path.join(root, child));
    if (childInfo.isSymbolicLink() || !childInfo.isDirectory() || (childInfo.mode & 0o777) !== 0o700) invalid();
  }

  function fileFor({ key, artifactId, jobId }) {
    if (key !== undefined) {
      if (key !== CATALOG_KEY) invalid();
      return path.join(root, 'catalog', 'index.object');
    }
    if (jobId !== undefined) {
      if (!JOB_ID.test(jobId)) invalid();
      return path.join(root, 'leases', `${Buffer.from(jobId).toString('hex')}.object`);
    }
    if (!ARTIFACT_ID.test(artifactId ?? '')) invalid();
    return path.join(root, 'artifacts', `${artifactId}.object`);
  }

  async function readRecord(file, kind) {
    let fd;
    try { fd = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    try {
      const info = await fd.stat();
      if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.size < 1 || info.size > MAX_BYTES * 2) invalid();
      const raw = await fd.readFile();
      const parsed = JSON.parse(raw.toString('utf8'));
      const keys = kind === 'catalog' || kind === 'lease' ? ['body', 'sha256', 'version'] : ['body', 'metadata', 'sha256', 'version'];
      if (!exactKeys(parsed, keys) || typeof parsed.body !== 'string' || typeof parsed.version !== 'string'
        || !/^[A-Za-z0-9._:-]{1,128}$/.test(parsed.version) || !SHA256.test(parsed.sha256 ?? '')) invalid();
      const bytes = Buffer.from(parsed.body, 'base64');
      if (bytes.length < 1 || bytes.length > MAX_BYTES || bytes.toString('base64') !== parsed.body || hash(bytes) !== parsed.sha256) invalid();
      return { body: bytes, sha256: parsed.sha256, version: parsed.version, ...(kind === 'artifact' ? { metadata: parsed.metadata } : {}) };
    } finally { await fd.close(); }
  }

  async function writeRecord(file, { body, sha256, metadata }, kind) {
    if (!Buffer.isBuffer(body) || body.length < 1 || body.length > MAX_BYTES || hash(body) !== sha256) invalid();
    const record = { body: body.toString('base64'), ...(kind === 'artifact' ? { metadata } : {}), sha256, version: randomUUID() };
    const bytes = Buffer.from(JSON.stringify(record));
    const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
    let fd;
    try {
      fd = await open(temporary, 'wx', 0o600);
      await fd.writeFile(bytes);
      await fd.sync();
      await fd.close();
      fd = null;
      await rename(temporary, file);
      const directory = await open(path.dirname(file), constants.O_RDONLY);
      try { await directory.sync(); } finally { await directory.close(); }
      return record.version;
    } finally {
      if (fd) await fd.close().catch(() => {});
      await rm(temporary, { force: true }).catch(() => {});
      bytes.fill(0);
    }
  }

  async function writeIfVersion(file, expectedVersion, input, kind) {
    return withLock(`${file}.lock`, async () => {
      const current = await readRecord(file, kind);
      if ((current?.version ?? null) !== expectedVersion) return false;
      await writeRecord(file, input, kind);
      return true;
    });
  }

  return Object.freeze({
    catalogStore: Object.freeze({
      async read({ key }) { return readRecord(fileFor({ key }), 'catalog'); },
      async writeIfVersion({ key, expectedVersion, body, sha256 }) {
        return writeIfVersion(fileFor({ key }), expectedVersion, { body, sha256 }, 'catalog');
      },
    }),
    leaseStore: Object.freeze({
      async read({ jobId }) { return readRecord(fileFor({ jobId }), 'lease'); },
      async writeIfVersion({ jobId, expectedVersion, body, sha256 }) {
        return writeIfVersion(fileFor({ jobId }), expectedVersion, { body, sha256 }, 'lease');
      },
      async runIfCurrent({ jobId, generation, leaseId, ownerId }, action) {
        if (!JOB_ID.test(jobId ?? '') || !Number.isSafeInteger(generation) || generation < 1
          || typeof leaseId !== 'string' || typeof ownerId !== 'string' || typeof action !== 'function') invalid();
        const file = fileFor({ jobId });
        return withLock(`${file}.lock`, async () => {
          const current = await readRecord(file, 'lease');
          let record;
          try { record = current ? JSON.parse(current.body.toString('utf8')) : null; } catch { invalid(); }
          if (!record || record.jobId !== jobId || record.generation !== generation
            || record.leaseId !== leaseId || record.ownerId !== ownerId) invalid();
          return action();
        });
      },
    }),
    artifactOperations: Object.freeze({
      async read({ artifactId }) {
        const record = await readRecord(fileFor({ artifactId }), 'artifact');
        if (!record) return null;
        return { body: record.body, metadata: record.metadata, version: record.version };
      },
      async putIfAbsent({ artifactId, body, metadata }) {
        if (metadata?.artifactId !== artifactId) invalid();
        return writeIfVersion(fileFor({ artifactId }), null, { body, sha256: metadata.sha256, metadata }, 'artifact');
      },
      async removeIfUnchanged({ artifactId, objectVersion, sha256 }) {
        const file = fileFor({ artifactId });
        return withLock(`${file}.lock`, async () => {
          const current = await readRecord(file, 'artifact');
          if (!current) return { deleted: false, objectVersion, sha256 };
          if (current.version !== objectVersion || current.sha256 !== sha256) {
            return { deleted: false, objectVersion: current.version, sha256: current.sha256 };
          }
          await rm(file);
          const directory = await open(path.dirname(file), constants.O_RDONLY);
          try { await directory.sync(); } finally { await directory.close(); }
          return { deleted: true, objectVersion, sha256 };
        });
      },
      async inspectVersion({ artifactId, objectVersion }) {
        const current = await readRecord(fileFor({ artifactId }), 'artifact');
        if (!current || current.version !== objectVersion) return { status: 'absent' };
        return { status: 'present', objectVersion: current.version, sha256: current.sha256 };
      },
    }),
  });
}
