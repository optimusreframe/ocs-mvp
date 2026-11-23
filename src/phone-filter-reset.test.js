import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const html = fullDemoShellHtml;
const shellCss = readFileSync(new URL('./index-shell.css', import.meta.url), 'utf8');
const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');

test('calls and SMS view exposes a local reset for its persisted filters', () => {
  assert.match(html, /data-phone-filter-reset>Clear filters<\/button>/);
  assert.match(source, /#phone \[data-phone-filter-reset\][\s\S]*?state\.phoneFilters=\{activity:'all',owner:'all',date:'all',query:''\}[\s\S]*?delete state\.moduleFilters\.phone;[\s\S]*?applyPhoneFilters\(\)/);
});

test('phone activity table becomes labeled cards on narrow screens without an inner scroller', () => {
  assert.match(html, /class="phone-activity-table"/);
  assert.match(shellCss, /#phone \.tablewrap\{[^}]*overflow:visible/);
  assert.match(shellCss, /#phone \.phone-activity-table tbody tr\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(shellCss, /#phone \.phone-activity-table tbody td:nth-child\(8\)::before\{content:"Actions";width:100%\}/);
});

test('new SMS action opens a draft with SMS as its default channel', () => {
  assert.match(source, /screenId==='phone'\?'SMS':'Email'/);
});
