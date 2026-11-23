import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

test('membership history is Admin-only, paginated, and hides historical label text', () => {
  assert.match(source, /data-membership-history/);
  assert.match(source, /data-membership-history-more/);
  assert.match(source, /\/v1\/agency\/members\/\$\{membershipId\}\/history\?/);
  assert.match(source, /historyState\.cursor/);
  assert.match(source, /hasDisplayLabel\?'Con etiqueta':'Sin etiqueta'/);
  assert.match(source, /históricas no se exponen/);
  assert.match(source, /state\.roleDemo!=='Admin'/);
});

test('label restore confirms visibly and preserves the current role and membership status', () => {
  assert.match(source, /Confirmar restauración de etiqueta/);
  assert.match(source, /El rol y el estado actuales se conservarán/);
  assert.match(source, /\/history\/\$\{version\}\/restore-label/);
  assert.match(source, /'if-match':`"\$\{member\.version\}"`/);
  assert.match(source, /'idempotency-key':crypto\.randomUUID\(\)/);
  assert.match(source, /if\(!member\|\|member\.status==='revoked'/);
  assert.match(source, /data-membership-label-restore/);
});

test('staff invitation drafts expose Admin-only local CRUD and make the no-delivery boundary explicit',()=>{
  assert.match(source,/if\(state\.roleDemo==='Admin'\)\{\s*const invitationSection/);
  assert.match(source,/data-agency-invitation-draft-form/);
  assert.match(source,/name='email';email\.type='email';email\.required=true/);
  assert.match(source,/name='role';role\.required=true/);
  assert.match(source,/name='expiresAt';expiry\.type='datetime-local';expiry\.required=true/);
  assert.match(source,/\/v1\/agency\/invitation-drafts\?limit=100/);
  assert.match(source,/\/v1\/agency\/invitation-drafts'\s*,\{method:editing\?'PATCH':'POST'/);
  assert.match(source,/data-invitation-draft-edit/);
  assert.match(source,/data-invitation-draft-cancel/);
  assert.match(source,/const confirmation=state\.uiLanguage==='en'\?`Cancel the draft for \$\{current\.email\}\? No email has been sent\.`:`¿Cancelar el borrador para \$\{current\.email\}\? No se ha enviado ningún correo\.`/);
  assert.match(source,/window\.confirm\(confirmation\)/);
  assert.match(source,/deliveryState!=='not_sent'\|\|body\.externalServices!==false/);
  assert.match(source,/No se crea una cuenta ni membresía y no se envían email/);
  assert.match(source,/await loadLocalAgencyInvitationDrafts\(actor\)/);
});
