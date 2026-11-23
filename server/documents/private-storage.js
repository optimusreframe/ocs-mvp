import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const sha256Pattern = /^[a-f0-9]{64}$/;

export function assertPrivateStorageKey(storageKey) {
  if (typeof storageKey !== 'string' || !storageKey || storageKey.length > 1024
    || path.isAbsolute(storageKey) || storageKey.includes('\\') || /[\u0000-\u001f\u007f]/.test(storageKey)) {
    throw new Error('Invalid private storage key.');
  }
  const parts = storageKey.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) throw new Error('Invalid private storage key.');
  return parts;
}

function storageParts(root, storageKey) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('Private storage root must be absolute.');
  const parts = assertPrivateStorageKey(storageKey);
  const absoluteRoot = path.resolve(root);
  const filePath = path.resolve(absoluteRoot, ...parts);
  const relative = path.relative(absoluteRoot, filePath);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('Invalid private storage key.');
  }
  return { absoluteRoot, filePath, parts };
}

function assertPrivateDirectory(info, label) {
  if (info.isSymbolicLink() || !info.isDirectory() || (info.mode & 0o077) !== 0) {
    throw new Error(`${label} must be a private directory without symlinks.`);
  }
}

async function ensurePrivateParent(root, storageKey) {
  const { absoluteRoot, filePath, parts } = storageParts(root, storageKey);
  const lexicalRootRelative = path.relative(process.cwd(), absoluteRoot);
  if (lexicalRootRelative === '' || (!lexicalRootRelative.startsWith(`..${path.sep}`) && lexicalRootRelative !== '..' && !path.isAbsolute(lexicalRootRelative))) {
    throw new Error('Private document storage must be outside the application workspace.');
  }
  await mkdir(absoluteRoot, { recursive: true, mode: 0o700 });
  const rootInfo = await lstat(absoluteRoot);
  assertPrivateDirectory(rootInfo, 'Private storage root');
  const rootReal = await realpath(absoluteRoot);
  const resolvedRootRelative = path.relative(process.cwd(), rootReal);
  if (resolvedRootRelative === '' || (!resolvedRootRelative.startsWith(`..${path.sep}`) && resolvedRootRelative !== '..' && !path.isAbsolute(resolvedRootRelative))) {
    throw new Error('Private document storage must be outside the application workspace.');
  }
  let current = absoluteRoot;
  let canonical = rootReal;

  for (const segment of parts.slice(0, -1)) {
    current = path.join(current, segment);
    canonical = path.join(canonical, segment);
    try {
      await mkdir(current, { mode: 0o700 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const info = await lstat(current);
    assertPrivateDirectory(info, 'Private storage path component');
    if (await realpath(current) !== canonical) throw new Error('Private storage path resolves through a symlink.');
  }
  return { filePath, rootReal };
}

export async function writePrivateStorageObject({ root, storageKey, bytes }) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error('Private storage requires non-empty bytes.');
  const { filePath } = await ensurePrivateParent(root, storageKey);
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, bytes, { flag: 'wx', mode: 0o600 });
    await rename(temporaryPath, filePath);
    return filePath;
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

export async function readVerifiedPrivateStorageObject({ root, storageKey, expectedSha256, expectedSize }) {
  if (!sha256Pattern.test(expectedSha256 ?? '') || !Number.isSafeInteger(expectedSize) || expectedSize < 0) {
    throw new Error('Invalid private document integrity metadata.');
  }
  const { absoluteRoot, filePath, parts } = storageParts(root, storageKey);
  const lexicalRootRelative = path.relative(process.cwd(), absoluteRoot);
  if (lexicalRootRelative === '' || (!lexicalRootRelative.startsWith(`..${path.sep}`) && lexicalRootRelative !== '..' && !path.isAbsolute(lexicalRootRelative))) {
    throw new Error('Private document storage must be outside the application workspace.');
  }
  const [rootInfo, rootReal] = await Promise.all([lstat(absoluteRoot), realpath(absoluteRoot)]);
  assertPrivateDirectory(rootInfo, 'Private storage root');
  const resolvedRootRelative = path.relative(process.cwd(), rootReal);
  if (resolvedRootRelative === '' || (!resolvedRootRelative.startsWith(`..${path.sep}`) && resolvedRootRelative !== '..' && !path.isAbsolute(resolvedRootRelative))) {
    throw new Error('Private document storage must be outside the application workspace.');
  }

  let current = absoluteRoot;
  let canonical = rootReal;
  for (const segment of parts.slice(0, -1)) {
    current = path.join(current, segment);
    canonical = path.join(canonical, segment);
    const info = await lstat(current);
    assertPrivateDirectory(info, 'Private storage path component');
    if (await realpath(current) !== canonical) throw new Error('Private storage path resolves through a symlink.');
  }

  const [linkInfo, fileReal] = await Promise.all([lstat(filePath), realpath(filePath)]);
  if (!fileReal.startsWith(`${rootReal}${path.sep}`) || linkInfo.isSymbolicLink() || !linkInfo.isFile() || (linkInfo.mode & 0o077) !== 0) {
    throw new Error('Invalid private storage file.');
  }
  const handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let bytes;
  try {
    const openedInfo = await handle.stat();
    if (!openedInfo.isFile() || openedInfo.ino !== linkInfo.ino || openedInfo.dev !== linkInfo.dev) {
      throw new Error('Private document changed during read.');
    }
    bytes = await handle.readFile();
  } finally {
    await handle.close();
  }
  if (bytes.length !== expectedSize || createHash('sha256').update(bytes).digest('hex') !== expectedSha256) {
    throw new Error('Private document integrity check failed.');
  }
  return bytes;
}

/** Remove one private object only after rechecking its canonical path and file identity. */
export async function removePrivateStorageObject({ root, storageKey }) {
  const { absoluteRoot, filePath, parts } = storageParts(root, storageKey);
  const workspaceRelative = path.relative(process.cwd(), absoluteRoot);
  if (workspaceRelative === '' || (!workspaceRelative.startsWith('..' + path.sep) && workspaceRelative !== '..' && !path.isAbsolute(workspaceRelative))) {
    throw new Error('Private storage root must be outside the application workspace.');
  }
  let rootInfo; let rootReal;
  try { [rootInfo, rootReal] = await Promise.all([lstat(absoluteRoot), realpath(absoluteRoot)]); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  assertPrivateDirectory(rootInfo, 'Private storage root');
  const resolvedRelative = path.relative(process.cwd(), rootReal);
  if (resolvedRelative === '' || (!resolvedRelative.startsWith('..' + path.sep) && resolvedRelative !== '..' && !path.isAbsolute(resolvedRelative))) {
    throw new Error('Private storage root must resolve outside the application workspace.');
  }
  let current = absoluteRoot;
  let canonical = rootReal;
  for (const segment of parts.slice(0, -1)) {
    current = path.join(current, segment);
    canonical = path.join(canonical, segment);
    let info;
    try { info = await lstat(current); }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    assertPrivateDirectory(info, 'Private storage path component');
    if (await realpath(current) !== canonical) throw new Error('Private storage path resolves through a symlink.');
  }
  let before;
  try { before = await lstat(filePath); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  const fileReal = await realpath(filePath);
  if (!fileReal.startsWith(rootReal + path.sep) || before.isSymbolicLink() || !before.isFile() || (before.mode & 0o077) !== 0) {
    throw new Error('Invalid private storage file.');
  }
  const handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev || (opened.mode & 0o077) !== 0) {
      throw new Error('Private storage file changed before removal.');
    }
  } finally { await handle.close(); }
  const latest = await lstat(filePath);
  if (!latest.isFile() || latest.isSymbolicLink() || latest.ino !== before.ino || latest.dev !== before.dev || latest.size !== before.size || latest.mtimeMs !== before.mtimeMs) {
    throw new Error('Private storage file changed before removal.');
  }
  await unlink(filePath);
  return true;
}

/** Local-only implementation of the private object-store contract. */
export function createLocalPrivateStorageAdapter({ root } = {}) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('Private storage root must be absolute.');
  const absoluteRoot = path.resolve(root);
  return Object.freeze({
    kind: 'local-private-filesystem',
    async write({ storageKey, bytes }) {
      await writePrivateStorageObject({ root: absoluteRoot, storageKey, bytes });
      return storageKey;
    },
    read({ storageKey, expectedSha256, expectedSize }) {
      return readVerifiedPrivateStorageObject({ root: absoluteRoot, storageKey, expectedSha256, expectedSize });
    },
    remove({ storageKey }) {
      return removePrivateStorageObject({ root: absoluteRoot, storageKey });
    },
  });
}

export function assertPrivateStorageAdapter(adapter, { runtime = 'local-development' } = {}) {
  if (!adapter || typeof adapter !== 'object' || Array.isArray(adapter)
    || typeof adapter.kind !== 'string' || !/^[a-z][a-z0-9-]{1,47}$/.test(adapter.kind)
    || typeof adapter.write !== 'function' || typeof adapter.read !== 'function' || typeof adapter.remove !== 'function'
    || (runtime === 'production' && adapter.kind === 'local-private-filesystem')) {
    throw new TypeError('A private document storage adapter with read, write, and remove operations is required.');
  }
  return adapter;
}

/** Require a production storage adapter to identify the exact signed tenant resource it is bound to. */
export function assertTenantPrivateStorageAdapter(adapter, { runtime = 'local-development', expectedResourceId } = {}) {
  assertPrivateStorageAdapter(adapter, { runtime });
  if (runtime === 'production') {
    const resourceId = Object.getOwnPropertyDescriptor(adapter, 'resourceId');
    if (!resourceId || !Object.hasOwn(resourceId, 'value') || typeof resourceId.value !== 'string'
      || !resourceId.value || resourceId.value !== expectedResourceId) {
      throw new TypeError('Production private document storage adapter does not match its signed agency resource binding.');
    }
  }
  return adapter;
}

/** Normalize PostgreSQL int8 values before they cross the byte-store contract. */
export function normalizePrivateStorageSize(expectedSize) {
  const normalized = typeof expectedSize === 'string' && /^(?:0|[1-9][0-9]*)$/.test(expectedSize)
    ? Number(expectedSize)
    : expectedSize;
  if (!Number.isSafeInteger(normalized) || normalized < 0) throw new Error('Invalid private document integrity metadata.');
  return normalized;
}

export async function readPrivateStorageObjectVerified({ adapter, storageKey, expectedSha256, expectedSize } = {}) {
  assertPrivateStorageAdapter(adapter);
  assertPrivateStorageKey(storageKey);
  const normalizedExpectedSize = normalizePrivateStorageSize(expectedSize);
  const bytes = await adapter.read({ storageKey, expectedSha256, expectedSize: normalizedExpectedSize });
  if (!Buffer.isBuffer(bytes) || bytes.length !== normalizedExpectedSize
    || createHash('sha256').update(bytes).digest('hex') !== expectedSha256) {
    if (Buffer.isBuffer(bytes)) bytes.fill(0);
    throw new Error('Private document integrity check failed.');
  }
  return bytes;
}
