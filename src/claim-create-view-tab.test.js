import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const demo = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const html = fullDemoShellHtml;

test('the visible claims plus tab opens the local saved-view form without changing the active tab', () => {
  assert.match(html, /<div class="tabs">[\s\S]*?<div class="tab" data-claims-view-action="create">＋<\/div>/);
  const branch = "if (screenId === 'claims' && tab.dataset.claimsViewAction === 'create') { openClaimViewDialog('save'); return true; }";
  const chooseTab = demo.slice(demo.indexOf('function chooseTab(tab)'), demo.indexOf('\nfunction applyClaimFilter', demo.indexOf('function chooseTab(tab)')));
  assert.ok(chooseTab.includes(branch));
  assert.ok(chooseTab.indexOf(branch) < chooseTab.indexOf("tab.parentElement.querySelectorAll('.tab,.subnav button')"));
});
