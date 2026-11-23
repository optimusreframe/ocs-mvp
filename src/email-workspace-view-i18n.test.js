import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadPortalPreviewTranslations, translatePortalPreviewText } from './portal-preview-i18n.js';

await Promise.all(['en', 'es'].map((language) => loadPortalPreviewTranslations(language)));

test('email workspace load states, mailbox labels, and empty states translate in both directions', () => {
  const cases = [
    ['Asociaciones de mensajes demo · persistidas solo localmente · Gmail desconectado.', 'Demo message matches · stored locally only · Gmail disconnected.'],
    ['Cargando más asociaciones ficticias…', 'Loading more demo matches…'],
    ['Cargando asociaciones de mensajes ficticios desde la base local…', 'Loading demo message matches from the local database…'],
    ['No se envió ningún correo real desde esta demo.', 'No real email was sent from this demo.'],
    ['No hay emails sintéticos pendientes de clasificación.', 'No synthetic emails are waiting for classification.'],
    ['Inbox', 'Bandeja de entrada'],
    ['Needs matching', 'Pendiente de asociar'],
  ];
  for (const [spanish, english] of cases) {
    assert.equal(translatePortalPreviewText(spanish, 'en'), english);
    assert.equal(translatePortalPreviewText(english, 'es'), spanish);
  }
  assert.equal(translatePortalPreviewText('· 3 mensajes demo · 2 sin leer', 'en'), '· 3 demo messages · 2 unread');
  assert.equal(translatePortalPreviewText('· 1 demo message · 1 unread', 'es'), '· 1 mensaje demo · 1 sin leer');
  assert.equal(translatePortalPreviewText('Borradores de email cargados: 4 · datos sintéticos', 'en'), 'Email drafts loaded: 4 · synthetic data');
});

test('email workspace routes asynchronous states and generated empty copy through the active language', async () => {
  const source = await readFile(new URL('./email-workspace-view.js', import.meta.url), 'utf8');
  for (const expression of [
    "const tr = (value) => translatePortalPreviewText(value, state.uiLanguage)",
    "tr('Asociaciones de mensajes demo · persistidas solo localmente · Gmail desconectado.')",
    "textContent=tr('Reintentar')",
    'tr(`No se pudieron cargar las asociaciones: ${localEmailMatchRecords.error} `)',
    'textContent = tr(folder ===',
    'textContent = `${tr(folder)} ·',
    'count.textContent=tr(folder===',
  ]) assert.ok(source.includes(expression), `email workspace applies translation to ${expression}`);
});
