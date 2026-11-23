import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);

test('every Email mailbox control has a stable folder, mailbox, or destination key', async () => {
  const html = await fullDemoShellHtml;
  const section = html.slice(html.indexOf('<!-- EMAIL -->'), html.indexOf('</section>', html.indexOf('<!-- EMAIL -->')));
  const controls = [...section.matchAll(/<div class="mailbox(?: active)?"([^>]*)>/g)].map((match) => match[1]);
  assert.equal(controls.length, 11);
  for (const attributes of controls) assert.match(attributes, /data-email-(?:folder|mailbox|screen)=/);
  for (const folder of ['Inbox', 'Starred', 'Sent', 'Drafts', 'Needs matching', 'Unrelated emails', 'Archived']) {
    assert.ok(controls.some((attributes) => attributes.includes(`data-email-folder="${folder}"`)), `stable key for ${folder}`);
  }
});

test('Email click routing and active state use stable keys, never translated visible text', async () => {
  const [demo, view, html] = await Promise.all([
    readFile(new URL('src/full-demo.js', root), 'utf8'),
    readFile(new URL('src/email-workspace-view.js', root), 'utf8'),
    readFile(new URL('index.html', root), 'utf8'),
  ]);
  const handler = demo.match(/window\.addEventListener\('click', \(event\) => \{\s*const mailbox = event\.target\.closest\?\.\('#email \.mailbox'\);[\s\S]*?save\(\); renderEmailWorkspace\(\);\s*\}, true\);/)?.[0];
  assert.ok(handler, 'email mailbox handler exists');
  assert.match(handler, /mailbox\.dataset\.emailScreen/);
  assert.match(handler, /state\.selectedMailbox = mailbox\.dataset\.emailMailbox/);
  assert.match(handler, /state\.emailFolder = mailbox\.dataset\.emailFolder/);
  assert.doesNotMatch(handler, /mailbox\.textContent|replace\(\/\[●○\]/);
  assert.match(view, /\.mailbox\[data-email-folder="\$\{folderName\}"\]/);
  assert.match(view, /\.mailbox\[data-email-folder\]/);
  assert.match(view, /item\.dataset\.emailFolder===folder/);
  assert.match(view, /item\.dataset\.emailMailbox===\(state\.selectedMailbox/);
  assert.doesNotMatch(view, /item\.textContent\.replace\(\/\[●○\]/);
  const installListeners = demo.slice(demo.indexOf('function installListeners()'));
  assert.ok(installListeners.indexOf("window.addEventListener('click'") < installListeners.indexOf('installFullNavigationHandlers();'), 'email mailbox capture runs before document-level click handlers');
  const screenActivation = html.indexOf("document.querySelectorAll('.screen').forEach(s=>s.classList.toggle('active',s.id===id))");
  const emailRoute = html.indexOf("if(id==='email'&&source?.dataset?.emailFolder)");
  assert.ok(screenActivation >= 0 && emailRoute > screenActivation, 'the email folder is applied only after its destination screen becomes active');
});
