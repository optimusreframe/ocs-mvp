import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, chmod, lstat, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const policy = JSON.parse(await readFile('scripts/documentation-policy.json', 'utf8'));
const selected = new Set([
  '.gitignore', '.env.example', 'index.html', 'staff.html', 'package.json', 'package-lock.json',
  'vite.config.js', ...policy.allowedMarkdown, 'docs/checkpoints/2026-11-23/VALIDACION.json',
  'tasks/contracts/ocs-core-api-draft.yaml', 'tasks/generate-authorization-matrix.mjs',
  'tasks/security/build-audit-inventory.mjs', 'tasks/acceptance/ac14-route-inventory.mjs',
  'tasks/acceptance/ac-crosswalk-t830.js', 'tasks/local-release-gates/generate-gate-matrix.mjs',
]);

// Git supplies tracked files and visible additions, including files in a fresh clone.
const sources = execFileSync('git', ['ls-files', '-coz', '--exclude-standard', '--',
  'src', 'server', 'packages', 'scripts', '.github'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const sourceTypes = new Set(['.js', '.mjs', '.sql', '.css', '.html', '.json', '.yaml', '.yml']);
const needsReview = [];
for (const file of sources.split('\0').filter(Boolean)) {
  const stat = await lstat(file).catch(error => {
    if (error.code === 'ENOENT') return null; // A tracked deletion in the worktree.
    throw error;
  });
  if (!stat) continue;
  if (stat.isSymbolicLink()) throw Error('Source symlink requires review: ' + file);
  if (selected.has(file)) continue;
  if (stat.isFile() && sourceTypes.has(path.extname(file)) &&
      !file.split('/').some(part => part === 'node_modules' || part.startsWith('.env'))) {
    selected.add(file);
  } else {
    needsReview.push(file);
  }
}

for (const file of policy.allowedMarkdown) {
  const source = await readFile(file, 'utf8');
  for (const match of source.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (/^(?:https?:|mailto:|#)/.test(target)) continue;
    const relative = decodeURIComponent(target.split('#', 1)[0].replace(/^<|>$/g, ''));
    if (!relative) continue;
    const resolved = path.resolve(path.dirname(file), relative);
    if (!resolved.startsWith(root + path.sep) && resolved !== root) throw Error('Link leaves workspace: ' + file);
    await access(resolved);
  }
}

const parent = path.join(root, '.checkpoint-publish');
await mkdir(parent, { recursive: true });
const run = await mkdtemp(path.join(parent, new Date().toISOString().slice(0, 10) + '-'));
const destination = path.join(run, 'source');
const entries = [];
for (const file of [...selected].sort()) {
  if (path.isAbsolute(file) || file.split('/').includes('..')) throw Error('Unsafe checkpoint path.');
  const stat = await lstat(file);
  if (!stat.isFile()) throw Error('Expected reviewed regular source: ' + file);
  const bytes = await readFile(file);
  const output = path.join(destination, file);
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, bytes, { flag: 'wx' });
  await chmod(output, stat.mode & 0o777);
  entries.push({ path: file, bytes: bytes.length, mode: stat.mode & 0o111 ? '100755' : '100644',
    sha256: createHash('sha256').update(bytes).digest('hex') });
}

// Write completion evidence outside the source tree, only after every file is present.
const manifest = { checkpoint: path.basename(run), repository: 'optimusreframe/ocs-mvp',
  publication: 'pending exclusion review', files: entries.length,
  bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0), entries, needsReview,
  dependenciesRecreatedBy: 'npm ci', noRemoteWrites: true };
const evidence = path.join(run, 'candidate-manifest.json');
await writeFile(evidence, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ destination, evidence, files: entries.length, needsReview, noRemoteWrites: true }));
