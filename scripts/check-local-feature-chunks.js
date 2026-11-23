import assert from 'node:assert/strict';
import path from 'node:path';
import { build } from 'vite';

let graph = null;
const captureFeatureGraph = {
  name: 'ocs-local-feature-chunk-contract',
  generateBundle(_options, bundle) {
    const files = Object.values(bundle);
    const htmlAsset = files.find((file) => file.type === 'asset' && file.fileName === 'index.html');
    const featureAssets = files.filter((file) => file.type === 'chunk' && /^assets\/policy-extraction-job-page-[\w-]+\.js$/.test(file.fileName));
    const guidedJourneyAssets = files.filter((file) => file.type === 'chunk' && /^assets\/guided-claim-journey-[\w-]+\.js$/.test(file.fileName));
    const appAssets = files.filter((file) => file.type === 'chunk' && /^assets\/full-demo-(?!screen-shell-)[\w-]+\.js$/.test(file.fileName));
    assert.equal(featureAssets.length, 1, 'Customer policy extraction tools must be emitted as one deferred feature chunk');
    assert.equal(guidedJourneyAssets.length, 1, 'Guided claim journey seed data must be emitted as one deferred feature chunk');
    assert.equal(appAssets.length, 1, 'Local development bundle must have one full-demo app chunk');
    const feature = featureAssets[0];
    const guidedJourney = guidedJourneyAssets[0];
    const app = appAssets[0];
    assert.ok(app.code.includes(path.basename(feature.fileName)), 'full-demo must request the policy extraction feature dynamically');
    assert.ok(app.code.includes(path.basename(guidedJourney.fileName)), 'full-demo must request the guided claim journey feature dynamically');
    assert.equal(typeof htmlAsset?.source, 'string', 'local development build must contain index.html');
    const html = String(htmlAsset.source);
    assert.ok(!html.includes(feature.fileName), 'policy extraction tools must not be loaded by first-run HTML');
    assert.ok(!new RegExp(`<link\\b[^>]*rel=["']modulepreload["'][^>]*href=["'][^"']*${feature.fileName}`).test(html), 'policy extraction tools must not be preloaded');
    assert.ok(!html.includes(guidedJourney.fileName), 'guided claim journey seed data must not be loaded by first-run HTML');
    assert.ok(!new RegExp(`<link\\b[^>]*rel=["']modulepreload["'][^>]*href=["'][^"']*${guidedJourney.fileName}`).test(html), 'guided claim journey must not be preloaded');
    graph = { featureChunk: feature.fileName, featureBytes: Buffer.byteLength(feature.code), guidedJourneyChunk: guidedJourney.fileName, guidedJourneyBytes: Buffer.byteLength(guidedJourney.code), appChunk: app.fileName, appBytes: Buffer.byteLength(app.code) };
  },
};

await build({
  configFile: new URL('../vite.config.js', import.meta.url).pathname,
  mode: 'development',
  define: { 'import.meta.env.DEV': 'true', 'import.meta.env.PROD': 'false' },
  logLevel: 'silent',
  build: { write: false, rollupOptions: { plugins: [captureFeatureGraph] } },
});

assert.ok(graph, 'Vite must emit a local development chunk graph');
process.stdout.write(`Local feature chunk graph passed: ${graph.featureChunk} (${graph.featureBytes} bytes) and ${graph.guidedJourneyChunk} (${graph.guidedJourneyBytes} bytes) are dynamically requested by ${graph.appChunk}; both are absent from initial HTML/preloads.\n`);
