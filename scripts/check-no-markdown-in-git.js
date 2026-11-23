import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, lstatSync } from 'node:fs';
import path from 'node:path';

// Repository documentation is reviewed separately from publicly served assets.
const policy = JSON.parse(readFileSync(new URL('./documentation-policy.json', import.meta.url), 'utf8'));
if (policy.version !== 1 || !Array.isArray(policy.allowedMarkdown) || policy.allowedMarkdown.some(p => typeof p !== 'string' || p.startsWith('/') || p.split('/').includes('..') || !/\.md$/i.test(p)) || new Set(policy.allowedMarkdown).size !== policy.allowedMarkdown.length) throw Error('Invalid repository documentation allowlist.');
const allowed = new Set(policy.allowedMarkdown);
const trackedPaths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const markdownPaths = trackedPaths.filter(p => /\.md$/i.test(p) && (!allowed.has(p) || existsSync(p) && lstatSync(p).isSymbolicLink()));
const publicDirectory = path.resolve('public');
const outputDirectory = path.resolve(process.env.OCS_STATIC_OUTPUT_DIR || 'dist');
function markdownFilesUnder(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const entryPath = path.join(directory, entry.name);
    return entry.isDirectory() ? markdownFilesUnder(entryPath) : entry.isFile() && /\.md$/i.test(entry.name) ? [entryPath] : [];
  });
}
const publicMarkdownPaths = markdownFilesUnder(publicDirectory);
const outputMarkdownPaths = process.argv.includes('--verify-output') ? markdownFilesUnder(outputDirectory) : [];
if (markdownPaths.length || publicMarkdownPaths.length || outputMarkdownPaths.length) {
  console.error('Build stopped: unreviewed repository Markdown or development Markdown in the static artifact:');
  for (const filePath of [...markdownPaths, ...publicMarkdownPaths, ...outputMarkdownPaths]) console.error(`- ${filePath}`);
  process.exit(1);
}
console.log('Markdown publication check passed: reviewed repository docs allowed; no Markdown in the static artifact.');
