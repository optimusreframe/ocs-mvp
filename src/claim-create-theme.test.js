import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const styles = await readFile(new URL('./full-demo.css', import.meta.url), 'utf8');

test('local claim creation and policy intake remain legible in dark appearance', () => {
  assert.match(styles, /:root\[data-theme="dark"\] \.local-customer-api-entity-form\{background:var\(--white\);color:var\(--ink\);border-color:var\(--line\)\}/);
  assert.match(styles, /:root\[data-theme="dark"\] \.local-customer-api-entity-form input,:root\[data-theme="dark"\] \.local-customer-api-entity-form select\{background:#202733;color:var\(--ink\);border-color:var\(--line\)\}/);
  assert.match(styles, /:root\[data-theme="dark"\] #claim \.local-policy-claim-entry\{background:var\(--white\);color:var\(--ink\);border-color:var\(--line\)\}/);
  assert.match(styles, /:root\[data-theme="dark"\] \.ocs-staff-claim-create\{background:#1f2430;color:#f5f5f7;border-color:#3b4351\}/);
  assert.match(styles, /:root\[data-theme="dark"\] \.ocs-staff-claim-welcome\{background:#171b23;color:#f3f4f6;border-color:#414958\}/);
});
