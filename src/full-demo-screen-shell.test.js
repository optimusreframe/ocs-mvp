import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mountDeferredDemoScreens } from './deferred-demo-screen-mount.js';

const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');

test('demo route markup is separated from onboarding and mounted before full-demo starts', async () => {
  const [html, bootstrap, shell, mount, template] = await Promise.all([
    read('../index.html'),
    read('./demo-bootstrap.js'),
    read('./full-demo-screen-shell.js'),
    read('./deferred-demo-screen-mount.js'),
    read('./full-demo-screens.html'),
  ]);
  assert.match(html, /id="create-agency"/);
  assert.match(html, /id="demoScreensMount"/);
  for (const id of ['dashboard', 'claims', 'claim', 'customer', 'tasks', 'portal', 'admin', 'support']) {
    assert.doesNotMatch(html, new RegExp(`id="${id}"`));
    assert.match(template, new RegExp(`id="${id}"`));
  }
  assert.match(shell, /import fullDemoScreens from '\.\/full-demo-screens\.html\?raw'/);
  assert.match(shell, /mountDeferredDemoScreens\(document, fullDemoScreens\)/);
  assert.match(mount, /insertAdjacentHTML\('beforebegin', markup\)/);
  const mountAt = bootstrap.indexOf("await import('./full-demo-screen-shell.js')");
  const appAt = bootstrap.indexOf("import('./full-demo.js')");
  assert.ok(mountAt >= 0 && appAt > mountAt, 'the shell must be mounted before the full application module is requested');
  assert.match(bootstrap.slice(mountAt, appAt), /mountFullDemoScreens\(\)/);
});

test('deferred route shell mounts once, verifies the dashboard, and leaves a retry point if mounting fails', () => {
  const inserted = [];
  let removed = false;
  let dashboardMounted = false;
  const mount = {
    isConnected: true,
    insertAdjacentHTML(position, markup) {
      inserted.push({ position, markup });
      dashboardMounted = markup.includes('id="dashboard"');
    },
    remove() { removed = true; this.isConnected = false; },
  };
  const documentObject = {
    getElementById(id) {
      if (id === 'dashboard') return dashboardMounted ? {} : null;
      if (id === 'demoScreensMount') return mount.isConnected ? mount : null;
      return null;
    },
  };

  assert.equal(mountDeferredDemoScreens(documentObject, '<section id="dashboard"></section>'), true);
  assert.deepEqual(inserted, [{ position: 'beforebegin', markup: '<section id="dashboard"></section>' }]);
  assert.equal(removed, true);
  assert.equal(mountDeferredDemoScreens(documentObject, '<section id="dashboard"></section>'), true);
  assert.equal(inserted.length, 1, 'a retry after a successful mount must not duplicate screens');

  let placeholderRetained = true;
  const invalidMount = {
    isConnected: true,
    insertAdjacentHTML() {},
    remove() { placeholderRetained = false; },
  };
  const invalidDocument = { getElementById: (id) => id === 'demoScreensMount' ? invalidMount : null };
  assert.equal(mountDeferredDemoScreens(invalidDocument, '<section id="not-dashboard"></section>'), false);
  assert.equal(placeholderRetained, true, 'failed validation must retain a retry point');
  assert.equal(mountDeferredDemoScreens({ getElementById: () => null }, '<section></section>'), false);
});
