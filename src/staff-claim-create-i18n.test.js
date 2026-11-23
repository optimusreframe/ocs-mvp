import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localizeStaffClaimCreateSection, translateStaffClaimCreateText } from './staff-claim-create-i18n.js';

const view = readFileSync(new URL('./staff-claim-create-view.js', import.meta.url), 'utf8');
const demo = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');

test('claim creation translations cover the high impact bilingual form copy', () => {
  assert.equal(translateStaffClaimCreateText('Crear claim', 'en-US'), 'Create claim');
  assert.equal(translateStaffClaimCreateText('Mortgage está oculto por la política de acceso de la agencia; no se muestran ni solicitan sus datos.', 'en'), 'Mortgage is hidden by the agency access policy; its data is neither shown nor requested.');
  assert.equal(translateStaffClaimCreateText('Sí', 'en'), 'Yes');
  assert.equal(translateStaffClaimCreateText('Cliente', 'en'), 'Client');
  assert.equal(translateStaffClaimCreateText('Nombre inventado por el usuario', 'en'), 'Nombre inventado por el usuario');
  assert.equal(translateStaffClaimCreateText('Crear claim', 'es-US'), 'Crear claim');
  assert.equal(translateStaffClaimCreateText('Upload Policy · cuarentena interna', 'en'), 'Upload Policy · internal quarantine');
  assert.equal(translateStaffClaimCreateText('Upload Policy requiere documents.write y Admin o visibilidad Mortgage para este rol.', 'en'), 'Upload Policy requires documents.write and Admin or Mortgage visibility for this role.');
});

test('dynamic claim creation statuses and errors translate while preserving synthetic identifiers and unknown text', () => {
  assert.equal(
    translateStaffClaimCreateText('Claim A1B2C3D4 creado en Agencia Demo. El borrador Welcome quedó en estado Borrador dentro de Propuestas; ningún email fue enviado.', 'en'),
    'Claim A1B2C3D4 created in Agencia Demo. The Welcome draft is in Draft status under Proposals; no email was sent.',
  );
  assert.equal(translateStaffClaimCreateText('Lender Demo · Activo · escrow incluido', 'en'), 'Lender Demo · Active · escrow included');
  assert.equal(translateStaffClaimCreateText('La API local respondió con estado 503.', 'en'), 'The local API returned status 503.');
  assert.equal(translateStaffClaimCreateText('La respuesta de creación del claim no pasó la validación del cliente.', 'en'), 'The local response could not be validated. Retry the action; contact support if the problem continues.');
  assert.equal(translateStaffClaimCreateText('La propiedad se guardó, pero no se pudo guardar la hipoteca. La función local no está disponible en este momento. Los valores se conservaron para reintentar sin duplicar la propiedad.', 'en'), 'The property was saved, but the mortgage could not be saved. This local feature is currently unavailable. The values were kept so you can retry without duplicating the property.');
  assert.equal(translateStaffClaimCreateText('La fecha de verificación hipotecaria no es válida.', 'en'), 'The mortgage verification date is invalid.');
  assert.equal(translateStaffClaimCreateText('Detalle privado desconocido', 'en'), 'Detalle privado desconocido');
});

test('section localization changes known interface copy and leaves unknown demo text intact', () => {
  const originalDocument = globalThis.document;
  const originalNodeFilter = globalThis.NodeFilter;
  const textNodes = [{ nodeValue: 'Crear claim' }, { nodeValue: 'Demo client supplied text' }];
  const nodes = [...textNodes];
  globalThis.NodeFilter = { SHOW_TEXT: 4 };
  globalThis.document = { createTreeWalker: () => ({ nextNode: () => nodes.shift() ?? null }) };
  try {
    const section = { querySelectorAll: () => [] };
    assert.equal(localizeStaffClaimCreateSection(section, 'en'), section);
    assert.deepEqual(nodes, []);
    assert.deepEqual(textNodes.map(node => node.nodeValue), ['Create claim', 'Demo client supplied text']);
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
    if (originalNodeFilter === undefined) delete globalThis.NodeFilter;
    else globalThis.NodeFilter = originalNodeFilter;
  }
});

test('claim creation renderer localizes interface text without translating field values', () => {
  assert.match(view, /localizeStaffClaimCreateSection\(section,uiLanguage\)/);
  assert.match(view, /const \{[^}]*uiLanguage[^}]*\}=context\.staffClaimCreateView/);
  assert.match(demo, /getStaffClaimCreateViewContext\(\)\{return \{[^}]*uiLanguage:state\.uiLanguage/);
});
