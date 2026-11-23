import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const distDirectory = path.resolve('dist');
const assetDirectory = path.join(distDirectory, 'assets');
const [html, assets] = await Promise.all([
  readFile(path.join(distDirectory, 'index.html'), 'utf8'),
  readdir(assetDirectory),
]);
const claimChunks = assets.filter((name) => /^claims-index-view-[\w-]+\.js$/.test(name));
const fullDemoChunks = assets.filter((name) => /^full-demo-(?!screen-shell-)[\w-]+\.js$/.test(name));
if (claimChunks.length !== 1 || fullDemoChunks.length !== 1) {
  throw new Error('Production build must emit one Claims index chunk and one full-demo chunk.');
}
const claimChunk = claimChunks[0];
const [fullDemo] = await Promise.all(fullDemoChunks.map((name) => readFile(path.join(assetDirectory, name), 'utf8')));
if (!fullDemo.includes(`import(\"./${claimChunk}\")`) && !fullDemo.includes(`import('./${claimChunk}')`)) {
  throw new Error('Claims index chunk must be reachable through a dynamic import from full-demo.');
}
if (html.includes(claimChunk)) {
  throw new Error('Claims index chunk must not be preloaded by the initial HTML.');
}
process.stdout.write(`Claims index chunk graph passed (${claimChunk} is dynamically requested by full-demo and absent from the initial HTML).\n`);
