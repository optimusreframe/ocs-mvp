import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');

test('agency contact examples are static and legacy persisted copies are removed before restoring inputs', () => {
  for (const id of ['agencyLegal', 'agencyEmail', 'agencyPhone', 'agencyCity', 'agencyWeb', 'adminName', 'adminEmail']) {
    assert.match(html, new RegExp(`<output[^>]*id="${id}"`), `${id} must be a static demo label`);
    assert.doesNotMatch(html, new RegExp(`<input[^>]*id="${id}"`), `${id} must not be an editable or autofillable input`);
  }

  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, 'the local demo script exists');
  const start = script.indexOf('const restoreDemoInputs=()=>');
  const endMarker = ';restoreDemoInputs();';
  const end = script.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, 'the input restoration function and its initial call exist');
  const migration = script.slice(start, end + endMarker.length);

  const stored = {
    agencyLegal: 'Legacy legal contact', agencyEmail: 'legacy@example.invalid', agencyPhone: '555-0100',
    agencyCity: 'Legacy City', agencyWeb: 'https://legacy.invalid', adminName: 'Legacy Admin',
    adminEmail: 'legacy-admin@example.invalid', globalSearch: 'synthetic query', agencyLogo: 'C:\\fakepath\\policy.pdf',
  };
  const storage = new Map([['ocs-demo-inputs', JSON.stringify(stored)], ['ocs-demo-removed', '[]']]);
  const controls = [
    { id: 'agencyPublic', type: 'text', value: '', closest: (selector) => selector === '#agencyForm' ? {} : null },
    { id: 'globalSearch', type: 'search', value: '', closest: () => null },
  ];
  const document = { querySelectorAll(selector) { return selector === '.screen tr,.screen .taskpeek,.screen .taskcard,.screen .docrow,.screen .templatecard' ? [] : controls; } };
  const localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  runInNewContext(migration, { document, localStorage });

  const migrated = JSON.parse(storage.get('ocs-demo-inputs'));
  for (const id of ['agencyLegal', 'agencyEmail', 'agencyPhone', 'agencyCity', 'agencyWeb', 'adminName', 'adminEmail', 'agencyLogo']) {
    assert.equal(Object.hasOwn(migrated, id), false, `${id} must not remain in persisted onboarding input state`);
  }
  assert.equal(migrated.globalSearch, 'synthetic query', 'unrelated local demo preferences are preserved');
  assert.equal(controls[0].value, '', 'legacy state cannot overwrite the editable agency display name');
  assert.equal(controls[1].value, 'synthetic query', 'ordinary non-onboarding input restoration still works');
});
