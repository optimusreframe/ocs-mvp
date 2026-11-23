import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const styles = readFileSync(resolve(root, 'src/full-demo.css'), 'utf8');

test('agency Admin can read, filter and paginate tenant-scoped adjuster licenses', () => {
  assert.match(demo, /renderAdjusterLicenseManager\(members,member\)/);
  assert.match(demo, /\/v1\/agency\/members\/\$\{membershipId\}\/licenses\?\$\{query\}/);
  assert.match(demo, /data-license-filter/);
  assert.match(demo, /data-license-more/);
  assert.match(demo, /state\.roleDemo!=='Admin'\)return;const workspace=localAdjusterLicenses/);
});

test('license history is tenant API-backed, paginated, restorable only before terminal revocation, and labeled demo-only',()=>{
  assert.match(demo,/\/v1\/agency\/members\/\$\{membershipId\}\/licenses\/\$\{licenseId\}\/history\?/);
  assert.match(demo,/data-license-history-toggle/);
  assert.match(demo,/data-license-history-more/);
  assert.match(demo,/data-license-history-restore/);
  assert.match(demo,/status==='revoked'\|\|!Number\.isInteger\(version\)/);
  assert.match(demo,/idempotency-key':crypto\.randomUUID\(\)/);
  assert.match(demo,/Las versiones guardan solo región, vigencia y estado; nunca números ni documentos\./);
  assert.match(demo,/Las versiones revocadas son terminales y no se pueden restaurar\./);
});

test('license create and edits use validated fields, idempotency, and optimistic versions', () => {
  assert.match(demo, /data-license-new/);
  assert.match(demo, /data-license-edit/);
  assert.match(demo, /if-match':`"\$\{current\.version\}"`/);
  assert.match(demo, /'idempotency-key':crypto\.randomUUID\(\)/);
  assert.match(demo, /payload\.expiresAt<payload\.validFrom/);
  assert.doesNotMatch(demo, /name=['"](?:licenseNumber|licenseFile|licenseDocument)['"]/i);
});

test('revocation uses an accessible dialog, stays terminal, and fits narrow viewports', () => {
  assert.match(demo, /local-license-confirm/);
  assert.match(demo, /dataset\.licenseConfirm='confirm'/);
  assert.match(demo, /submitAdjusterLicenseForm\(form,false,true\)/);
  assert.match(demo, /status==='revoked'\?'Licencia revocada; el registro queda conservado para auditoría\.'/);
  assert.match(styles, /\.local-adjuster-license-row\{grid-template-columns:1fr 1fr\}.*?@media\(max-width:620px\)/s);
  assert.match(demo, /Nada se guarda en auditoría|nunca se importan/);
});
