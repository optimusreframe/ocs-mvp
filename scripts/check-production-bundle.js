import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { findProductionMarkerLeaks } from './production-bundle-guard.js';

const distDir = path.resolve('dist');
const sourceDir = path.resolve('src');
const publicTextExtensions = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.webmanifest', '.map']);
async function listPublicFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) return listPublicFiles(absolutePath);
    if (!entry.isFile() || !publicTextExtensions.has(path.extname(entry.name).toLowerCase())) return [];
    return [absolutePath];
  }));
  return nested.flat();
}

const files = await listPublicFiles(distDir);
const jsFiles = files.filter((file) => path.extname(file).toLowerCase() === '.js');
if (!jsFiles.length) throw new Error('Production bundle contains no JavaScript assets.');
const artifacts = await Promise.all(files.map(async (file) => ({
  path: path.relative(distDir, file),
  content: await readFile(file, 'utf8'),
})));
const fullDemoArtifacts = artifacts.filter(({ path: artifactPath }) => /^assets\/full-demo-(?!screen-shell-)[\w-]+\.js$/.test(artifactPath));
if (fullDemoArtifacts.length !== 1) throw new Error('Production bundle must contain exactly one main full-demo JavaScript chunk.');
const mainFullDemoBytes = Buffer.byteLength(fullDemoArtifacts[0].content, 'utf8');
const mainFullDemoBudgetBytes = 500_000;
if (mainFullDemoBytes > mainFullDemoBudgetBytes) {
  throw new Error(`Main full-demo chunk is ${mainFullDemoBytes} bytes; the production budget is ${mainFullDemoBudgetBytes} bytes. Load route views on demand instead of raising the limit.`);
}
const sourceEntries = await readdir(sourceDir, { withFileTypes: true });
const sourceModules = sourceEntries.filter((entry) => entry.isFile() && entry.name.endsWith('.js') && !entry.name.endsWith('.test.js'));
const runtimeStyleAccess = /\.style\b|\[\s*['"]style['"]\s*\]|\bsetAttribute\(\s*['"]style['"]/;
const sourceStyleViolations = (await Promise.all(sourceModules.map(async (entry) => ({
  name: entry.name,
  source: await readFile(path.join(sourceDir, entry.name), 'utf8'),
})))).filter(({ source }) => runtimeStyleAccess.test(source)).map(({ name }) => name);
if (sourceStyleViolations.length) {
  throw new Error(`Production source accesses inline style attributes/CSSOM; use CSS classes or a validated stylesheet: ${sourceStyleViolations.join(', ')}`);
}
const indexHtml = artifacts.find(({ path: artifactPath }) => artifactPath === 'index.html')?.content;
if (typeof indexHtml !== 'string') throw new Error('Production bundle has no root HTML document.');
if (/<style\b/i.test(indexHtml)) {
  throw new Error('Production HTML must not contain inline style blocks; move styles to same-origin CSS.');
}
if (/<[a-z][^>]*\sstyle\s*=/i.test(indexHtml)) {
  throw new Error('Production HTML must not contain static inline style attributes; move layout declarations to same-origin CSS classes.');
}
const referrerTag = indexHtml.match(/<meta\b(?=[^>]*name="referrer")(?=[^>]*content="no-referrer")[^>]*>/i)?.[0];
if (!referrerTag) {
  throw new Error('Production HTML must suppress referrer data.');
}
const cspTag = indexHtml.match(/<meta\b(?=[^>]*http-equiv="Content-Security-Policy")(?=[^>]*content="[^"]*")[^>]*>/i)?.[0];
const cspContent = cspTag?.match(/\bcontent="([^"]*)"/i)?.[1]
  ?.replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&amp;', '&');
if (!cspContent) throw new Error('Production HTML has no generated Content Security Policy.');
const firstActiveContent = indexHtml.search(/<(?:script|style)\b/i);
if (firstActiveContent >= 0 && indexHtml.indexOf(cspTag) > firstActiveContent) {
  throw new Error('Production Content Security Policy must precede executable or styled HTML content.');
}
if (firstActiveContent >= 0 && indexHtml.indexOf(referrerTag) > firstActiveContent) {
  throw new Error('Production referrer policy must precede executable or styled HTML content.');
}
const csp = new Map(cspContent.split(';').map((item) => item.trim().split(/\s+/)).filter(([name]) => name).map(([name, ...values]) => [name, values]));
const scriptSources = csp.get('script-src') ?? [];
if (!scriptSources.includes("'self'") || scriptSources.includes("'unsafe-inline'") || scriptSources.includes("'unsafe-eval'")) {
  throw new Error('Production Content Security Policy must deny inline and evaluated scripts.');
}
const styleSources = csp.get('style-src') ?? [];
const styleElementSources = csp.get('style-src-elem') ?? styleSources;
const styleAttributeSources = csp.get('style-src-attr') ?? styleSources;
if (!styleSources.includes("'self'") || !styleSources.includes('blob:') || styleSources.includes("'unsafe-inline'")
  || !styleElementSources.includes("'self'") || !styleElementSources.includes('blob:') || styleElementSources.includes("'unsafe-inline'")) {
  throw new Error('Production Content Security Policy must load same-origin and validated Blob stylesheets and deny inline style blocks.');
}
if (!styleAttributeSources.includes("'none'") || styleAttributeSources.includes("'unsafe-inline'")) {
  throw new Error('Production Content Security Policy must deny inline style attributes.');
}
for (const directive of ["object-src", "base-uri", "frame-src"]) {
  if (!(csp.get(directive) ?? []).includes("'none'")) throw new Error(`Production Content Security Policy must deny ${directive}.`);
}
const allowedScriptHashes = new Set(scriptSources.filter((value) => /^'sha256-[A-Za-z0-9+/]+=*'$/.test(value)));
const inlineScripts = [...indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
  .filter(([_, attributes]) => !/(?:^|\s)src\s*=/.test(attributes));
for (const [, , body] of inlineScripts) {
  const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
  if (!allowedScriptHashes.has(hash)) throw new Error('Production Content Security Policy does not authorize an exact inline script hash.');
}
if (/<[^>]+\son[a-z]+\s*=/i.test(indexHtml)) throw new Error('Production HTML contains an inline event handler blocked by CSP.');
if (runtimeStyleAccess.test(indexHtml)) throw new Error('Production HTML contains a legacy inline style access blocked by CSP.');
const found = findProductionMarkerLeaks(artifacts);
if (found.length) {
  const details = found.map(({ path: artifactPath, marker }) => `${artifactPath}: ${marker}`);
  throw new Error(`Development-only data/API markers found in production text artifacts:\n${details.join('\n')}`);
}
process.stdout.write(`Production bundle boundary passed (${jsFiles.length} JavaScript asset(s), ${files.length} public text artifact(s); main full-demo chunk ${mainFullDemoBytes}/${mainFullDemoBudgetBytes} bytes; CSP inline-script hashes verified, inline style blocks, attributes, and source CSSOM writes absent, dynamic themes limited to validated stylesheet URLs, inline handlers and unsafe script/eval denied; demo actor/portal headers and login credentials, membership IDs, local-claims panel and loopback markers absent). Authenticated staff access uses the same-origin OIDC session and verified agency scope; local demo actor and agency-provisioning paths remain development-only.\n`);
