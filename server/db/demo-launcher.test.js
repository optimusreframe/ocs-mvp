import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

test('isolated demo launch scripts bind the demo API to 4181 and keep default local API settings separate', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  const qaApi = await readFile(new URL('./start-qa-api.js', import.meta.url), 'utf8');
  const viteConfig = await readFile(new URL('../../vite.config.js', import.meta.url), 'utf8');
  const demoApi = packageJson.scripts['dev:demo-api'];
  const demoVite = packageJson.scripts['dev:demo'];

  assert.match(demoApi, /OCS_LOCAL_QA_DATABASE=ocs_qa_demo/);
  assert.match(demoApi, /OCS_QA_ENABLE_RETENTION=0/);
  assert.match(demoApi, /OCS_LOCAL_DOCUMENT_ROOT=\/tmp\/ocs-qa-demo-private/);
  assert.match(demoApi, /OCS_QA_PORT=4181/);
  assert.doesNotMatch(demoApi, /(?:^|\s)PORT=4181(?:\s|$)/);
  assert.match(qaApi, /PORT: process\.env\.OCS_QA_PORT \?\? '4180'/);
  assert.match(demoVite, /OCS_LOCAL_API_TARGET=http:\/\/127\.0\.0\.1:4181/);
  assert.match(viteConfig, /OCS_LOCAL_API_TARGET \?\? 'http:\/\/127\.0\.0\.1:4180'/);
});
