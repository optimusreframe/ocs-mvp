import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = fullDemoShellHtml;
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');

test('Ask OCS navigation controls have explicit semantic actions', () => {
  for (const [action, label] of [
    ['new-chat', 'New chat'],
    ['open-claim', 'Open claim'],
    ['show-source-email', 'Show source email'],
  ]) {
    assert.match(html, new RegExp(`<button[^>]*data-ai-action="${action}"[^>]*>${label}<\\/button>`));
    assert.ok(demo.includes(`button.dataset.aiAction === '${action}'`));
  }
});

test('Ask OCS opens the referenced synthetic claim instead of whichever claim was last selected', () => {
  assert.ok(demo.includes("state.activeDemoClaimId='OCS-26-01482';window.currentClaimId='OCS-26-01482';save();window.go?.('claim',button)"));
});

test('Ask OCS opens the cited synthetic Gmail thread directly and keeps the provider disconnected', () => {
  assert.ok(demo.includes("const source='Citizens Claims · Maria Gonzalez'"));
  assert.ok(demo.includes("state.selectedMailbox='claims@example.invalid'"));
  assert.ok(demo.includes("state.activeEmail=source;save();window.go?.('email',button)"));
  assert.ok(demo.includes("toast('Email sintético G-8821 seleccionado · Gmail desconectado')"));
});
