import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export function fingerprintRows(rows) {
  if (!Array.isArray(rows) || rows.some((row) => typeof row !== 'string')) {
    throw new TypeError('Expected canonical JSON rows as strings.');
  }

  const sorted = [...rows].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  const digest = createHash('sha256');
  for (const row of sorted) {
    digest.update(String(Buffer.byteLength(row, 'utf8')));
    digest.update(':');
    digest.update(row, 'utf8');
    digest.update('\n');
  }
  return { rowCount: sorted.length, sha256: digest.digest('hex') };
}

/** Build a deterministic, content-only manifest for a private document tree. */
export async function fingerprintPrivateStorageTree(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new TypeError('Private storage root must be absolute.');
  const rootInfo = await lstat(root);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory() || (rootInfo.mode & 0o077) !== 0) {
    throw new Error('Private storage root must be a private directory without symlinks.');
  }

  const entries = [];
  async function visit(directory, relativeDirectory = '') {
    const children = await readdir(directory, { withFileTypes: true });
    children.sort((left, right) => left.name.localeCompare(right.name));
    for (const child of children) {
      if (child.name === '.' || child.name === '..' || child.name.includes('/') || child.name.includes('\\')) {
        throw new Error('Private storage contains an invalid path component.');
      }
      const relative = relativeDirectory ? `${relativeDirectory}/${child.name}` : child.name;
      const absolute = path.join(directory, child.name);
      const info = await lstat(absolute);
      if (info.isSymbolicLink() || (info.mode & 0o077) !== 0) throw new Error('Private storage contains a symlink or non-private entry.');
      if (info.isDirectory()) {
        entries.push({ path: relative, type: 'directory', mode: info.mode & 0o777 });
        await visit(absolute, relative);
      } else if (info.isFile()) {
        const bytes = await readFile(absolute);
        entries.push({ path: relative, type: 'file', mode: info.mode & 0o777, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
      } else {
        throw new Error('Private storage contains an unsupported filesystem entry.');
      }
    }
  }
  await visit(root);
  const serialized = JSON.stringify(entries);
  return { entryCount: entries.length, sha256: createHash('sha256').update(serialized).digest('hex'), entries };
}

export async function assertPrivateStorageTreesMatch(sourceRoot, restoredRoot) {
  const [source, restored] = await Promise.all([
    fingerprintPrivateStorageTree(sourceRoot),
    fingerprintPrivateStorageTree(restoredRoot),
  ]);
  if (source.sha256 !== restored.sha256 || source.entryCount !== restored.entryCount) {
    throw new Error('Restored private storage does not match its source manifest.');
  }
  return source;
}
