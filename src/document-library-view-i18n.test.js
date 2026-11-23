import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadPortalPreviewTranslations, translatePortalPreviewText } from './portal-preview-i18n.js';

await Promise.all(['en', 'es'].map((language) => loadPortalPreviewTranslations(language)));

test('document library copy has English and Spanish labels, empty states, and local-data disclosures', () => {
  const cases = [
    ['Expediente documental · API local', 'Document case file · Local API', 'Expediente documental · API local'],
    ['Datos sintéticos persistidos localmente · el servidor aplica el scope del claim, clasificación y visibilidad hipotecaria · solo metadata, sin archivos ni enlaces de descarga.', 'Synthetic data persisted locally · the server applies claim scope, classification, and mortgage visibility · metadata only, no files or download links.', 'Datos sintéticos persistidos localmente · el servidor aplica el scope del claim, clasificación y visibilidad hipotecaria · solo metadata, sin archivos ni enlaces de descarga.'],
    ['Buscar documentos locales', 'Search local documents', 'Buscar documentos locales'],
    ['Buscar actividad documental', 'Search document activity', 'Buscar actividad documental'],
    ['Eventos de documentos, templates y firmas creados en esta sesión local del demo.', 'Document, template, and signature events created in this local demo session.', 'Eventos de documentos, templates y firmas creados en esta sesión local del demo.'],
    ['No hay actividad documental que coincida con estos filtros.', 'No document activity matches these filters.', 'No hay actividad documental que coincida con estos filtros.'],
    ['Todavía no hay eventos documentales en esta sesión de demo.', 'There are no document events in this demo session yet.', 'Todavía no hay eventos documentales en esta sesión de demo.'],
    ['available_internal', 'Available internally', 'Disponible internamente'],
    ['policy_source', 'Policy source', 'Póliza de origen'],
    ['customer_shareable', 'Customer-shareable', 'Compartible con cliente'],
  ];
  for (const [source, english, spanish] of cases) {
    assert.equal(translatePortalPreviewText(source, 'en'), english, `${source} in English`);
    assert.equal(translatePortalPreviewText(source, 'es'), spanish, `${source} in Spanish`);
  }
});

test('document library renders interface labels and document enums through the active translator', async () => {
  const source = await readFile(new URL('./document-library-view.js', import.meta.url), 'utf8');
  for (const expression of [
    "heading.textContent=tr('Expediente documental · API local')",
    "search.setAttribute('aria-label',tr('Buscar documentos locales'))",
    'wrap.textContent=tr(label)',
    "textContent=tr('No hay documentos que coincidan con estos filtros para este rol.')",
    'tr(item.documentType)', 'tr(item.classification)', 'tr(item.status)', 'tr(item.scanStatus)',
    "heading.textContent=tr('Actividad documental · demo local')",
    "search.setAttribute('aria-label',tr('Buscar actividad documental'))",
    'textContent=tr(`${items.length} evento(s) visible(s) · localStorage demo.`)',
    'new Date(item.at||Date.now()).toLocaleString(state.uiLanguage===\'es\'?\'es-US\':\'en-US\')',
  ]) assert.ok(source.includes(expression), `document library applies translation to ${expression}`);
});
